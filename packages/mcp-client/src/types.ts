export interface McpServerConfig {
  id: string;
  transport: "stdio" | "sse" | "streamable-http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface McpConfig {
  servers: McpServerConfig[];
}

export interface DiscoveredTool {
  namespacedName: string;
  serverId: string;
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerHealth {
  id: string;
  status: "healthy" | "unhealthy" | "connecting";
  toolCount: number;
  lastError?: string;
}
