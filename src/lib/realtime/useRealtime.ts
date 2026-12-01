"use client";

/**
 * Subscribes a screen to realtime events from rt.gumdrup.com. The token comes from
 * `/api/realtime/token` (session cookie, or `?order=` for a gift's order page) and is fetched
 * again on each reconnect. If realtime isn't set up, nothing connects and nothing happens.
 */
import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";

export function useRealtime(
  events: string[],
  onEvent: (event: string, data: unknown) => void,
  options: { order?: string | null; enabled?: boolean } = {},
): void {
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);
  const key = events.join(",");
  const order = options.order ?? null;
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!enabled) return;
    let socket: Socket | null = null;
    let cancelled = false;
    const tokenUrl = `/api/realtime/token${order ? `?order=${encodeURIComponent(order)}` : ""}`;
    const fetchToken = async (): Promise<{ url: string | null; token: string | null }> => {
      try {
        const res = await fetch(tokenUrl, { cache: "no-store" });
        return res.ok ? await res.json() : { url: null, token: null };
      } catch {
        return { url: null, token: null };
      }
    };
    void fetchToken().then((first) => {
      if (cancelled || !first.url || !first.token) return;
      socket = io(first.url, {
        transports: ["websocket"],
        auth: (cb) => {
          void fetchToken().then((t) => cb({ token: t.token }));
        },
      });
      for (const event of key.split(",")) {
        socket.on(event, (data: unknown) => handler.current(event, data));
      }
    });
    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [key, order, enabled]);
}
