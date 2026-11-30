import { ObjectId } from "mongodb";
import type { BasketDocument } from "@/lib/db/collections";

/** An open basket pinned to a store, for tests. */
export function buildBasket(overrides: Partial<BasketDocument> & { recipientId: string }): BasketDocument {
  const now = new Date("2026-11-01T00:00:00Z");
  const name = overrides.name ?? "Period care";
  return {
    _id: new ObjectId(),
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
    priority: 1,
    storeId: null,
    storeName: null,
    lockedCycleId: null,
    storeLockedAt: null,
    slugLockedAt: null,
    hasPaidGifts: false,
    status: "open",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
