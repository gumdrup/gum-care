/**
 * Request signing and realtime tokens shared by Next, the worker and the socket service.
 *
 * SHARED with the worker. See ./jobs.ts for the rules on editing this folder.
 *
 * Requests: HMAC-SHA256 over `${timestamp}.${body}` with WORKER_SHARED_SECRET. The receiver
 * rejects anything older than SIGNATURE_MAX_AGE_MS, so a captured request can't be replayed later.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { ROOM_PATTERN } from "./events";

export const SIGNATURE_HEADER = "x-gumdrup-signature";
export const TIMESTAMP_HEADER = "x-gumdrup-timestamp";
export const CONTRACT_HEADER = "x-gumdrup-contract";
export const SIGNATURE_MAX_AGE_MS = 5 * 60 * 1000;

function hmac(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function signRequest(secret: string, body: string, now: number = Date.now()): Record<string, string> {
  const timestamp = String(now);
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: hmac(secret, `${timestamp}.${body}`),
  };
}

export function verifyRequest(input: {
  secret: string;
  body: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  now?: number;
}): boolean {
  const { secret, body, timestamp, signature } = input;
  if (!secret || !timestamp || !signature || !/^\d{1,16}$/.test(timestamp)) return false;
  const now = input.now ?? Date.now();
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_MAX_AGE_MS) return false;
  return safeEqual(hmac(secret, `${timestamp}.${body}`), signature);
}

/* ---------------------------------------------------------------------------------------------
 * Realtime tokens: short-lived, issued by Next, checked by the socket service.
 * Format: base64url(JSON payload) + "." + hex HMAC of that string.
 * ------------------------------------------------------------------------------------------- */

export const REALTIME_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface RealtimeTokenPayload {
  /** User ID, or "anon" for public basket viewers. */
  sub: string;
  /** Rooms this socket may join. */
  rooms: string[];
  /** Expiry, epoch ms. */
  exp: number;
}

export function createRealtimeToken(
  secret: string,
  input: { sub: string; rooms: string[] },
  now: number = Date.now(),
): string {
  const rooms = [...new Set(input.rooms)].filter((room) => ROOM_PATTERN.test(room));
  const payload: RealtimeTokenPayload = { sub: input.sub, rooms, exp: now + REALTIME_TOKEN_TTL_MS };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmac(`realtime:${secret}`, body)}`;
}

export function verifyRealtimeToken(
  secret: string,
  token: unknown,
  now: number = Date.now(),
): RealtimeTokenPayload | null {
  if (typeof token !== "string" || token.length > 4096) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!safeEqual(hmac(`realtime:${secret}`, body), signature)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as RealtimeTokenPayload;
    if (
      typeof payload.sub !== "string" ||
      !Array.isArray(payload.rooms) ||
      typeof payload.exp !== "number" ||
      payload.exp < now
    ) {
      return null;
    }
    return { sub: payload.sub, rooms: payload.rooms.filter((r) => typeof r === "string" && ROOM_PATTERN.test(r)), exp: payload.exp };
  } catch {
    return null;
  }
}
