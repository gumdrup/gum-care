import { ObjectId } from "mongodb";
import type { PersonalShopperOrderDocument, StoreProductDocument } from "@/lib/db/collections";
import type { MemoryGiftDb } from "@/lib/gifting/in-memory";
import { pageInMemory } from "@/lib/pagination";
import type { PersonalShopperRepository } from "./service";

/** In-memory PersonalShopperRepository that shares profiles, packages and stores with a MemoryGiftDb. */
export function createMemoryPersonalShopperRepository(
  db: MemoryGiftDb,
  products: StoreProductDocument[] = [],
): PersonalShopperRepository & { orders: PersonalShopperOrderDocument[] } {
  const orders: PersonalShopperOrderDocument[] = [];
  const byId = (id: string) => orders.find((o) => o._id?.toHexString() === id);
  const copy = (o: PersonalShopperOrderDocument | undefined) =>
    o ? { ...o, riderAdjustment: o.riderAdjustment ? { ...o.riderAdjustment } : o.riderAdjustment } : null;

  return {
    orders,
    async findByPackageAndBasket(packageId, basketId) {
      return copy(orders.find((o) => o.packageId === packageId && o.basketId === basketId));
    },
    async listByPackage(packageId) {
      return orders.filter((o) => o.packageId === packageId).map((o) => ({ ...o }));
    },
    async listBaskets(recipientId) {
      return db.baskets.filter((b) => b.recipientId === recipientId).sort((a, b) => a.priority - b.priority);
    },
    async findById(id) {
      return copy(byId(id));
    },
    async insertOrder(doc) {
      if (orders.some((o) => o.packageId === doc.packageId && o.basketId === doc.basketId)) return { inserted: null, duplicate: true };
      const inserted = { ...doc, _id: new ObjectId() };
      orders.push(inserted);
      return { inserted: { ...inserted }, duplicate: false };
    },
    async listLiveByStoreId(storeId) {
      return orders
        .filter((o) => o.storeId === storeId && o.status !== "awaiting_recipient" && o.status !== "delivered")
        .map((o) => ({ ...o }));
    },
    async pageDeliveredByStoreId(storeId, cursor, limit) {
      const page = pageInMemory(
        orders.filter((o) => o.storeId === storeId && o.status === "delivered"),
        cursor,
        limit,
        (o) => o.deliveredAt ?? o.updatedAt,
      );
      return { items: page.items.map((o) => ({ ...o })), nextCursor: page.nextCursor };
    },
    async listUnclaimedByStoreId(storeId) {
      return orders.filter((o) => o.storeId === storeId && o.status === "open").map((o) => ({ ...o }));
    },
    async claimAtomically(id, storeId, staffEmail, now) {
      const o = byId(id);
      if (!o || o.storeId !== storeId || o.status !== "open") return null;
      Object.assign(o, { status: "claimed", claimedByEmail: staffEmail, claimedAt: now, updatedAt: now });
      return copy(o);
    },
    async updateStatus({ id, storeId, expectedStatuses, nextStatus, patch, now }) {
      const o = byId(id);
      if (!o || o.storeId !== storeId || !expectedStatuses.includes(o.status)) return null;
      Object.assign(o, patch, { status: nextStatus, updatedAt: now });
      return copy(o);
    },
    async attachRedemption({ id, storeId, redemptionId, tillAmountKobo, tillReceiptPhotoUrl, now }) {
      const o = byId(id);
      if (!o || o.storeId !== storeId) return null;
      Object.assign(o, { redemptionId, tillAmountKobo, ...(tillReceiptPhotoUrl !== undefined ? { tillReceiptPhotoUrl } : {}), updatedAt: now });
      return copy(o);
    },
    async saveRiderAdjustment({ id, storeId, adjustment, now }) {
      const o = byId(id);
      if (!o || o.storeId !== storeId || o.riderAdjustment?.status === "approved") return null;
      if (o.status !== "out_for_delivery" && o.status !== "delivered") return null;
      Object.assign(o, { riderAdjustment: { ...adjustment }, updatedAt: now });
      return copy(o);
    },
    async reviewRiderAdjustment({ id, decision, approvedTopUpKobo, creditSpentKobo, outstandingKobo, rejectionReason, reviewerEmail, now }) {
      const o = byId(id);
      if (!o?.riderAdjustment || o.riderAdjustment.status !== "pending") return null;
      o.riderAdjustment = {
        ...o.riderAdjustment,
        status: decision,
        approvedTopUpKobo: decision === "approved" ? approvedTopUpKobo : null,
        creditSpentKobo,
        outstandingKobo,
        outstandingReference: null,
        outstandingPaidAt: null,
        rejectionReason: decision === "rejected" ? rejectionReason : null,
        reviewedByEmail: reviewerEmail,
        reviewedAt: now,
      };
      o.updatedAt = now;
      return copy(o);
    },
    async listPendingRiderAdjustments() {
      return orders.filter((o) => o.riderAdjustment?.status === "pending").map((o) => ({ ...o }));
    },
    async setRiderOutstandingReference(id, reference) {
      const o = byId(id);
      if (o?.riderAdjustment?.status === "approved" && !o.riderAdjustment.outstandingPaidAt) {
        o.riderAdjustment.outstandingReference = reference;
      }
    },
    async markRiderOutstandingPaid(id, reference, now) {
      const o = byId(id);
      if (!o?.riderAdjustment || o.riderAdjustment.outstandingReference !== reference || o.riderAdjustment.outstandingPaidAt) return false;
      o.riderAdjustment.outstandingPaidAt = now;
      return true;
    },
    async dispatchToStoreAtomically({ id, ownerUserId, patch, now }) {
      const o = byId(id);
      if (!o || o.ownerUserId !== ownerUserId || o.status !== "awaiting_recipient") return null;
      Object.assign(o, patch, { status: "open", dispatchedAt: now, pendingShortfall: null, updatedAt: now });
      return copy(o);
    },
    async savePendingShortfall({ id, ownerUserId, pendingShortfall, now }) {
      const o = byId(id);
      if (!o || o.ownerUserId !== ownerUserId || o.status !== "awaiting_recipient") return null;
      Object.assign(o, { pendingShortfall: { ...pendingShortfall }, updatedAt: now });
      return copy(o);
    },
    async findProfileByUserId(userId) {
      return db.profiles.find((p) => p.userId === userId) ?? null;
    },
    async findWishlistByUserId(userId) {
      return db.wishlists.get(userId) ?? null;
    },
    async findActivePackageByUserId(userId) {
      const mine = db.packages.filter((p) => p.userId === userId).sort((a, b) => b.cycleStartDate.localeCompare(a.cycleStartDate));
      return mine[0] ? { ...mine[0] } : null;
    },
    async findPartnerStoreById(storeId) {
      return db.stores.find((s) => s._id?.toHexString() === storeId) ?? null;
    },
    async listGiftItemsForPackage(packageId) {
      return db.giftItems.filter((g) => g.packageId === packageId).map((g) => ({ ...g }));
    },
    async listStoreProductsByIds(ids) {
      const set = new Set(ids);
      return products.filter((p) => p._id && set.has(p._id.toHexString()));
    },
  };
}
