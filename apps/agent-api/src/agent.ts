import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { AppDatabase } from "./db.js";
import { PolicyEngine } from "@arkiq/policy-engine";
import type { McpClientManager } from "@arkiq/mcp-client";
import type { PolicyStore } from "./db.js";
import type { LlmProvider, ChatMessage } from "./llm.js";

export interface AgentEvent {
  type:
    | "assistant_message"
    | "tool_call"
    | "tool_result"
    | "tool_blocked"
    | "approval_required"
    | "approval_resolved"
    | "error"
    | "done";
  payload: Record<string, unknown>;
}

interface PendingApproval {
  id: string;
  resolve: (approved: boolean) => void;
}

export class AgentService extends EventEmitter {
  private pendingApprovals = new Map<string, PendingApproval>();

  constructor(
    private readonly db: AppDatabase,
    private readonly policyStore: PolicyStore,
    private readonly policyEngine: PolicyEngine,
    private readonly mcp: McpClientManager,
    private readonly llm: LlmProvider
  ) {
    super();
  }

  resolveApproval(approvalId: string, approved: boolean) {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) {
      throw new Error("Approval not found or already resolved");
    }
    this.db
      .prepare("UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?")
      .run(approved ? "approved" : "denied", new Date().toISOString(), approvalId);
    pending.resolve(approved);
    this.pendingApprovals.delete(approvalId);
    this.emit("agent:event", {
      type: "approval_resolved",
      payload: { approvalId, approved },
    } satisfies AgentEvent);
  }

  private logEvent(conversationId: string, type: string, payload: Record<string, unknown>) {
    this.db
      .prepare("INSERT INTO events (id, conversation_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(randomUUID(), conversationId, type, JSON.stringify(payload), new Date().toISOString());
    this.emit("agent:event", { type: type as AgentEvent["type"], payload: { conversationId, ...payload } });
  }

  private waitForApproval(approvalId: string, timeoutMs = 60_000) {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingApprovals.delete(approvalId);
        resolve(false);
      }, timeoutMs);

      this.pendingApprovals.set(approvalId, {
        id: approvalId,
        resolve: (approved) => {
          clearTimeout(timer);
          resolve(approved);
        },
      });
    });
  }

  async runConversation(conversationId: string, userMessage: string, onEvent?: (event: AgentEvent) => void) {
    const emit = (event: AgentEvent) => {
      this.logEvent(conversationId, event.type, event.payload);
      onEvent?.(event);
      this.emit("agent:event", event);
    };

    const now = new Date().toISOString();
    const existing = this.db.prepare("SELECT id FROM conversations WHERE id = ?").get(conversationId);
    if (!existing) {
      this.db
        .prepare("INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
        .run(conversationId, userMessage.slice(0, 80), now, now);
    } else {
      this.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now, conversationId);
    }

    this.db
      .prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(randomUUID(), conversationId, "user", userMessage, now);

    const history = this.db
      .prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC")
      .all(conversationId) as Array<{ role: string; content: string }>;

    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You are ArkIQ, a helpful agent with access to MCP tools. Always use sandbox paths under /sandbox/ for file operations. Respect policy decisions and explain blocked actions clearly.",
      },
      ...history.map((row) => ({ role: row.role as ChatMessage["role"], content: row.content })),
    ];

    const tools = this.mcp.toOpenAiTools();
    let tokensUsed = 0;
    const maxIterations = 10;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.llm.chat(messages, tools);
      tokensUsed += response.tokensUsed;
      const assistant = response.message;

      if (assistant.tool_calls?.length) {
        messages.push(assistant);
        this.db
          .prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(randomUUID(), conversationId, "assistant", assistant.content || "[tool call]", new Date().toISOString());

        for (const toolCall of assistant.tool_calls) {
          const namespacedName = toolCall.function.name;
          const [serverId, ...rest] = namespacedName.split("__");
          const toolName = rest.join("__");
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(toolCall.function.arguments || "{}");
          } catch {
            args = {};
          }

          emit({
            type: "tool_call",
            payload: { toolName: namespacedName, arguments: args },
          });

          const decision = this.policyEngine.evaluate({
            toolName: namespacedName,
            serverId,
            arguments: args,
            conversationId,
            tokensUsedSoFar: tokensUsed,
          });

          if (decision.action === "block") {
            const denial = `Policy blocked ${namespacedName}: ${decision.reason}`;
            emit({
              type: "tool_blocked",
              payload: { toolName: namespacedName, reason: decision.reason, ruleId: decision.ruleId },
            });
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: denial,
            });
            continue;
          }

          if (decision.action === "require_approval") {
            const approvalId = randomUUID();
            this.db
              .prepare(
                `INSERT INTO approvals (id, conversation_id, tool_name, server_id, arguments, status, reason, created_at)
                 VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
              )
              .run(
                approvalId,
                conversationId,
                namespacedName,
                serverId,
                JSON.stringify(args),
                decision.reason,
                new Date().toISOString()
              );

            emit({
              type: "approval_required",
              payload: {
                approvalId,
                toolName: namespacedName,
                arguments: args,
                reason: decision.reason,
              },
            });

            const approved = await this.waitForApproval(approvalId);
            if (!approved) {
              const denial = `Approval denied or timed out for ${namespacedName}`;
              messages.push({
                role: "tool",
                tool_call_id: toolCall.id,
                content: denial,
              });
              continue;
            }
          }

          try {
            const result = await this.mcp.executeTool(serverId, toolName, args);
            const text = JSON.stringify(result);
            emit({
              type: "tool_result",
              payload: { toolName: namespacedName, result },
            });
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: text,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Tool execution failed";
            emit({
              type: "error",
              payload: { toolName: namespacedName, error: message },
            });
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: `Tool error: ${message}`,
            });
          }
        }
        continue;
      }

      const content = assistant.content || "";
      this.db
        .prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(randomUUID(), conversationId, "assistant", content, new Date().toISOString());

      emit({
        type: "assistant_message",
        payload: { content, tokensUsed },
      });
      emit({ type: "done", payload: { conversationId, tokensUsed } });
      return { content, tokensUsed };
    }

    const fallback = "Stopped after maximum tool iterations.";
    emit({ type: "assistant_message", payload: { content: fallback, tokensUsed } });
    emit({ type: "done", payload: { conversationId, tokensUsed } });
    return { content: fallback, tokensUsed };
  }
}
