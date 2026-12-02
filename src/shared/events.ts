/**
 * Realtime contract: rooms and events pushed through the Socket.IO service (rt.gumdrup.com).
 *
 * SHARED with the worker. See ./jobs.ts for the rules on editing this folder.
 *
 * Events carry IDs and statuses only, never personal details: a screen that receives one
 * refetches what it shows through the normal authorised API.
 */
import { z } from "zod";

/** Rooms. A socket joins only the rooms listed in the token Next issued for it. */
export const rooms = {
  /** Staff of one store: deliveries, alerts, till-spend decisions, import progress, setup/activation. */
  store: (storeId: string) => `store:${storeId}`,
  /** One signed-in user (her own baskets, till-spend requests). */
  user: (userId: string) => `user:${userId}`,
  /** One basket, public: delivery status for her and the friends who gifted. */
  basket: (basketId: string) => `basket:${basketId}`,
  /** Gumdrup admin rooms (e.g. `admin:root` for store setup and activation). */
  admin: (scope: "root") => `admin:${scope}`,
} as const;

export const ROOM_PATTERN = /^(store|user|basket|admin):[A-Za-z0-9_-]{1,64}$/;

export const REALTIME_EVENTS = {
  /** A Personal Shopper order changed (new, claimed, dispatched, delivered…). */
  "delivery.updated": z.object({ orderId: z.string(), status: z.string() }),
  /** A till spend was submitted, approved or declined. */
  "till-spend.updated": z.object({ orderId: z.string(), status: z.string() }),
  /** Unclaimed-delivery alert count for a store changed. */
  "alerts.updated": z.object({ unclaimed: z.number().int().nonnegative() }),
  /** A basket's delivery status changed (public room). */
  "basket.delivery": z.object({ basketId: z.string(), status: z.string() }),
  /** A partner store's setup, activation, bank, or status changed. */
  "store.updated": z.object({
    storeId: z.string(),
    status: z.string(),
    reason: z.string().optional(),
  }),
  /** Catalogue import progress. */
  "import.progress": z.object({
    importId: z.string(),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    finished: z.boolean(),
  }),
} as const;

export type RealtimeEventName = keyof typeof REALTIME_EVENTS;
export type RealtimeEventData<N extends RealtimeEventName> = z.infer<(typeof REALTIME_EVENTS)[N]>;

/** Body of `POST {REALTIME_URL}/events`, and the message on the internal Redis channel. */
export const realtimeMessageSchema = z.object({
  room: z.string().regex(ROOM_PATTERN),
  event: z.string(),
  data: z.unknown(),
});

export type RealtimeMessage = {
  [N in RealtimeEventName]: { room: string; event: N; data: RealtimeEventData<N> };
}[RealtimeEventName];

export function parseRealtimeMessage(
  input: unknown,
): { ok: true; message: RealtimeMessage } | { ok: false; error: string } {
  const outer = realtimeMessageSchema.safeParse(input);
  if (!outer.success) return { ok: false, error: "Invalid realtime message." };
  const { room, event, data } = outer.data;
  if (!Object.prototype.hasOwnProperty.call(REALTIME_EVENTS, event)) {
    return { ok: false, error: `Unknown event: ${event}` };
  }
  const parsed = REALTIME_EVENTS[event as RealtimeEventName].safeParse(data);
  if (!parsed.success) return { ok: false, error: `Invalid data for ${event}.` };
  return { ok: true, message: { room, event, data: parsed.data } as RealtimeMessage };
}

/** Redis pub/sub channel the worker publishes on and the socket service listens to (VPS only). */
export const REALTIME_REDIS_CHANNEL = "gumdrup:realtime";
