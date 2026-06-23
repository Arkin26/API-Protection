import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api";

export function LogsPage() {
  const { data: conversations = [] } = useQuery({
    queryKey: ["conversations"],
    queryFn: api.getConversations,
  });

  return (
    <section className="card">
      <h2 className="mb-4 text-lg font-semibold">Conversation logs</h2>
      <div className="space-y-3">
        {conversations.map((conversation) => (
          <Link
            key={conversation.id}
            to={`/logs/${conversation.id}`}
            className="block rounded-lg border border-slate-800 bg-slate-950/50 p-3 hover:border-cyan-700"
          >
            <div className="font-medium">{conversation.title}</div>
            <div className="text-xs text-slate-400">{conversation.updated_at}</div>
          </Link>
        ))}
        {conversations.length === 0 && <p className="text-sm text-slate-400">No conversations yet.</p>}
      </div>
    </section>
  );
}

export function LogDetailPage({ conversationId }: { conversationId: string }) {
  const { data } = useQuery({
    queryKey: ["conversation", conversationId],
    queryFn: () => api.getConversation(conversationId),
  });

  return (
    <section className="card space-y-4">
      <h2 className="text-lg font-semibold">Conversation detail</h2>
      <div>
        <h3 className="mb-2 font-medium">Messages</h3>
        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs">{JSON.stringify(data?.messages ?? [], null, 2)}</pre>
      </div>
      <div>
        <h3 className="mb-2 font-medium">Events</h3>
        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs">{JSON.stringify(data?.events ?? [], null, 2)}</pre>
      </div>
      <div>
        <h3 className="mb-2 font-medium">Approvals</h3>
        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs">{JSON.stringify(data?.approvals ?? [], null, 2)}</pre>
      </div>
    </section>
  );
}
