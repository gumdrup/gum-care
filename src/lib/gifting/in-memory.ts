import { ObjectId } from "mongodb";
import type {
  BasketDocument,
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  PartnerStoreDocument,
  RecipientProfileDocument,
  RefundDueDocument,
  ReminderConsentDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import type { GiftStore } from "./store";

export interface MemoryGiftDb {
  profiles: RecipientProfileDocument[];
  redirects: Map<string, string>;
  wishlists: Map<string, WishlistDocument>;
  stores: PartnerStoreDocument[];
  baskets: BasketDocument[];
  packages: PackageDocument[];
  giftItems: GiftItemDocument[];
  orders: OrderDocument[];
  paymentEvents: Set<string>;
  refundDues: RefundDueDocument[];
  reminderConsents: ReminderConsentDocument[];
}

const cloneOrder = (o: OrderDocument): OrderDocument => ({ ...o, lines: o.lines.map((l) => ({ ...l })) });

/** In-memory GiftStore for tests. Lock semantics match the Mongo conditional updates. */
export function createMemoryGiftStore(seed: Partial<MemoryGiftDb> = {}): { store: GiftStore; db: MemoryGiftDb } {
  const db: MemoryGiftDb = {
    profiles: seed.profiles ?? [],
    redirects: seed.redirects ?? new Map(),
    wishlists: seed.wishlists ?? new Map(),
    stores: seed.stores ?? [],
    baskets: seed.baskets ?? [],
    packages: seed.packages ?? [],
    giftItems: seed.giftItems ?? [],
    orders: seed.orders ?? [],
    paymentEvents: seed.paymentEvents ?? new Set(),
    refundDues: seed.refundDues ?? [],
    reminderConsents: seed.reminderConsents ?? [],
  };
  const pkgById = (id: string) => db.packages.find((p) => p._id?.toHexString() === id);
  const slot = (packageId: string, productId: string) =>
    db.giftItems.find((i) => i.packageId === packageId && i.productId === productId);

  const store: GiftStore = {
    async findProfileByUsername(u) {
      return db.profiles.find((p) => p.usernameNormalized === u) ?? null;
    },
    async findProfileByUserId(userId) {
      return db.profiles.find((p) => p.userId === userId) ?? null;
    },
    async findRedirect(u) {
      return db.redirects.get(u) ?? null;
    },
    async findWishlist(userId) {
      return db.wishlists.get(userId) ?? null;
    },
    async findPartnerStore(storeId) {
      return db.stores.find((s) => s._id?.toHexString() === storeId) ?? null;
    },
    async upsertPackage(input) {
      const existing = db.packages.find((p) => p.userId === input.userId && p.cycleStartDate === input.cycleStartDate);
      if (existing) {
        Object.assign(existing, {
          shipDate: input.shipDate,
          giftingCutoffDate: input.giftingCutoffDate,
          city: input.city,
          citySlug: input.citySlug,
          zone: input.zone,
          updatedAt: input.now,
        });
        return { ...existing };
      }
      const created: PackageDocument = {
        _id: new ObjectId(),
        userId: input.userId,
        cycleStartDate: input.cycleStartDate,
        shipDate: input.shipDate,
        giftingCutoffDate: input.giftingCutoffDate,
        city: input.city,
        citySlug: input.citySlug,
        zone: input.zone,
        status: "open",
        fulfilmentStatus: "collecting",
        totalValueKobo: 0,
        personalShopperCoverage: {},
        createdAt: input.now,
        updatedAt: input.now,
      };
      db.packages.push(created);
      return { ...created };
    },
    async findPackageById(id) {
      const p = pkgById(id);
      return p ? { ...p } : null;
    },
    async listBaskets(recipientId) {
      return db.baskets.filter((b) => b.recipientId === recipientId).sort((a, b) => a.priority - b.priority);
    },
    async lockBasket({ recipientId, basketId, cycleId, now }) {
      const b = db.baskets.find((x) => x.recipientId === recipientId && x._id?.toHexString() === basketId);
      if (!b) return;
      if (b.lockedCycleId !== cycleId) Object.assign(b, { lockedCycleId: cycleId, storeLockedAt: now });
      if (!b.slugLockedAt) b.slugLockedAt = now;
      b.hasPaidGifts = true;
    },
    async claimPersonalShopper(packageId, basketId, orderId, now) {
      const p = pkgById(packageId);
      if (!p) return false;
      const coverage = p.personalShopperCoverage ?? {};
      if (coverage[basketId] && coverage[basketId] !== orderId) return false;
      p.personalShopperCoverage = { ...coverage, [basketId]: orderId };
      p.updatedAt = now;
      return true;
    },
    async ensureItems(packageId, productIds, now) {
      for (const productId of productIds) {
        if (!slot(packageId, productId)) {
          db.giftItems.push({
            _id: new ObjectId(),
            packageId,
            productId,
            status: "free",
            holdToken: null,
            holdExpiresAt: null,
            orderId: null,
            giftedAt: null,
            updatedAt: now,
          });
        }
      }
    },
    async listItems(packageId) {
      return db.giftItems.filter((i) => i.packageId === packageId).map((i) => ({ ...i }));
    },
    async claimHold({ packageId, productId, token, now, expiresAt }) {
      const s = slot(packageId, productId);
      if (!s) return false;
      const ok =
        s.status === "free" ||
        (s.status === "held" && s.holdExpiresAt !== null && s.holdExpiresAt.getTime() <= now.getTime()) ||
        (s.status === "held" && s.holdToken === token);
      if (!ok) return false;
      Object.assign(s, { status: "held", holdToken: token, holdExpiresAt: expiresAt, updatedAt: now });
      return true;
    },
    async releaseHold(packageId, productId, token) {
      const s = slot(packageId, productId);
      if (s && s.status === "held" && s.holdToken === token) {
        Object.assign(s, { status: "free", holdToken: null, holdExpiresAt: null });
      }
    },
    async releaseAllHolds(packageId, token) {
      for (const s of db.giftItems) {
        if (s.packageId === packageId && s.status === "held" && s.holdToken === token) {
          Object.assign(s, { status: "free", holdToken: null, holdExpiresAt: null });
        }
      }
    },
    async extendHolds({ packageId, token, now, expiresAt }) {
      for (const s of db.giftItems) {
        if (
          s.packageId === packageId &&
          s.status === "held" &&
          s.holdToken === token &&
          s.holdExpiresAt !== null &&
          s.holdExpiresAt.getTime() > now.getTime()
        ) {
          Object.assign(s, { holdExpiresAt: expiresAt, updatedAt: now });
        }
      }
    },
    async markGifted({ packageId, productId, token, orderId, now }) {
      const s = slot(packageId, productId);
      if (!s) return false;
      const ok =
        (s.status === "gifted" && s.orderId === orderId) ||
        s.status === "free" ||
        (s.status === "held" && s.holdExpiresAt !== null && s.holdExpiresAt.getTime() <= now.getTime()) ||
        (token !== null && s.status === "held" && s.holdToken === token);
      if (!ok) return false;
      Object.assign(s, { status: "gifted", orderId, giftedAt: now, holdToken: null, holdExpiresAt: null, updatedAt: now });
      return true;
    },
    async insertOrder(order) {
      const stored = { ...order, _id: new ObjectId() };
      db.orders.push(stored);
      return cloneOrder(stored);
    },
    async findOrderByReference(reference) {
      const o = db.orders.find((x) => x.reference === reference);
      return o ? cloneOrder(o) : null;
    },
    async setOrderSession(reference, providerSessionId, appliedFeeBearer) {
      const o = db.orders.find((x) => x.reference === reference);
      if (o) {
        o.providerSessionId = providerSessionId;
        o.splitSnapshot = { ...o.splitSnapshot, feeBearer: appliedFeeBearer };
      }
    },
    async setOrderRevenue(reference, gumdrupRevenueKobo) {
      const o = db.orders.find((x) => x.reference === reference);
      if (o) o.gumdrupRevenueKobo = gumdrupRevenueKobo;
    },
    async markOrderPaid(reference, now, settlement) {
      const o = db.orders.find((x) => x.reference === reference && x.status === "pending");
      if (!o) return null;
      Object.assign(o, {
        status: "paid",
        paidAt: now,
        ...(settlement
          ? {
              paidAmountKobo: settlement.paidAmountKobo,
              processorChargeKobo: settlement.processorChargeKobo,
              providerVatKobo: settlement.providerVatKobo ?? 0,
              providerReference: settlement.providerReference,
            }
          : {}),
      });
      return cloneOrder(o);
    },
    async markOrderFailed(reference) {
      const o = db.orders.find((x) => x.reference === reference && x.status === "pending");
      if (!o) return null;
      o.status = "failed";
      return cloneOrder(o);
    },
    async markOrderNeedsReview(reference) {
      const o = db.orders.find((x) => x.reference === reference && x.status === "pending");
      if (o) o.status = "needs_review";
    },
    async updateOrderLines(reference, patch) {
      const o = db.orders.find((x) => x.reference === reference);
      if (o) {
        o.lines = patch.lines.map((l) => ({ ...l }));
        o.packageId = patch.packageId;
      }
    },
    async recordPaymentEvent(event) {
      if (db.paymentEvents.has(event.eventId)) return false;
      db.paymentEvents.add(event.eventId);
      return true;
    },
    async insertRefundDue(due) {
      if (!db.refundDues.some((d) => d.orderId === due.orderId && d.kind === due.kind && d.productId === due.productId)) {
        db.refundDues.push({ ...due, _id: new ObjectId() });
      }
    },
    async countRefundDues() {
      return {
        due: db.refundDues.filter((d) => d.status === "due").length,
        refunded: db.refundDues.filter((d) => d.status === "refunded").length,
      };
    },
    async listRefundDues(status) {
      return db.refundDues.filter((d) => (status ? d.status === status : true)).map((d) => ({ ...d }));
    },
    async listRefundDuesForOrder(orderId) {
      return db.refundDues.filter((d) => d.orderId === orderId).map((d) => ({ ...d }));
    },
    async findRefundDue(id) {
      const d = db.refundDues.find((x) => x._id?.toHexString() === id);
      return d ? { ...d } : null;
    },
    async resolveRefundDue(id, status, now, note) {
      const d = db.refundDues.find((x) => x._id?.toHexString() === id && x.status === "due");
      if (!d) return false;
      Object.assign(d, { status, resolvedAt: now, note });
      return true;
    },
    async insertReminderConsent(consent) {
      if (!db.reminderConsents.some((c) => c.orderId === consent.orderId)) {
        db.reminderConsents.push({ ...consent, _id: new ObjectId() });
      }
    },
  };
  return { store, db };
}
