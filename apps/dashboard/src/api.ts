const API_BASE = import.meta.env.VITE_API_BASE ?? "";

export interface PolicyRule {
  id: string;
  name: string;
  type: "block_tool" | "require_approval" | "input_validation" | "token_budget" | "argument_sanitizer";
  enabled: boolean;
  target?: string;
  pattern?: string;
  field?: string;
  maxTokens?: number;
  reason?: string;
  createdAt: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null && init?.body !== "";
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || response.statusText);
  }
  return response.json() as Promise<T>;
}

export const api = {
  getPolicies: () => request<PolicyRule[]>("/api/policies"),
  createPolicy: (body: Partial<PolicyRule>) =>
    request<PolicyRule>("/api/policies", { method: "POST", body: JSON.stringify(body) }),
  updatePolicy: (id: string, body: Partial<PolicyRule>) =>
    request<PolicyRule>(`/api/policies/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deletePolicy: (id: string) => request<{ ok: boolean }>(`/api/policies/${id}`, { method: "DELETE" }),
  getConversations: () =>
    request<Array<{ id: string; title: string; created_at: string; updated_at: string }>>("/api/conversations"),
  getConversation: (id: string) => request<Record<string, unknown>>(`/api/conversations/${id}`),
  getMcpHealth: () => request<{ servers: Array<Record<string, unknown>>; tools: Array<Record<string, unknown>> }>("/api/mcp/health"),
  getPendingApprovals: () => request<Array<Record<string, unknown>>>("/api/approvals/pending"),
  approve: (id: string) => request<{ ok: boolean }>(`/api/approvals/${id}/approve`, { method: "POST" }),
  deny: (id: string) => request<{ ok: boolean }>(`/api/approvals/${id}/deny`, { method: "POST" }),
  chat: async function* (message: string, conversationId?: string) {
    const response = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, conversationId }),
    });
    if (!response.ok || !response.body) {
      throw new Error("Chat request failed");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const lines = part.split("\n");
        const eventLine = lines.find((line) => line.startsWith("event: "));
        const dataLine = lines.find((line) => line.startsWith("data: "));
        if (!eventLine || !dataLine) continue;
        yield {
          type: eventLine.replace("event: ", ""),
          data: JSON.parse(dataLine.replace("data: ", "")),
        };
      }
    }
  },
};
