import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { tokenStore } from "./api";
import type { Notification } from "./types";

export type RealtimeState = "connecting" | "live" | "offline";

/**
 * Subscribes to the backend WebSocket. Pushes invalidate React Query caches so lists,
 * dashboards and ticket workspaces update live. When the socket is unavailable the app
 * keeps working: queries fall back to periodic polling (see QueryClient defaults) and the
 * socket reconnects with backoff.
 */
export function useRealtime(enabled: boolean): RealtimeState {
  const qc = useQueryClient();
  const [state, setState] = useState<RealtimeState>("connecting");
  const attempt = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let closed = false;

    const connect = () => {
      const token = tokenStore.get();
      if (!token) {
        timer = setTimeout(connect, 2000);
        return;
      }
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/v1/ws?token=${encodeURIComponent(token)}`);
      setState("connecting");
      ws.onopen = () => {
        attempt.current = 0;
        setState("live");
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 25_000);
      };
      ws.onmessage = (ev) => {
        let msg: { type: string; notification?: Notification; ticket_id?: number };
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === "notification" && msg.notification) {
          qc.invalidateQueries({ queryKey: ["notifications"] });
          const n = msg.notification;
          toast(n.title, { description: n.message });
        } else if (msg.type === "ticket_updated") {
          qc.invalidateQueries({ queryKey: ["tickets"] });
          qc.invalidateQueries({ queryKey: ["ticket", msg.ticket_id] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
          qc.invalidateQueries({ queryKey: ["sla"] });
        }
      };
      ws.onclose = () => {
        if (ping) clearInterval(ping);
        if (closed) return;
        setState("offline");
        const delay = Math.min(30_000, 1000 * 2 ** attempt.current++);
        timer = setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (ping) clearInterval(ping);
      ws?.close();
    };
  }, [enabled, qc]);

  return enabled ? state : "offline";
}
