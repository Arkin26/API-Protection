import { useEffect, useState } from "react";

export function useWebSocket(onMessage: (data: Record<string, unknown>) => void) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const host = import.meta.env.VITE_WS_HOST ?? `${protocol}://${window.location.host}`;
    const socket = new WebSocket(`${host}/ws`);

    socket.onopen = () => setConnected(true);
    socket.onclose = () => setConnected(false);
    socket.onmessage = (event) => {
      try {
        onMessage(JSON.parse(event.data));
      } catch {
        // ignore malformed messages
      }
    };

    return () => socket.close();
  }, [onMessage]);

  return connected;
}
