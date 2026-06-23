import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api } from "../api";
import { useWebSocket } from "../useWebSocket";

interface ChatEvent {
  type: string;
  text: string;
}

export function ChatPage() {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [events, setEvents] = useState<ChatEvent[]>([]);
  const [loading, setLoading] = useState(false);

  const { data: pendingApprovals = [] } = useQuery({
    queryKey: ["approvals"],
    queryFn: api.getPendingApprovals,
    refetchInterval: 3000,
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.approve(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["approvals"] }),
  });

  const denyMutation = useMutation({
    mutationFn: (id: string) => api.deny(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["approvals"] }),
  });

  const onSocketMessage = useCallback((data: Record<string, unknown>) => {
    if (data.channel === "agent" && data.type) {
      setEvents((prev) => [...prev, { type: String(data.type), text: JSON.stringify(data.payload ?? data) }]);
    }
  }, []);
  useWebSocket(onSocketMessage);

  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    if (!message.trim()) return;
    setLoading(true);
    setEvents((prev) => [...prev, { type: "user", text: message }]);
    const currentMessage = message;
    setMessage("");

    try {
      for await (const chunk of api.chat(currentMessage, conversationId)) {
        if (chunk.type === "conversation") {
          setConversationId(chunk.data.conversationId as string);
        }
        setEvents((prev) => [...prev, { type: chunk.type, text: JSON.stringify(chunk.data) }]);
      }
    } catch (error) {
      setEvents((prev) => [...prev, { type: "error", text: error instanceof Error ? error.message : "Chat failed" }]);
    } finally {
      setLoading(false);
      queryClient.invalidateQueries({ queryKey: ["approvals"] });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Agent chat</h2>
        <div className="mb-4 h-[480px] space-y-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/50 p-4">
          {events.map((event, index) => (
            <div key={index} className="rounded-lg bg-slate-900 px-3 py-2 text-sm">
              <div className="text-xs uppercase text-cyan-400">{event.type}</div>
              <pre className="whitespace-pre-wrap break-words text-slate-200">{event.text}</pre>
            </div>
          ))}
        </div>
        <form onSubmit={sendMessage} className="flex gap-2">
          <input
            className="input"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask the agent to list sandbox files or query docs..."
          />
          <button className="btn-primary" disabled={loading}>
            {loading ? "Running..." : "Send"}
          </button>
        </form>
      </section>

      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Approval queue</h2>
        <div className="space-y-3">
          {pendingApprovals.length === 0 && <p className="text-sm text-slate-400">No pending approvals</p>}
          {pendingApprovals.map((approval) => (
            <div key={String(approval.id)} className="rounded-lg border border-amber-700/40 bg-amber-950/20 p-3">
              <div className="font-medium">{String(approval.tool_name)}</div>
              <div className="text-xs text-slate-400">{String(approval.reason ?? "")}</div>
              <pre className="mt-2 overflow-x-auto text-xs">{String(approval.arguments)}</pre>
              <div className="mt-3 flex gap-2">
                <button className="btn-primary" onClick={() => approveMutation.mutate(String(approval.id))}>
                  Approve
                </button>
                <button className="btn-danger" onClick={() => denyMutation.mutate(String(approval.id))}>
                  Deny
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
