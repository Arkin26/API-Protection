import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import type { DiscoveredTool, McpConfig, McpServerConfig, McpServerHealth } from "./types.js";

interface ConnectedServer {
  config: McpServerConfig;
  client: Client;
  tools: DiscoveredTool[];
  status: McpServerHealth["status"];
  lastError?: string;
}

const TOOL_TIMEOUT_MS = 30_000;

export class McpClientManager {
  private servers = new Map<string, ConnectedServer>();

  constructor(private readonly projectRoot: string) {}

  async loadFromConfig(config: McpConfig): Promise<void> {
    for (const server of config.servers) {
      await this.connectServer(server);
    }
  }

  async connectServer(config: McpServerConfig): Promise<void> {
    await this.disconnectServer(config.id);

    const client = new Client({ name: "arkiq-agent", version: "1.0.0" });
    this.servers.set(config.id, {
      config,
      client,
      tools: [],
      status: "connecting",
    });

    try {
      const transport =
        config.transport === "stdio"
          ? new StdioClientTransport({
              command: config.command!,
              args: (config.args ?? []).map((arg) =>
                arg.startsWith("packages/") ? path.join(this.projectRoot, arg) : arg
              ),
              env: Object.fromEntries(
                Object.entries({ ...process.env, ...config.env }).filter((entry): entry is [string, string] => typeof entry[1] === "string")
              ),
              cwd: this.projectRoot,
            })
          : config.transport === "streamable-http"
            ? new StreamableHTTPClientTransport(new URL(config.url!), {
                requestInit: {
                  headers: config.headers,
                },
              })
            : new SSEClientTransport(new URL(config.url!), {
                requestInit: {
                  headers: config.headers,
                },
              });

      await client.connect(transport);
      const listed = await client.listTools();
      const tools: DiscoveredTool[] = listed.tools.map((tool) => ({
        namespacedName: `${config.id}__${tool.name}`,
        serverId: config.id,
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as Record<string, unknown>,
      }));

      this.servers.set(config.id, {
        config,
        client,
        tools,
        status: "healthy",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown connection error";
      this.servers.set(config.id, {
        config,
        client,
        tools: [],
        status: "unhealthy",
        lastError: message,
      });
      throw error;
    }
  }

  async disconnectServer(serverId: string): Promise<void> {
    const existing = this.servers.get(serverId);
    if (!existing) return;
    try {
      await existing.client.close();
    } catch {
      // ignore close errors
    }
    this.servers.delete(serverId);
  }

  getAllTools(): DiscoveredTool[] {
    return [...this.servers.values()].flatMap((server) => server.tools);
  }

  getHealth(): McpServerHealth[] {
    return [...this.servers.entries()].map(([id, server]) => ({
      id,
      status: server.status,
      toolCount: server.tools.length,
      lastError: server.lastError,
    }));
  }

  async executeTool(serverId: string, toolName: string, args: Record<string, unknown>) {
    let server = this.servers.get(serverId);
    if (!server || server.status !== "healthy") {
      await this.reconnectServer(serverId);
      server = this.servers.get(serverId);
    }
    if (!server || server.status !== "healthy") {
      throw new Error(`MCP server ${serverId} is unavailable`);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS);

    try {
      const result = await server.client.callTool(
        { name: toolName, arguments: args },
        undefined,
        { signal: controller.signal }
      );
      return result;
    } catch (error) {
      server.status = "unhealthy";
      server.lastError = error instanceof Error ? error.message : "Tool execution failed";
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async reconnectServer(serverId: string): Promise<void> {
    const existing = this.servers.get(serverId);
    if (!existing) {
      throw new Error(`Unknown MCP server: ${serverId}`);
    }
    await this.connectServer(existing.config);
  }

  toOpenAiTools() {
    return this.getAllTools().map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.namespacedName,
        description: tool.description ?? `Tool ${tool.name} from ${tool.serverId}`,
        parameters: tool.inputSchema,
      },
    }));
  }
}

export type { DiscoveredTool, McpConfig, McpServerConfig, McpServerHealth } from "./types.js";
