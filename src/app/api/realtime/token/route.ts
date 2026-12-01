import { NextResponse } from "next/server";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { createMongoPartnerStoreRepository } from "@/lib/stores/service";
import { createRealtimeToken } from "@/shared/signing";
import { rooms } from "@/shared/events";

const noStore = { "Cache-Control": "no-store" };

/**
 * Short-lived socket token for rt.gumdrup.com. Rooms:
 * - signed in: her own room, plus a room per store she works at (staff or manager);
 * - `?order=<reference>` (anyone holding a gift's order link): that basket's delivery status.
 * `{ url: null }` when realtime isn't set up: the screen keeps polling.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = process.env.REALTIME_URL?.trim() || null;
  const secret = process.env.WORKER_SHARED_SECRET?.trim();
  if (!url || !secret) return NextResponse.json({ url: null, token: null }, { headers: noStore });

  const list: string[] = [];
  let sub = "anon";
  const actor = await getAuthenticatedActor().catch(() => null);
  const db = await getDb();
  const { orders } = getCollections(db);
  if (actor) {
    sub = actor.userId;
    list.push(rooms.user(actor.userId));
    // Same lookup as store-app access (staff list or manager). Root support falls back to polling.
    const stores = await createMongoPartnerStoreRepository().findByStaffEmail(actor.email.trim().toLowerCase());
    for (const s of stores.slice(0, 20)) if (s._id) list.push(rooms.store(s._id.toHexString()));
  }

  const reference = new URL(request.url).searchParams.get("order")?.trim();
  if (reference && /^[A-Za-z0-9_-]{6,80}$/.test(reference)) {
    const order = await orders.findOne({ reference }, { projection: { basketId: 1 } });
    if (order?.basketId) list.push(rooms.basket(order.basketId));
  }

  if (list.length === 0) return NextResponse.json({ url: null, token: null }, { headers: noStore });
  return NextResponse.json({ url, token: createRealtimeToken(secret, { sub, rooms: list }) }, { headers: noStore });
}
