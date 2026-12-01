/**
 * Realtime service (rt.gumdrup.com): Socket.IO for browsers.
 *
 * - Browsers connect with a short-lived token from Next (`auth: { token }`); the socket joins
 *   exactly the rooms in that token and is disconnected when it expires (the client reconnects
 *   with a fresh token).
 * - Next publishes with signed `POST /events`; the worker publishes on a private Redis channel.
 * - `GET /healthz` for uptime monitoring.
 */
import { createServer } from "node:http";
import IORedis from "ioredis";
import { Server } from "socket.io";
import { parseRealtimeMessage, REALTIME_REDIS_CHANNEL, type RealtimeMessage } from "@/shared/events";
import { verifyRealtimeToken } from "@/shared/signing";
import { isAllowedOrigin, port, redisUrl, sharedSecret } from "./env";
import { readSignedJson, sendJson } from "./http";

export async function startRealtime(): Promise<() => Promise<void>> {
  const secret = sharedSecret();
  const redis = new IORedis(redisUrl());
  const subscriber = redis.duplicate();

  const server = createServer();
  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
      credentials: false,
    },
    serveClient: false,
  });

  const emit = (message: RealtimeMessage) => {
    io.to(message.room).emit(message.event, message.data);
  };

  io.use((socket, next) => {
    const payload = verifyRealtimeToken(secret, (socket.handshake.auth as { token?: unknown } | undefined)?.token);
    if (!payload) {
      next(new Error("unauthorized"));
      return;
    }
    socket.data.sub = payload.sub;
    socket.data.rooms = payload.rooms;
    socket.data.exp = payload.exp;
    next();
  });

  io.on("connection", (socket) => {
    const rooms = socket.data.rooms as string[];
    void socket.join(rooms);
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, (socket.data.exp as number) - Date.now()));
    socket.on("disconnect", () => clearTimeout(timer));
  });

  server.on("request", (req, res) => {
    // Socket.IO answers its own path; everything else is ours.
    if (req.url?.startsWith("/socket.io")) return;
    void (async () => {
      if (req.method === "GET" && req.url === "/healthz") {
        const redisOk = await redis.ping().then(() => true, () => false);
        sendJson(res, redisOk ? 200 : 503, { ok: redisOk, service: "realtime", sockets: io.engine.clientsCount });
        return;
      }
      if (req.method === "POST" && req.url === "/events") {
        const body = await readSignedJson(req, res, secret);
        if (body === null) return;
        const parsed = parseRealtimeMessage(body);
        if (!parsed.ok) {
          sendJson(res, 400, { error: parsed.error });
          return;
        }
        emit(parsed.message);
        sendJson(res, 202, { ok: true });
        return;
      }
      sendJson(res, 404, { error: "Not found." });
    })().catch((error: unknown) => {
      console.error("[realtime] request failed", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal error." });
    });
  });

  await subscriber.subscribe(REALTIME_REDIS_CHANNEL);
  subscriber.on("message", (_channel: string, raw: string) => {
    try {
      const parsed = parseRealtimeMessage(JSON.parse(raw));
      if (parsed.ok) emit(parsed.message);
      else console.warn(`[realtime] dropped message: ${parsed.error}`);
    } catch {
      console.warn("[realtime] dropped non-JSON message");
    }
  });

  const listenPort = port(8081);
  server.listen(listenPort, () => console.log(`[realtime] listening on :${listenPort}`));

  return async () => {
    await new Promise<void>((resolve) => io.close(() => resolve()));
    subscriber.disconnect();
    redis.disconnect();
  };
}

/** For worker jobs (e.g. import progress): publish over the private Redis channel. */
export async function publishFromWorker(redis: IORedis, message: RealtimeMessage): Promise<void> {
  await redis.publish(REALTIME_REDIS_CHANNEL, JSON.stringify(message));
}
