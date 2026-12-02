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
    if (actor.role === "root") {
      list.push(rooms.admin("root"));
    }
    // Include active staff stores and managed stores in setup/pending_activation so activation arrives live.
    const email = actor.email.trim().toLowerCase();
    const repo = createMongoPartnerStoreRepository();
    const [staffStores, managedStores] = await Promise.all([
      repo.findByStaffEmail(email),
      repo.findManagedByEmail(email),
    ]);
    const seenStoreIds = new Set<string>();
    for (const s of [...staffStores, ...managedStores]) {
      const id = s._id?.toHexString();
      if (!id || seenStoreIds.has(id)) continue;
      seenStoreIds.add(id);
      list.push(rooms.store(id));
      if (seenStoreIds.size >= 20) break;
    }
  }

  const reference = new URL(request.url).searchParams.get("order")?.trim();
  if (reference && /^[A-Za-z0-9_-]{6,80}$/.test(reference)) {
    const order = await orders.findOne({ reference }, { projection: { basketId: 1 } });
    if (order?.basketId) list.push(rooms.basket(order.basketId));
  }

  if (list.length === 0) return NextResponse.json({ url: null, token: null }, { headers: noStore });
  return NextResponse.json({ url, token: createRealtimeToken(secret, { sub, rooms: list }) }, { headers: noStore });
}
