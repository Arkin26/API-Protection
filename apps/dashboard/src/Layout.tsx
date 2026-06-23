import { NavLink, Outlet } from "react-router-dom";
import { useCallback, useState } from "react";
import { useWebSocket } from "./useWebSocket";

const links = [
  { to: "/", label: "Guardrails" },
  { to: "/chat", label: "Chat" },
  { to: "/logs", label: "Logs" },
  { to: "/mcp", label: "MCP Status" },
];

export function Layout() {
  const [liveEvent, setLiveEvent] = useState<string>("Idle");
  const onMessage = useCallback((data: Record<string, unknown>) => {
    if (data.channel === "policy") {
      setLiveEvent("Policy updated live");
    } else if (data.channel === "agent") {
      setLiveEvent(`Agent event: ${String(data.type)}`);
    }
  }, []);
  const connected = useWebSocket(onMessage);

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div>
            <h1 className="text-xl font-bold text-cyan-300">ArkIQ</h1>
            <p className="text-sm text-slate-400">Agent security policy control plane</p>
          </div>
          <div className="text-right text-xs text-slate-400">
            <div>{connected ? "Live socket connected" : "Socket disconnected"}</div>
            <div>{liveEvent}</div>
          </div>
        </div>
        <nav className="mx-auto flex max-w-7xl gap-2 px-6 pb-4">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                `rounded-lg px-3 py-2 text-sm ${isActive ? "bg-cyan-500 text-slate-950" : "bg-slate-800 text-slate-200"}`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-6">
        <Outlet />
      </main>
    </div>
  );
}
