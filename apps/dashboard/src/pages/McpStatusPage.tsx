import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

export function McpStatusPage() {
  const { data, refetch, isLoading } = useQuery({
    queryKey: ["mcp-health"],
    queryFn: api.getMcpHealth,
    refetchInterval: 5000,
  });

  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">MCP server status</h2>
        <button className="btn-secondary" onClick={() => refetch()}>
          Refresh
        </button>
      </div>
      {isLoading ? (
        <p>Loading...</p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {data?.servers.map((server) => (
              <div key={String(server.id)} className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                <div className="font-medium">{String(server.id)}</div>
                <div className="text-sm text-slate-300">Status: {String(server.status)}</div>
                <div className="text-sm text-slate-300">Tools: {String(server.toolCount)}</div>
                {server.lastError ? <div className="text-sm text-rose-400">{String(server.lastError)}</div> : null}
              </div>
            ))}
          </div>
          <div>
            <h3 className="mb-2 font-medium">Discovered tools</h3>
            <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs">{JSON.stringify(data?.tools ?? [], null, 2)}</pre>
          </div>
        </>
      )}
    </section>
  );
}
