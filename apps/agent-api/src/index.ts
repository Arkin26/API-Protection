import dotenv from "dotenv";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { PolicyEngine } from "@arkiq/policy-engine";
import { McpClientManager } from "@arkiq/mcp-client";
import type { McpConfig } from "@arkiq/mcp-client";
import { AgentService } from "./agent.js";
import { initDatabase, PolicyStore } from "./db.js";
import { createLlmProvider } from "./llm.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../../..");
dotenv.config({ path: path.join(projectRoot, ".env") });
const configPath = path.join(projectRoot, "mcp.config.json");

function resolveDatabasePath(projectRoot: string) {
  const configured = process.env.DATABASE_PATH;
  if (!configured) {
    return path.join(projectRoot, "arkiq.db");
  }
  return path.isAbsolute(configured) ? configured : path.join(projectRoot, configured);
}

async function main() {
  const db = initDatabase(resolveDatabasePath(projectRoot));
  const policyStore = new PolicyStore(db);
  const policyEngine = new PolicyEngine(policyStore);
  const mcp = new McpClientManager(projectRoot);

  const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as McpConfig;
  const connectedServers: string[] = [];
  for (const server of config.servers) {
    try {
      await mcp.connectServer(server);
      connectedServers.push(server.id);
    } catch (error) {
      console.warn(`Failed to connect MCP server ${server.id}:`, error);
    }
  }

  const agent = new AgentService(db, policyStore, policyEngine, mcp, createLlmProvider());
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  const clients = new Set<{ send: (data: string) => void }>();

  const broadcast = (payload: unknown) => {
    const message = JSON.stringify(payload);
    for (const client of clients) {
      client.send(message);
    }
  };

  agent.on("agent:event", (event) => broadcast({ channel: "agent", ...event }));
  policyStore.on("policy:updated", (rule) => broadcast({ channel: "policy", event: "updated", rule }));

  app.get("/health", async () => ({ ok: true, connectedServers, tools: mcp.getAllTools().length }));

  app.get("/api/policies", async () => policyStore.getRules());

  app.post("/api/policies", async (request) => {
    const body = request.body as Record<string, unknown>;
    return policyStore.create({
      name: String(body.name),
      type: body.type as never,
      enabled: body.enabled !== false,
      target: body.target ? String(body.target) : undefined,
      pattern: body.pattern ? String(body.pattern) : undefined,
      field: body.field ? String(body.field) : undefined,
      maxTokens: body.maxTokens ? Number(body.maxTokens) : undefined,
      reason: body.reason ? String(body.reason) : undefined,
    });
  });

  app.patch("/api/policies/:id", async (request) => {
    const { id } = request.params as { id: string };
    const body = request.body as Record<string, unknown>;
    return policyStore.update(id, {
      name: body.name ? String(body.name) : undefined,
      type: body.type as never,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      target: body.target !== undefined ? String(body.target) : undefined,
      pattern: body.pattern !== undefined ? String(body.pattern) : undefined,
      field: body.field !== undefined ? String(body.field) : undefined,
      maxTokens: body.maxTokens !== undefined ? Number(body.maxTokens) : undefined,
      reason: body.reason !== undefined ? String(body.reason) : undefined,
    });
  });

  app.delete("/api/policies/:id", async (request) => {
    const { id } = request.params as { id: string };
    policyStore.delete(id);
    return { ok: true };
  });

  app.get("/api/conversations", async () =>
    db.prepare("SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC").all()
  );

  app.get("/api/conversations/:id", async (request) => {
    const { id } = request.params as { id: string };
    return {
      conversation: db.prepare("SELECT * FROM conversations WHERE id = ?").get(id),
      messages: db.prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC").all(id),
      events: db.prepare("SELECT * FROM events WHERE conversation_id = ? ORDER BY created_at ASC").all(id),
      approvals: db.prepare("SELECT * FROM approvals WHERE conversation_id = ? ORDER BY created_at ASC").all(id),
    };
  });

  app.get("/api/approvals/pending", async () =>
    db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at ASC").all()
  );

  app.post("/api/approvals/:id/approve", async (request) => {
    const { id } = request.params as { id: string };
    agent.resolveApproval(id, true);
    return { ok: true };
  });

  app.post("/api/approvals/:id/deny", async (request) => {
    const { id } = request.params as { id: string };
    agent.resolveApproval(id, false);
    return { ok: true };
  });

  app.get("/api/mcp/health", async () => ({
    servers: mcp.getHealth(),
    tools: mcp.getAllTools(),
  }));

  app.post("/api/mcp/servers/:id/reconnect", async (request) => {
    const { id } = request.params as { id: string };
    await mcp.reconnectServer(id);
    return { servers: mcp.getHealth(), tools: mcp.getAllTools() };
  });

  app.post("/api/chat", async (request, reply) => {
    const body = request.body as { message: string; conversationId?: string };
    const conversationId = body.conversationId ?? randomUUID();

    reply.raw.setHeader("Content-Type", "text/event-stream");
    reply.raw.setHeader("Cache-Control", "no-cache");
    reply.raw.setHeader("Connection", "keep-alive");
    reply.hijack();

    const send = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    send("conversation", { conversationId });

    try {
      await agent.runConversation(conversationId, body.message, (event) => {
        send(event.type, event.payload);
      });
    } catch (error) {
      send("error", { message: error instanceof Error ? error.message : "Agent failed" });
    }

    reply.raw.end();
  });

  app.get("/ws", { websocket: true }, (socket) => {
    const client = {
      send: (data: string) => socket.send(data),
    };
    clients.add(client);
    socket.on("close", () => clients.delete(client));
    socket.send(JSON.stringify({ channel: "system", event: "connected" }));
  });

  const port = Number(process.env.PORT ?? 3001);
  await app.listen({ port, host: "0.0.0.0" });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
