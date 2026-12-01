import { ObjectId } from "mongodb";
import { decodeCursor, DEFAULT_PAGE_SIZE, olderThan, toPage, type Page } from "@/lib/pagination";
import { z } from "zod";
import { closeBasket, createMongoBasketClosureStore, type BasketClosureStore } from "@/lib/cycle/basket-closure";
import { getOrCreateCarePass, type CarePassDeps } from "@/lib/care-pass/service";
import {
  InsufficientCreditError,
  getBalanceKobo,
  listBalancesForRecipient,
  recordDebit,
  type StoreCreditDeps,
} from "@/lib/credits/ledger";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketDocument,
  type GiftItemDocument,
  type OrderPayerType,
  type PackageDocument,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
  type PersonalShopperOrderStatus,
  type PersonalShopperPendingShortfall,
  type RecipientProfileDocument,
  type RiderAdjustmentStatus,
  type RiderFareAdjustmentRecord,
  type StoreProductDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import { haversineDistanceKm } from "@/lib/location/places";
import {
  isWhatsAppConfirmed,
  normalizeItemQuantity,
  resolveRecipientWhatsAppPhone,
} from "@/lib/profile/service";
import { buildWhatsAppChatLink } from "@/lib/notifications/whatsapp";
import { serializeTillSpend, type TillSpendDto } from "./till-spend";
import {
  computeConciergeFee,
  computeDeliveryCostKobo,
  conciergeRuleFromSettings,
  deliveryRuleFromSettings,
} from "@/lib/pricing/fees";
import type { AppSettings } from "@/lib/settings/schema";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import { formatStoreDisplayName } from "@/lib/stores/service";
import { dispatchNewDeliveryAlerts, type DeliveryAlertDeps } from "./alerts";

/**
 * Personal Shopper & Delivery.
 *
 * Two charges, both quoted up front and payable in the same checkout as the goods:
 * - concierge fee: 10% of her list total, clamped ₦1,000–₦5,000, 75% store / 25% Gumdrup,
 *   LOCKED at payment and never recomputed;
 * - delivery cost: ₦1,500 + ₦500 per started 1.5 km store→address, 100% to the store,
 *   quoted at payment and RECOMPUTED at dispatch from the real distance.
 *
 * Both become `delivery` credit at the store. At dispatch, the concierge fee plus the
 * recomputed delivery cost are spent from delivery credit first; any shortfall is paid by
 * her through a normal split checkout (100% to the store). A surplus stays as delivery
 * credit and rolls over at the same store. Nothing here ever creates a payout.
 */

export class PersonalShopperError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PersonalShopperError";
    this.status = status;
    this.code = code;
  }
}

export type PersonalShopperEligibilityReason =
  | "eligible"
  | "no_store"
  | "no_location"
  | "store_no_delivery"
  /** She turned the personal shopper off for this basket. */
  | "shopper_off"
  | "out_of_delivery_range"
  | "already_covered";

export interface RiderFareAdjustmentDto {
  actualFareKobo: number;
  requestedTopUpKobo: number;
  approvedTopUpKobo: number | null;
  creditSpentKobo: number;
  outstandingKobo: number;
  outstandingPaid: boolean;
  receiptPhotoUrl: string;
  note: string | null;
  status: RiderAdjustmentStatus;
  requestedByEmail: string;
  requestedAt: string;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminPendingRiderAdjustmentDto {
  orderId: string;
  storeId: string;
  storeName: string;
  deliveryArea: string;
  deliveryCity: string;
  distanceKm: number;
  deliveryCostKobo: number;
  conciergeFeeKobo: number;
  orderStatus: PersonalShopperOrderStatus;
  adjustment: RiderFareAdjustmentDto;
}

export function getApprovedRiderAdjustmentKobo(
  doc: Pick<PersonalShopperOrderDocument, "riderAdjustment">,
): number {
  const adj = doc.riderAdjustment;
  if (adj && adj.status === "approved" && typeof adj.approvedTopUpKobo === "number" && adj.approvedTopUpKobo > 0) {
    return adj.approvedTopUpKobo;
  }
  return 0;
}

function serializeRiderAdjustment(adj?: RiderFareAdjustmentRecord | null): RiderFareAdjustmentDto | null {
  if (!adj) return null;
  return {
    actualFareKobo: adj.actualFareKobo,
    requestedTopUpKobo: adj.requestedTopUpKobo,
    approvedTopUpKobo: adj.approvedTopUpKobo ?? null,
    creditSpentKobo: adj.creditSpentKobo ?? 0,
    outstandingKobo: adj.outstandingKobo ?? 0,
    outstandingPaid: Boolean(adj.outstandingPaidAt),
    receiptPhotoUrl: adj.receiptPhotoUrl,
    note: adj.note ?? null,
    status: adj.status,
    requestedByEmail: adj.requestedByEmail,
    requestedAt: adj.requestedAt.toISOString(),
    reviewedByEmail: adj.reviewedByEmail ?? null,
    reviewedAt: adj.reviewedAt ? adj.reviewedAt.toISOString() : null,
    rejectionReason: adj.rejectionReason ?? null,
  };
}

export interface PersonalShopperSummaryDto {
  eligible: boolean;
  reason: PersonalShopperEligibilityReason;
  alreadyCovered: boolean;
  orderId: string | null;
  orderStatus: PersonalShopperOrderStatus | null;
  /** Concierge fee line (10% of her list, clamped). */
  conciergeFeeKobo: number;
  /** Delivery cost line quoted now (recomputed at dispatch). */
  deliveryFeeKobo: number;
  /** conciergeFeeKobo + deliveryFeeKobo. */
  feeKobo: number;
  storeId: string | null;
  storeName: string | null;
}

export interface DeliveryBasketItemDto {
  productId: string;
  name: string;
  brandName: string | null;
  quantity: number;
  priceKobo: number;
  photoUrl: string;
  paid: boolean;
}

export interface PartnerDeliveryOrderDto {
  id: string;
  packageId: string;
  cycleStartDate: string;
  storeId: string;
  storeName: string;
  status: PersonalShopperOrderStatus;
  deliveryArea: string;
  deliveryCity: string;
  distanceKm: number;
  conciergeFeeKobo: number;
  storeConciergeShareKobo: number;
  /** Dispatch delivery cost once dispatched, otherwise the quote from payment. */
  deliveryCostKobo: number;
  approvedRiderAdjustmentKobo: number;
  riderAdjustment: RiderFareAdjustmentDto | null;
  /** What this delivery earns the store: 75% concierge + delivery cost + approved rider top-up. */
  storeShareKobo: number;
  claimedByEmail: string | null;
  claimedAt: string | null;
  shoppingStartedAt: string | null;
  outForDeliveryAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  waitingMinutes: number;
  escalated: boolean;
  /** Unlocked ONLY once claimed (status !== "open"). */
  recipientName: string | null;
  recipientPhone: string | null;
  recipientWhatsappUrl: string | null;
  deliveryAddress: string | null;
  passCode: string | null;
  /** Her goods credit at this store (only once claimed). */
  availableCreditsKobo: number | null;
  basketItems: DeliveryBasketItemDto[];
  redemptionId: string | null;
  tillAmountKobo: number | null;
  tillReceiptPhotoUrl: string | null;
  /** Receipt-backed till spend awaiting / given her approval in the app. */
  tillSpend: TillSpendDto | null;
}

export interface PartnerAlertPollDto {
  storeId: string;
  unclaimedCount: number;
  unclaimedOrders: Array<{
    id: string;
    deliveryArea: string;
    deliveryCity: string;
    createdAt: string;
    waitingMinutes: number;
    storeShareKobo: number;
  }>;
  latestUnclaimedAt: string | null;
}

export interface PersonalShopperRepository {
  findByPackageAndBasket(packageId: string, basketId: string): Promise<PersonalShopperOrderDocument | null>;
  listByPackage(packageId: string): Promise<PersonalShopperOrderDocument[]>;
  listBaskets(recipientId: string): Promise<BasketDocument[]>;
  findById(id: string): Promise<PersonalShopperOrderDocument | null>;
  insertOrder(
    doc: PersonalShopperOrderDocument,
  ): Promise<{ inserted: PersonalShopperOrderDocument | null; duplicate: boolean }>;
  /** Orders sent to the store and not yet delivered (the live queue: always loaded in full). */
  listLiveByStoreId(storeId: string): Promise<PersonalShopperOrderDocument[]>;
  /** Delivered orders, most recently delivered first, one page at a time. */
  pageDeliveredByStoreId(storeId: string, cursor: string | null, limit: number): Promise<Page<PersonalShopperOrderDocument>>;
  listUnclaimedByStoreId(storeId: string): Promise<PersonalShopperOrderDocument[]>;
  claimAtomically(id: string, storeId: string, staffEmail: string, now: Date): Promise<PersonalShopperOrderDocument | null>;
  updateStatus(params: {
    id: string;
    storeId: string;
    expectedStatuses: PersonalShopperOrderStatus[];
    nextStatus: PersonalShopperOrderStatus;
    patch: Partial<PersonalShopperOrderDocument>;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  attachRedemption(params: {
    id: string;
    storeId: string;
    redemptionId: string;
    tillAmountKobo: number;
    tillReceiptPhotoUrl?: string | null;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  /** Saves a new pending request unless one was already approved. */
  saveRiderAdjustment(params: {
    id: string;
    storeId: string;
    adjustment: RiderFareAdjustmentRecord;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  /** Atomic pending -> approved/rejected. */
  reviewRiderAdjustment(params: {
    id: string;
    decision: "approved" | "rejected";
    approvedTopUpKobo: number | null;
    creditSpentKobo: number;
    outstandingKobo: number;
    rejectionReason: string | null;
    reviewerEmail: string;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  listPendingRiderAdjustments(): Promise<PersonalShopperOrderDocument[]>;
  setRiderOutstandingReference(id: string, reference: string, now: Date): Promise<void>;
  /** Marks the rider outstanding paid for this reference. Returns false if already paid. */
  markRiderOutstandingPaid(id: string, reference: string, now: Date): Promise<boolean>;
  /** awaiting_recipient -> open, applying `patch` and clearing any pending shortfall. */
  dispatchToStoreAtomically(params: {
    id: string;
    ownerUserId: string;
    patch: Partial<PersonalShopperOrderDocument>;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  savePendingShortfall(params: {
    id: string;
    ownerUserId: string;
    pendingShortfall: PersonalShopperPendingShortfall;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findWishlistByUserId(userId: string): Promise<WishlistDocument | null>;
  findActivePackageByUserId(userId: string): Promise<PackageDocument | null>;
  findPartnerStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
  listGiftItemsForPackage(packageId: string): Promise<GiftItemDocument[]>;
  listStoreProductsByIds(ids: string[]): Promise<StoreProductDocument[]>;
}

export interface PersonalShopperDeps {
  repo?: PersonalShopperRepository;
  /** Per-basket closing. Defaults to Mongo unless a test repo is injected. */
  basketClosure?: BasketClosureStore;
  settingsDeps?: SettingsServiceDeps;
  creditsDeps?: StoreCreditDeps;
  carePassDeps?: CarePassDeps;
  alertDeps?: DeliveryAlertDeps;
  now?: () => Date;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

export function createMongoPersonalShopperRepository(): PersonalShopperRepository {
  const orders = async () => getCollections(await getDb()).personalShopperOrders;
  return {
    async findByPackageAndBasket(packageId, basketId) {
      return (await orders()).findOne({ packageId, basketId });
    },

    async listByPackage(packageId) {
      return (await orders()).find({ packageId }).sort({ createdAt: 1 }).toArray();
    },

    async listBaskets(recipientId) {
      const db = await getDb();
      return getCollections(db).baskets.find({ recipientId }).sort({ priority: 1 }).toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOne({ _id: new ObjectId(id) });
    },

    async insertOrder(doc) {
      try {
        const { insertedId } = await (await orders()).insertOne(doc);
        return { inserted: { ...doc, _id: insertedId }, duplicate: false };
      } catch (error) {
        if (isDuplicateKeyError(error)) return { inserted: null, duplicate: true };
        throw error;
      }
    },

    async listLiveByStoreId(storeId) {
      return (await orders())
        .find({ storeId, status: { $in: ["open", "claimed", "shopping", "out_for_delivery"] } })
        .sort({ dispatchedAt: -1, createdAt: -1 })
        .toArray();
    },

    async pageDeliveredByStoreId(storeId, cursor, limit) {
      const rows = await (await orders())
        .find({ storeId, status: "delivered", ...olderThan("deliveredAt", decodeCursor(cursor)) })
        .sort({ deliveredAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      return toPage(rows, limit, deliveredAtOf);
    },

    async listUnclaimedByStoreId(storeId) {
      return (await orders()).find({ storeId, status: "open" }).sort({ createdAt: 1 }).limit(50).toArray();
    },

    async claimAtomically(id, storeId, staffEmail, now) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), storeId, status: "open" },
        { $set: { status: "claimed", claimedByEmail: staffEmail.trim().toLowerCase(), claimedAt: now, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async updateStatus({ id, storeId, expectedStatuses, nextStatus, patch, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), storeId, status: { $in: expectedStatuses } },
        { $set: { ...patch, status: nextStatus, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async attachRedemption({ id, storeId, redemptionId, tillAmountKobo, tillReceiptPhotoUrl, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), storeId, status: { $in: ["claimed", "shopping", "out_for_delivery"] } },
        {
          $set: {
            redemptionId,
            tillAmountKobo,
            ...(tillReceiptPhotoUrl !== undefined ? { tillReceiptPhotoUrl } : {}),
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async saveRiderAdjustment({ id, storeId, adjustment, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        {
          _id: new ObjectId(id),
          storeId,
          status: { $in: ["out_for_delivery", "delivered"] },
          "riderAdjustment.status": { $ne: "approved" },
        },
        { $set: { riderAdjustment: adjustment, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async reviewRiderAdjustment({ id, decision, approvedTopUpKobo, creditSpentKobo, outstandingKobo, rejectionReason, reviewerEmail, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), "riderAdjustment.status": "pending" },
        {
          $set: {
            "riderAdjustment.status": decision,
            "riderAdjustment.approvedTopUpKobo": decision === "approved" ? approvedTopUpKobo : null,
            "riderAdjustment.creditSpentKobo": creditSpentKobo,
            "riderAdjustment.outstandingKobo": outstandingKobo,
            "riderAdjustment.outstandingReference": null,
            "riderAdjustment.outstandingPaidAt": null,
            "riderAdjustment.rejectionReason": decision === "rejected" ? rejectionReason : null,
            "riderAdjustment.reviewedByEmail": reviewerEmail,
            "riderAdjustment.reviewedAt": now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async listPendingRiderAdjustments() {
      return (await orders())
        .find({ "riderAdjustment.status": "pending" })
        .sort({ "riderAdjustment.requestedAt": -1 })
        .limit(100)
        .toArray();
    },

    async setRiderOutstandingReference(id, reference, now) {
      if (!ObjectId.isValid(id)) return;
      await (await orders()).updateOne(
        { _id: new ObjectId(id), "riderAdjustment.status": "approved", "riderAdjustment.outstandingPaidAt": null },
        { $set: { "riderAdjustment.outstandingReference": reference, updatedAt: now } },
      );
    },

    async markRiderOutstandingPaid(id, reference, now) {
      if (!ObjectId.isValid(id)) return false;
      const result = await (await orders()).updateOne(
        {
          _id: new ObjectId(id),
          "riderAdjustment.outstandingReference": reference,
          "riderAdjustment.outstandingPaidAt": null,
        },
        { $set: { "riderAdjustment.outstandingPaidAt": now, updatedAt: now } },
      );
      return result.modifiedCount > 0;
    },

    async dispatchToStoreAtomically({ id, ownerUserId, patch, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), ownerUserId, status: "awaiting_recipient" },
        { $set: { ...patch, status: "open", dispatchedAt: now, pendingShortfall: null, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async savePendingShortfall({ id, ownerUserId, pendingShortfall, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), ownerUserId, status: "awaiting_recipient" },
        { $set: { pendingShortfall, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      return getCollections(db).recipientProfiles.findOne({ userId });
    },

    async findWishlistByUserId(userId) {
      const db = await getDb();
      return getCollections(db).wishlists.findOne({ userId });
    },

    async findActivePackageByUserId(userId) {
      const db = await getDb();
      return getCollections(db).packages.findOne({ userId }, { sort: { cycleStartDate: -1 } });
    },

    async findPartnerStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      return getCollections(db).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },

    async listGiftItemsForPackage(packageId) {
      const db = await getDb();
      return getCollections(db).giftItems.find({ packageId }).toArray();
    },

    async listStoreProductsByIds(ids) {
      const objectIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
      if (objectIds.length === 0) return [];
      const db = await getDb();
      return getCollections(db).storeProducts.find({ _id: { $in: objectIds } }).toArray();
    },
  };
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

function effectiveRadiusKm(store: PartnerStoreDocument, settings: AppSettings): number {
  return typeof store.maxDeliveryRadiusKm === "number" && store.maxDeliveryRadiusKm > 0
    ? store.maxDeliveryRadiusKm
    : settings.storeDiscoveryRadiusKm;
}

/** Straight-line distance store → point, in km (rounded to 0.1 km). Private: never shown to givers. */
export function storeDistanceKm(store: PartnerStoreDocument, point: { lat: number; lng: number }): number | null {
  if (!store.location || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  return haversineDistanceKm(point.lat, point.lng, store.location.coordinates[1], store.location.coordinates[0]);
}

export interface DeliveryQuote {
  eligible: boolean;
  reason: PersonalShopperEligibilityReason;
  distanceKm: number | null;
  conciergeFeeKobo: number;
  conciergeStoreShareKobo: number;
  deliveryCostKobo: number;
}

/** The up-front quote shown on her list and charged in checkout. */
export function quoteListDelivery(params: {
  settings: AppSettings;
  store: PartnerStoreDocument | null;
  recipientLocation: { lat: number; lng: number } | null | undefined;
  listTotalKobo: number;
  /** Her personal shopper switch for this basket (missing = on). */
  allowShopper?: boolean;
}): DeliveryQuote {
  const none = (reason: PersonalShopperEligibilityReason, distanceKm: number | null = null): DeliveryQuote => ({
    eligible: false,
    reason,
    distanceKm,
    conciergeFeeKobo: 0,
    conciergeStoreShareKobo: 0,
    deliveryCostKobo: 0,
  });
  const { settings, store } = params;
  if (!store) return none("no_store");
  // Every store handles deliveries; only her switch can turn delivery off for a basket.
  if (params.allowShopper === false) return none("shopper_off");
  if (!params.recipientLocation) return none("no_location");
  const distanceKm = storeDistanceKm(store, params.recipientLocation);
  if (distanceKm === null) return none("no_location");
  if (distanceKm > effectiveRadiusKm(store, settings)) return none("out_of_delivery_range", distanceKm);

  const concierge = computeConciergeFee(params.listTotalKobo, conciergeRuleFromSettings(settings));
  return {
    eligible: true,
    reason: "eligible",
    distanceKm,
    conciergeFeeKobo: concierge.conciergeFeeKobo,
    conciergeStoreShareKobo: concierge.storeShareKobo,
    deliveryCostKobo: computeDeliveryCostKobo(distanceKm, deliveryRuleFromSettings(settings)),
  };
}

function summaryFromQuote(
  quote: DeliveryQuote,
  store: PartnerStoreDocument | null,
  existing: PersonalShopperOrderDocument | null,
  coveredByOrderId: string | null,
): PersonalShopperSummaryDto {
  const storeId = store?._id ? store._id.toHexString() : null;
  const storeName = store ? formatStoreDisplayName(store.name, store.branchName) : null;
  if (quote.reason === "shopper_off") {
    // Switched off: delivery is hidden, even if it was already gifted (that credit stays
    // on her balance and becomes usable again when she turns the switch back on).
    return {
      eligible: false,
      reason: "shopper_off",
      alreadyCovered: false,
      orderId: null,
      orderStatus: null,
      conciergeFeeKobo: 0,
      deliveryFeeKobo: 0,
      feeKobo: 0,
      storeId,
      storeName,
    };
  }
  if (existing) {
    return {
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
      orderId: existing._id ? existing._id.toHexString() : null,
      orderStatus: existing.status,
      conciergeFeeKobo: existing.conciergeFeeKobo,
      deliveryFeeKobo: existing.quotedDeliveryCostKobo,
      feeKobo: existing.feePaidKobo,
      storeId: existing.storeId,
      storeName: existing.storeName,
    };
  }
  if (coveredByOrderId) {
    return {
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
      orderId: null,
      orderStatus: "awaiting_recipient",
      conciergeFeeKobo: 0,
      deliveryFeeKobo: 0,
      feeKobo: 0,
      storeId,
      storeName,
    };
  }
  return {
    eligible: quote.eligible,
    reason: quote.reason,
    alreadyCovered: false,
    orderId: null,
    orderStatus: null,
    conciergeFeeKobo: quote.conciergeFeeKobo,
    deliveryFeeKobo: quote.deliveryCostKobo,
    feeKobo: quote.conciergeFeeKobo + quote.deliveryCostKobo,
    storeId,
    storeName,
  };
}

/** Builds the gift-page / list summary for a known store, package and list total. */
export function buildPersonalShopperSummary(params: {
  settings: AppSettings;
  store: PartnerStoreDocument | null;
  recipientLocation: { lat: number; lng: number } | null | undefined;
  listTotalKobo: number;
  existingOrder?: PersonalShopperOrderDocument | null;
  personalShopperCoveredByOrderId?: string | null;
  allowShopper?: boolean;
}): { summary: PersonalShopperSummaryDto; quote: DeliveryQuote } {
  const quote = quoteListDelivery(params);
  return {
    quote,
    summary: summaryFromQuote(quote, params.store, params.existingOrder ?? null, params.personalShopperCoveredByOrderId ?? null),
  };
}

async function listTotalForItems(items: WishlistDocument["items"], repo: PersonalShopperRepository): Promise<number> {
  if (items.length === 0) return 0;
  const products = await repo.listStoreProductsByIds(items.map((i) => i.productId));
  const priceById = new Map(products.filter((p) => p._id).map((p) => [p._id!.toHexString(), p.priceKobo]));
  return items.reduce((sum, item) => sum + (priceById.get(item.productId) ?? 0) * normalizeItemQuantity(item.quantity), 0);
}

/** Personal Shopper quote for each of her baskets (each basket quotes its own concierge and delivery). */
export async function getRecipientPersonalShopperSummaries(
  ownerUserId: string,
  deps: PersonalShopperDeps = {},
): Promise<Array<PersonalShopperSummaryDto & { basketId: string; basketName: string }>> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [settings, wishlist, pkg, profile, baskets] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findWishlistByUserId(ownerUserId),
    repo.findActivePackageByUserId(ownerUserId),
    repo.findProfileByUserId(ownerUserId),
    repo.listBaskets(ownerUserId),
  ]);
  const packageId = pkg?._id ? pkg._id.toHexString() : null;
  const result: Array<PersonalShopperSummaryDto & { basketId: string; basketName: string }> = [];
  for (const basket of baskets) {
    if (basket.status === "closed" || !basket.storeId) continue;
    const basketId = basket._id!.toHexString();
    const items = (wishlist?.items ?? []).filter((i) => i.basketId === basketId);
    const [existingOrder, store, listTotalKobo] = await Promise.all([
      packageId ? repo.findByPackageAndBasket(packageId, basketId) : Promise.resolve(null),
      repo.findPartnerStoreById(basket.storeId),
      listTotalForItems(items, repo),
    ]);
    const { summary } = buildPersonalShopperSummary({
      settings,
      store,
      recipientLocation: profile?.location ?? null,
      listTotalKobo,
      existingOrder,
      personalShopperCoveredByOrderId: pkg?.personalShopperCoverage?.[basketId] ?? null,
      allowShopper: basket.allowShopper !== false,
    });
    result.push({ ...summary, basketId, basketName: basket.name });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Settlement: create the delivery order once delivery was paid
// ---------------------------------------------------------------------------

/**
 * Called from payment settlement when a paid gift included the delivery lines and won
 * the once-per-cycle claim. Snapshots the locked concierge fee and the quoted delivery
 * cost. The store is NOT alerted until she confirms and dispatches.
 */
export async function createPersonalShopperOrderOnSettlement(
  params: {
    packageId: string;
    basketId: string;
    basketName: string;
    cycleStartDate: string;
    ownerUserId: string;
    storeId: string;
    paidOrderReference: string;
    payerType: OrderPayerType;
    conciergeFeeKobo: number;
    storeConciergeShareKobo: number;
    quotedDeliveryCostKobo: number;
  },
  deps: PersonalShopperDeps = {},
): Promise<{ created: boolean; order: PersonalShopperOrderDocument | null }> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [profile, store] = await Promise.all([
    repo.findProfileByUserId(params.ownerUserId),
    repo.findPartnerStoreById(params.storeId),
  ]);
  if (!profile || !store) return { created: false, order: null };

  const deliveryAddress =
    profile.location?.formattedAddress?.trim() ||
    [profile.address?.street, profile.address?.area, profile.city].filter(Boolean).join(", ");
  const distanceKm = profile.location ? (storeDistanceKm(store, profile.location) ?? 0) : 0;

  const doc: PersonalShopperOrderDocument = {
    packageId: params.packageId,
    basketId: params.basketId,
    basketName: params.basketName,
    cycleStartDate: params.cycleStartDate,
    ownerUserId: params.ownerUserId,
    recipientName: profile.name,
    recipientPhone: profile.phone ?? "",
    recipientWhatsappPhone: resolveRecipientWhatsAppPhone(profile),
    deliveryAddress,
    deliveryArea: profile.location?.area ?? profile.zone ?? profile.city ?? "",
    deliveryCity: profile.location?.city ?? profile.city ?? "",
    storeId: params.storeId,
    storeName: formatStoreDisplayName(store.name, store.branchName),
    distanceKm,
    paidOrderReference: params.paidOrderReference,
    payerType: params.payerType,
    feePaidKobo: params.storeConciergeShareKobo + params.quotedDeliveryCostKobo,
    conciergeFeeKobo: params.conciergeFeeKobo,
    storeConciergeShareKobo: params.storeConciergeShareKobo,
    quotedDeliveryCostKobo: params.quotedDeliveryCostKobo,
    dispatchDeliveryCostKobo: null,
    deliveryCreditSpentKobo: 0,
    riderAdjustment: null,
    pendingShortfall: null,
    customLocationUsed: false,
    dispatchedAt: null,
    status: "awaiting_recipient",
    claimedByEmail: null,
    claimedAt: null,
    shoppingStartedAt: null,
    redemptionId: null,
    tillAmountKobo: null,
    tillReceiptPhotoUrl: null,
    outForDeliveryAt: null,
    deliveredAt: null,
    alertSentAt: null,
    alertChannels: [],
    escalatedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const { inserted, duplicate } = await repo.insertOrder(doc);
  if (duplicate || !inserted) {
    return { created: false, order: await repo.findByPackageAndBasket(params.packageId, params.basketId) };
  }
  return { created: true, order: inserted };
}

// ---------------------------------------------------------------------------
// Partner side
// ---------------------------------------------------------------------------

/**
 * What dispatch takes from her delivery credit: the store's share of the (locked)
 * concierge fee plus the trip. Matches what was credited at payment, since Gumdrup's
 * concierge cut is never her credit at the store.
 */
function deliveryCreditDueKobo(order: PersonalShopperOrderDocument, deliveryCostKobo: number): number {
  return order.storeConciergeShareKobo + deliveryCostKobo;
}

function storeShareOf(doc: PersonalShopperOrderDocument): number {
  return (
    doc.storeConciergeShareKobo +
    (doc.dispatchDeliveryCostKobo ?? doc.quotedDeliveryCostKobo) +
    getApprovedRiderAdjustmentKobo(doc)
  );
}

async function hydratePartnerDeliveryOrder(
  doc: PersonalShopperOrderDocument,
  repo: PersonalShopperRepository,
  now: Date,
  deps: PersonalShopperDeps,
): Promise<PartnerDeliveryOrderDto> {
  const unlocked = doc.status !== "open" && doc.status !== "awaiting_recipient";
  const waitingOrigin = doc.dispatchedAt ?? doc.createdAt;
  const waitingMinutes = Math.max(0, Math.round((now.getTime() - waitingOrigin.getTime()) / 60_000));

  let passCode: string | null = null;
  let availableCreditsKobo: number | null = null;
  let basketItems: DeliveryBasketItemDto[] = [];

  if (unlocked) {
    const [wishlist, giftItems, goodsKobo, pass] = await Promise.all([
      repo.findWishlistByUserId(doc.ownerUserId),
      repo.listGiftItemsForPackage(doc.packageId),
      getBalanceKobo({ recipientId: doc.ownerUserId, storeId: doc.storeId, kind: "goods" }, deps.creditsDeps),
      getOrCreateCarePass(doc.ownerUserId, deps.carePassDeps),
    ]);
    passCode = pass.code;
    availableCreditsKobo = goodsKobo;

    const paidIds = new Set(giftItems.filter((g) => g.status === "gifted").map((g) => g.productId));
    const wishlistItems = (wishlist?.items ?? []).filter((item) => item.basketId === doc.basketId);
    const qtyById = new Map(wishlistItems.map((item) => [item.productId, normalizeItemQuantity(item.quantity)]));
    const products = await repo.listStoreProductsByIds(wishlistItems.map((i) => i.productId));
    const prodById = new Map(products.filter((p) => p._id).map((p) => [p._id!.toHexString(), p]));
    basketItems = wishlistItems.flatMap((item) => {
      const p = prodById.get(item.productId);
      if (!p) return [];
      const qty = qtyById.get(item.productId) ?? 1;
      return [{
        productId: item.productId,
        name: p.name,
        brandName: p.brandName ?? null,
        quantity: qty,
        priceKobo: p.priceKobo * qty,
        photoUrl: p.photoUrl,
        paid: paidIds.has(item.productId),
      }];
    });
  }

  const whatsappTargetPhone = doc.recipientWhatsappPhone !== undefined ? doc.recipientWhatsappPhone : doc.recipientPhone;
  const recipientWhatsappUrl =
    unlocked && whatsappTargetPhone
      ? buildWhatsAppChatLink(
          whatsappTargetPhone,
          `Hi ${doc.recipientName.split(/\s+/)[0] || "there"}, this is ${doc.storeName} regarding your Gumdrup Personal Shopper delivery. Could we confirm your drop-off address and any item preferences?`,
        )
      : null;

  return {
    id: doc._id ? doc._id.toHexString() : "",
    packageId: doc.packageId,
    cycleStartDate: doc.cycleStartDate,
    storeId: doc.storeId,
    storeName: doc.storeName,
    status: doc.status,
    deliveryArea: doc.deliveryArea,
    deliveryCity: doc.deliveryCity,
    distanceKm: doc.distanceKm,
    conciergeFeeKobo: doc.conciergeFeeKobo,
    storeConciergeShareKobo: doc.storeConciergeShareKobo,
    deliveryCostKobo: doc.dispatchDeliveryCostKobo ?? doc.quotedDeliveryCostKobo,
    approvedRiderAdjustmentKobo: getApprovedRiderAdjustmentKobo(doc),
    riderAdjustment: serializeRiderAdjustment(doc.riderAdjustment),
    storeShareKobo: storeShareOf(doc),
    claimedByEmail: doc.claimedByEmail,
    claimedAt: doc.claimedAt ? doc.claimedAt.toISOString() : null,
    shoppingStartedAt: doc.shoppingStartedAt ? doc.shoppingStartedAt.toISOString() : null,
    outForDeliveryAt: doc.outForDeliveryAt ? doc.outForDeliveryAt.toISOString() : null,
    deliveredAt: doc.deliveredAt ? doc.deliveredAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
    waitingMinutes,
    escalated: Boolean(doc.escalatedAt),
    recipientName: unlocked ? doc.recipientName : null,
    recipientPhone: unlocked ? doc.recipientPhone : null,
    recipientWhatsappUrl,
    deliveryAddress: unlocked ? doc.deliveryAddress : null,
    passCode,
    availableCreditsKobo,
    basketItems,
    redemptionId: doc.redemptionId,
    tillAmountKobo: doc.tillAmountKobo,
    tillReceiptPhotoUrl: doc.tillReceiptPhotoUrl,
    tillSpend: serializeTillSpend(doc.tillSpend),
  };
}

const deliveredAtOf = (o: PersonalShopperOrderDocument) => o.deliveredAt ?? o.updatedAt;

/**
 * The store's deliveries: every live order (unclaimed, claimed, shopping, out for delivery)
 * plus the first page of delivered ones. `completedNextCursor` loads older delivered orders.
 */
export async function listPartnerDeliveriesForStore(
  storeId: string,
  deps: PersonalShopperDeps = {},
): Promise<{ deliveries: PartnerDeliveryOrderDto[]; completedNextCursor: string | null }> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [live, delivered] = await Promise.all([
    repo.listLiveByStoreId(storeId),
    repo.pageDeliveredByStoreId(storeId, null, DEFAULT_PAGE_SIZE),
  ]);
  const deliveries = await Promise.all(
    [...live, ...delivered.items].map((doc) => hydratePartnerDeliveryOrder(doc, repo, now, deps)),
  );
  return { deliveries, completedNextCursor: delivered.nextCursor };
}

/** The next page of the store's delivered orders. */
export async function pagePartnerCompletedDeliveries(
  storeId: string,
  cursor: string | null,
  deps: PersonalShopperDeps = {},
): Promise<{ items: PartnerDeliveryOrderDto[]; nextCursor: string | null }> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const page = await repo.pageDeliveredByStoreId(storeId, cursor, DEFAULT_PAGE_SIZE);
  return {
    items: await Promise.all(page.items.map((doc) => hydratePartnerDeliveryOrder(doc, repo, now, deps))),
    nextCursor: page.nextCursor,
  };
}

export async function getPartnerDeliveryAlerts(
  storeId: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerAlertPollDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const unclaimed = await repo.listUnclaimedByStoreId(storeId);
  const items = unclaimed.map((doc) => ({
    id: doc._id ? doc._id.toHexString() : "",
    deliveryArea: doc.deliveryArea,
    deliveryCity: doc.deliveryCity,
    createdAt: doc.createdAt.toISOString(),
    waitingMinutes: Math.max(0, Math.round((now.getTime() - doc.createdAt.getTime()) / 60_000)),
    storeShareKobo: storeShareOf(doc),
  }));
  return {
    storeId,
    unclaimedCount: items.length,
    unclaimedOrders: items,
    latestUnclaimedAt: unclaimed.length > 0 ? unclaimed[unclaimed.length - 1]!.createdAt.toISOString() : null,
  };
}

export async function claimPersonalShopperOrder(
  orderId: string,
  storeId: string,
  staffEmail: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerDeliveryOrderDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const claimed = await repo.claimAtomically(orderId, storeId, staffEmail, now);
  if (!claimed) {
    throw new PersonalShopperError(409, "ALREADY_CLAIMED", "This delivery order was already claimed by another team member.");
  }
  return hydratePartnerDeliveryOrder(claimed, repo, now, deps);
}

const advanceStatusSchema = z.object({
  orderId: z.string().trim().min(1),
  nextStatus: z.enum(["shopping", "out_for_delivery", "delivered"]),
  tillReceiptPhotoUrl: z.string().trim().url().max(500).optional().nullable(),
});

export async function advancePersonalShopperOrderStatus(
  rawInput: unknown,
  storeId: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerDeliveryOrderDto> {
  const parsed = advanceStatusSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();

  // Rule: a delivery needs its till spend submitted (pending her approval, or approved)
  // before it can be marked delivered. Orders verified with the older till PIN count too.
  if (parsed.nextStatus === "delivered") {
    const current = await repo.findById(parsed.orderId);
    const spend = current?.tillSpend;
    const hasSpend = Boolean(current?.redemptionId) || (spend != null && spend.status !== "declined");
    if (current && current.storeId === storeId && !hasSpend) {
      throw new PersonalShopperError(
        409,
        "TILL_SPEND_REQUIRED",
        spend?.status === "declined"
          ? "She declined the till spend. Check the receipt and submit it again before marking delivered."
          : "Submit the till total and receipt photo before marking this delivered.",
      );
    }
  }

  let expectedStatuses: PersonalShopperOrderStatus[];
  const patch: Partial<PersonalShopperOrderDocument> = {};
  if (parsed.nextStatus === "shopping") {
    expectedStatuses = ["claimed"];
    patch.shoppingStartedAt = now;
  } else if (parsed.nextStatus === "out_for_delivery") {
    expectedStatuses = ["claimed", "shopping"];
    patch.outForDeliveryAt = now;
    if (parsed.tillReceiptPhotoUrl) patch.tillReceiptPhotoUrl = parsed.tillReceiptPhotoUrl;
  } else {
    expectedStatuses = ["out_for_delivery"];
    patch.deliveredAt = now;
  }

  const updated = await repo.updateStatus({ id: parsed.orderId, storeId, expectedStatuses, nextStatus: parsed.nextStatus, patch, now });
  if (!updated) {
    throw new PersonalShopperError(409, "INVALID_STATUS_TRANSITION", "This delivery cannot move to that status right now.");
  }
  return hydratePartnerDeliveryOrder(updated, repo, now, deps);
}

const attachRedemptionSchema = z.object({
  orderId: z.string().trim().min(1),
  redemptionId: z.string().trim().min(1),
  tillAmountKobo: z.number().int().positive(),
  tillReceiptPhotoUrl: z.string().trim().url().max(500).optional().nullable(),
});

export async function attachTillRedemptionToDelivery(
  rawInput: unknown,
  storeId: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerDeliveryOrderDto> {
  const parsed = attachRedemptionSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const updated = await repo.attachRedemption({
    id: parsed.orderId,
    storeId,
    redemptionId: parsed.redemptionId,
    tillAmountKobo: parsed.tillAmountKobo,
    tillReceiptPhotoUrl: parsed.tillReceiptPhotoUrl,
    now,
  });
  if (!updated) {
    throw new PersonalShopperError(404, "ORDER_NOT_FOUND", "Could not link that till verification to this delivery order.");
  }
  return hydratePartnerDeliveryOrder(updated, repo, now, deps);
}

// ---------------------------------------------------------------------------
// Rider fare adjustments: delivery credit first, then her, 100% to the store
// ---------------------------------------------------------------------------

const requestRiderAdjustmentSchema = z.object({
  orderId: z.string().trim().min(1),
  actualFareKobo: z.number().int("Actual rider fare must be whole kobo.").positive("Enter the actual rider fare paid."),
  receiptPhotoUrl: z.string().trim().url("Upload the Bolt/inDrive or rider receipt screenshot first.").max(500),
  note: z.string().trim().max(240).optional().nullable(),
});

/**
 * Store staff ask for a receipt-backed top-up when the actual rider fare exceeded the
 * delivery cost spent at dispatch. Capped by `settings.riderFareAdjustmentCapKobo`.
 */
export async function requestRiderFareAdjustment(
  rawInput: unknown,
  storeId: string,
  staffEmail: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerDeliveryOrderDto> {
  const parsed = requestRiderAdjustmentSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [settings, order] = await Promise.all([getSettings(deps.settingsDeps), repo.findById(parsed.orderId)]);

  if (!order || order.storeId !== storeId) {
    throw new PersonalShopperError(404, "ORDER_NOT_FOUND", "Delivery order was not found for this store.");
  }
  if (order.status !== "out_for_delivery" && order.status !== "delivered") {
    throw new PersonalShopperError(409, "ORDER_NOT_DISPATCHED", "Mark the order out for delivery or delivered before requesting a rider adjustment.");
  }
  if (order.riderAdjustment?.status === "approved") {
    throw new PersonalShopperError(409, "ALREADY_APPROVED", "A rider fare adjustment has already been approved for this delivery.");
  }
  if (settings.riderFareAdjustmentCapKobo <= 0) {
    throw new PersonalShopperError(400, "ADJUSTMENTS_DISABLED", "Rider fare adjustments are currently disabled.");
  }
  const deliveryCostKobo = order.dispatchDeliveryCostKobo ?? order.quotedDeliveryCostKobo;
  const shortfallKobo = parsed.actualFareKobo - deliveryCostKobo;
  if (shortfallKobo <= 0) {
    throw new PersonalShopperError(400, "FARE_WITHIN_ALLOWANCE", "The rider fare is within the delivery cost already paid, so no top-up is needed.");
  }

  const updated = await repo.saveRiderAdjustment({
    id: parsed.orderId,
    storeId,
    adjustment: {
      actualFareKobo: parsed.actualFareKobo,
      requestedTopUpKobo: Math.min(shortfallKobo, settings.riderFareAdjustmentCapKobo),
      approvedTopUpKobo: null,
      receiptPhotoUrl: parsed.receiptPhotoUrl,
      note: parsed.note?.trim() || null,
      status: "pending",
      requestedByEmail: staffEmail.trim().toLowerCase(),
      requestedAt: now,
      reviewedByEmail: null,
      reviewedAt: null,
      rejectionReason: null,
    },
    now,
  });
  if (!updated) {
    throw new PersonalShopperError(409, "ADJUSTMENT_CONFLICT", "Could not save rider fare adjustment for this order.");
  }
  return hydratePartnerDeliveryOrder(updated, repo, now, deps);
}

const reviewRiderAdjustmentSchema = z.object({
  orderId: z.string().trim().min(1),
  decision: z.enum(["approved", "rejected"]),
  approvedTopUpKobo: z.number().int().positive().optional(),
  rejectionReason: z.string().trim().max(240).optional().nullable(),
});

/**
 * Root approves or rejects a rider top-up. On approval the top-up is drawn from her
 * delivery credit at this store first; whatever is left she owes and pays through a
 * split checkout (100% to the store). The store already holds the credited money.
 */
export async function reviewRiderFareAdjustment(
  rawInput: unknown,
  reviewerEmail: string,
  deps: PersonalShopperDeps = {},
): Promise<{
  orderId: string;
  storeName: string;
  status: RiderAdjustmentStatus;
  approvedTopUpKobo: number | null;
  creditSpentKobo: number;
  outstandingKobo: number;
}> {
  const parsed = reviewRiderAdjustmentSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [settings, order] = await Promise.all([getSettings(deps.settingsDeps), repo.findById(parsed.orderId)]);

  if (!order || !order._id || !order.riderAdjustment) {
    throw new PersonalShopperError(404, "ADJUSTMENT_NOT_FOUND", "No rider fare adjustment request found for this delivery.");
  }
  if (order.riderAdjustment.status !== "pending") {
    throw new PersonalShopperError(409, "ALREADY_REVIEWED", "This rider fare adjustment has already been reviewed.");
  }

  const cap = settings.riderFareAdjustmentCapKobo > 0 ? settings.riderFareAdjustmentCapKobo : order.riderAdjustment.requestedTopUpKobo;
  const maxAllowed = Math.min(order.riderAdjustment.requestedTopUpKobo, cap);
  const approvedTopUpKobo = parsed.decision === "approved" ? Math.min(parsed.approvedTopUpKobo ?? maxAllowed, maxAllowed) : null;

  let creditSpentKobo = 0;
  if (approvedTopUpKobo) {
    const balance = await getBalanceKobo(
      { recipientId: order.ownerUserId, storeId: order.storeId, kind: "delivery" },
      deps.creditsDeps,
    );
    creditSpentKobo = Math.min(Math.max(0, balance), approvedTopUpKobo);
  }
  const outstandingKobo = (approvedTopUpKobo ?? 0) - creditSpentKobo;

  const updated = await repo.reviewRiderAdjustment({
    id: parsed.orderId,
    decision: parsed.decision,
    approvedTopUpKobo,
    creditSpentKobo,
    outstandingKobo,
    rejectionReason: parsed.decision === "rejected" ? parsed.rejectionReason?.trim() || "Declined by finance review." : null,
    reviewerEmail: reviewerEmail.trim().toLowerCase(),
    now,
  });
  if (!updated) {
    throw new PersonalShopperError(409, "ALREADY_REVIEWED", "This rider fare adjustment was already reviewed.");
  }

  if (creditSpentKobo > 0) {
    await recordDebit(
      {
        idempotencyKey: `rider:${parsed.orderId}`,
        recipientId: order.ownerUserId,
        storeId: order.storeId,
        cycleId: order.packageId,
        kind: "delivery",
        amountKobo: creditSpentKobo,
        note: "Rider fare top-up (receipt-backed)",
      },
      deps.creditsDeps,
    );
  }

  return {
    orderId: parsed.orderId,
    storeName: updated.storeName,
    status: parsed.decision,
    approvedTopUpKobo,
    creditSpentKobo,
    outstandingKobo,
  };
}

export async function listPendingRiderAdjustmentsForAdmin(
  deps: PersonalShopperDeps = {},
): Promise<AdminPendingRiderAdjustmentDto[]> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const docs = await repo.listPendingRiderAdjustments();
  return docs.flatMap((doc) => {
    const adjustment = serializeRiderAdjustment(doc.riderAdjustment);
    if (!adjustment || !doc._id) return [];
    return [{
      orderId: doc._id.toHexString(),
      storeId: doc.storeId,
      storeName: doc.storeName,
      deliveryArea: doc.deliveryArea,
      deliveryCity: doc.deliveryCity,
      distanceKm: doc.distanceKm,
      deliveryCostKobo: doc.dispatchDeliveryCostKobo ?? doc.quotedDeliveryCostKobo,
      conciergeFeeKobo: doc.conciergeFeeKobo,
      orderStatus: doc.status,
      adjustment,
    }];
  });
}

/**
 * Settlement of the rider top-up checkout: the paid amount was credited as delivery
 * credit; spend it on the outstanding rider fare. Idempotent per order.
 */
export async function settleRiderTopUp(
  psOrderId: string,
  reference: string,
  deps: PersonalShopperDeps = {},
): Promise<boolean> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const order = await repo.findById(psOrderId);
  const outstanding = order?.riderAdjustment?.outstandingKobo ?? 0;
  if (!order || outstanding <= 0) return false;
  await recordDebit(
    {
      idempotencyKey: `rider_paid:${psOrderId}:${reference}`,
      recipientId: order.ownerUserId,
      storeId: order.storeId,
      cycleId: order.packageId,
      kind: "delivery",
      amountKobo: outstanding,
      note: "Rider fare top-up paid by recipient",
    },
    deps.creditsDeps,
  );
  return repo.markRiderOutstandingPaid(psOrderId, reference, now);
}

// ---------------------------------------------------------------------------
// Her side: actions, dispatch, shortfall
// ---------------------------------------------------------------------------

export interface RecipientActionsOrderDto {
  id: string;
  packageId: string;
  basketId: string;
  basketName: string;
  /** Her goods credit at this order's store. */
  goodsCreditKobo: number;
  /** Her delivery credit at this order's store. */
  deliveryCreditKobo: number;
  /** False when she turned the personal shopper off for this basket: it cannot be sent. */
  shopperAllowed: boolean;
  status: PersonalShopperOrderStatus;
  storeId: string;
  storeName: string;
  deliveryAddress: string;
  deliveryArea: string;
  deliveryCity: string;
  distanceKm: number;
  conciergeFeeKobo: number;
  quotedDeliveryCostKobo: number;
  dispatchDeliveryCostKobo: number | null;
  feePaidKobo: number;
  customLocationUsed: boolean;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  pendingShortfall: {
    reference: string;
    amountKobo: number;
    deliveryCostKobo: number;
    deliveryAddress: string;
    deliveryArea: string;
  } | null;
  /** Approved rider top-up she still owes (0 when none or already paid). */
  riderTopUpDueKobo: number;
  /** The store's till spend for this delivery, for her to approve. */
  tillSpend: TillSpendDto | null;
}

export interface RecipientActionsOverviewDto {
  whatsappConfirmed: boolean;
  whatsappVerified: boolean;
  noWhatsappConfirmed: boolean;
  hasActiveCycle: boolean;
  cycleReady: boolean;
  giftingCutoffDate: string | null;
  listedItemCount: number;
  giftedItemCount: number;
  /** Goods credit across all her stores (each spendable only at its own store). */
  availableCreditsKobo: number;
  /** One Personal Shopper booking per basket this cycle. */
  personalShopperOrders: RecipientActionsOrderDto[];
  /** Any basket's delivery waits for her and the cycle is ready. */
  canInitiateDelivery: boolean;
  canCloseEarlyAndDeliver: boolean;
  canWalkInRedeem: boolean;
  pendingActionCount: number;
}

export interface DispatchQuoteDto {
  inRange: boolean;
  maxDeliveryRadiusKm: number;
  distanceKm: number;
  /** Delivery cost recomputed for this address. */
  deliveryCostKobo: number;
  /** Store's concierge share (locked) + deliveryCostKobo: what dispatch takes from her delivery credit. */
  dueKobo: number;
  deliveryCreditKobo: number;
  /** What she pays before the store is alerted (0 when credit covers it). */
  shortfallKobo: number;
}

export async function getRecipientActionsOverview(
  ownerUserId: string,
  deps: PersonalShopperDeps = {},
): Promise<RecipientActionsOverviewDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [profile, wishlist, pkg, baskets] = await Promise.all([
    repo.findProfileByUserId(ownerUserId),
    repo.findWishlistByUserId(ownerUserId),
    repo.findActivePackageByUserId(ownerUserId),
    repo.listBaskets(ownerUserId),
  ]);
  const shopperOffBasketIds = new Set(
    baskets.filter((b) => b._id && b.allowShopper === false).map((b) => b._id!.toHexString()),
  );

  const whatsappConfirmed = profile ? isWhatsAppConfirmed(profile) : false;
  const packageId = pkg?._id ? pkg._id.toHexString() : null;
  const [giftItems, psOrders, balances] = await Promise.all([
    packageId ? repo.listGiftItemsForPackage(packageId) : Promise.resolve([] as GiftItemDocument[]),
    packageId ? repo.listByPackage(packageId) : Promise.resolve([] as PersonalShopperOrderDocument[]),
    listBalancesForRecipient(ownerUserId, deps.creditsDeps),
  ]);
  const balanceAt = (storeId: string, kind: "goods" | "delivery") =>
    balances.find((b) => b.storeId === storeId && b.kind === kind)?.balanceKobo ?? 0;
  const availableCreditsKobo = balances.filter((b) => b.kind === "goods").reduce((sum, b) => sum + Math.max(0, b.balanceKobo), 0);

  const listedItemCount = wishlist?.items.length ?? 0;
  const giftedItemCount = giftItems.filter((g) => g.status === "gifted").length;
  const cycleReady = Boolean(
    pkg &&
      (pkg.fulfilmentStatus === "open" ||
        pkg.status === "locked" ||
        (listedItemCount > 0 && giftedItemCount >= listedItemCount)),
  );

  const orderDtos: RecipientActionsOrderDto[] = psOrders
    .filter((o) => o._id)
    .map((psOrder) => {
      const rider = psOrder.riderAdjustment;
      return {
        id: psOrder._id!.toHexString(),
        packageId: psOrder.packageId,
        basketId: psOrder.basketId,
        basketName: psOrder.basketName,
        goodsCreditKobo: balanceAt(psOrder.storeId, "goods"),
        deliveryCreditKobo: balanceAt(psOrder.storeId, "delivery"),
        shopperAllowed: !shopperOffBasketIds.has(psOrder.basketId),
        status: psOrder.status,
        storeId: psOrder.storeId,
        storeName: psOrder.storeName,
        deliveryAddress: psOrder.deliveryAddress,
        deliveryArea: psOrder.deliveryArea,
        deliveryCity: psOrder.deliveryCity,
        distanceKm: psOrder.distanceKm,
        conciergeFeeKobo: psOrder.conciergeFeeKobo,
        quotedDeliveryCostKobo: psOrder.quotedDeliveryCostKobo,
        dispatchDeliveryCostKobo: psOrder.dispatchDeliveryCostKobo,
        feePaidKobo: psOrder.feePaidKobo,
        customLocationUsed: Boolean(psOrder.customLocationUsed),
        dispatchedAt: psOrder.dispatchedAt ? psOrder.dispatchedAt.toISOString() : null,
        deliveredAt: psOrder.deliveredAt ? psOrder.deliveredAt.toISOString() : null,
        pendingShortfall: psOrder.pendingShortfall
          ? {
              reference: psOrder.pendingShortfall.reference,
              amountKobo: psOrder.pendingShortfall.amountKobo,
              deliveryCostKobo: psOrder.pendingShortfall.deliveryCostKobo,
              deliveryAddress: psOrder.pendingShortfall.deliveryAddress,
              deliveryArea: psOrder.pendingShortfall.deliveryArea,
            }
          : null,
        riderTopUpDueKobo: rider?.status === "approved" && !rider.outstandingPaidAt ? (rider.outstandingKobo ?? 0) : 0,
        tillSpend: serializeTillSpend(psOrder.tillSpend),
      };
    });

  // A switched-off basket keeps its delivery credit but cannot be sent until she turns it back on.
  const awaiting = orderDtos.filter((o) => o.status === "awaiting_recipient" && o.shopperAllowed);
  const canInitiateDelivery = awaiting.length > 0 && cycleReady;
  const canCloseEarlyAndDeliver = awaiting.length > 0 && !cycleReady && availableCreditsKobo > 0;
  const canWalkInRedeem = availableCreditsKobo > 0;

  let pendingActionCount = 0;
  if (profile && !whatsappConfirmed) pendingActionCount += 1;
  if (canInitiateDelivery) pendingActionCount += awaiting.length;
  else if (cycleReady && availableCreditsKobo > 0 && orderDtos.length === 0) pendingActionCount += 1;
  pendingActionCount += orderDtos.filter((o) => o.riderTopUpDueKobo > 0).length;
  pendingActionCount += orderDtos.filter((o) => o.tillSpend?.status === "pending").length;

  return {
    whatsappConfirmed,
    whatsappVerified: Boolean(profile?.whatsappVerified),
    noWhatsappConfirmed: Boolean(profile?.noWhatsappConfirmed),
    hasActiveCycle: Boolean(pkg),
    cycleReady,
    giftingCutoffDate: pkg?.giftingCutoffDate ?? null,
    listedItemCount,
    giftedItemCount,
    availableCreditsKobo,
    personalShopperOrders: orderDtos,
    canInitiateDelivery,
    canCloseEarlyAndDeliver,
    canWalkInRedeem,
    pendingActionCount,
  };
}

const dropoffLocationSchema = z.object({
  formattedAddress: z.string().trim().min(4).max(240),
  area: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(80),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const dispatchInputSchema = z.object({
  orderId: z.string().trim().min(1),
  closeCycleEarly: z.boolean().optional().default(false),
  /** One-off drop-off; when absent her saved address is used. */
  customLocation: dropoffLocationSchema.nullable().optional(),
});

export type DispatchInput = z.infer<typeof dispatchInputSchema>;

interface ResolvedDispatch {
  order: PersonalShopperOrderDocument & { _id: ObjectId };
  quote: DispatchQuoteDto;
  address: { deliveryAddress: string; deliveryArea: string; deliveryCity: string; customLocationUsed: boolean };
}

async function resolveDispatch(
  ownerUserId: string,
  input: DispatchInput,
  deps: PersonalShopperDeps,
): Promise<ResolvedDispatch> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [settings, order, profile] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findById(input.orderId),
    repo.findProfileByUserId(ownerUserId),
  ]);
  if (!order || !order._id || order.ownerUserId !== ownerUserId) {
    throw new PersonalShopperError(404, "ORDER_NOT_FOUND", "Delivery order was not found.");
  }
  if (order.status !== "awaiting_recipient") {
    throw new PersonalShopperError(409, "ALREADY_DISPATCHED", "This delivery has already been sent to the store.");
  }
  const [store, baskets] = await Promise.all([repo.findPartnerStoreById(order.storeId), repo.listBaskets(ownerUserId)]);
  if (!store) throw new PersonalShopperError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  const basket = baskets.find((b) => b._id?.toHexString() === order.basketId);
  if (basket && basket.allowShopper === false) {
    throw new PersonalShopperError(
      409,
      "SHOPPER_OFF",
      `You turned the personal shopper off for ${basket.name}. Turn it back on to send a delivery, or redeem in store with your Care Pass.`,
    );
  }

  const point = input.customLocation ?? profile?.location ?? null;
  if (!point) {
    throw new PersonalShopperError(400, "NO_ADDRESS", "Add your delivery address before sending this to the store.");
  }
  const distanceKm = storeDistanceKm(store, point);
  if (distanceKm === null) throw new PersonalShopperError(400, "NO_ADDRESS", "We could not place that address.");
  const maxDeliveryRadiusKm = effectiveRadiusKm(store, settings);
  const inRange = distanceKm <= maxDeliveryRadiusKm;

  // Concierge fee was locked at payment. Only the trip is recomputed, from the real distance.
  const deliveryCostKobo = inRange ? computeDeliveryCostKobo(distanceKm, deliveryRuleFromSettings(settings)) : 0;
  const dueKobo = deliveryCreditDueKobo(order, deliveryCostKobo);
  const deliveryCreditKobo = await getBalanceKobo(
    { recipientId: ownerUserId, storeId: order.storeId, kind: "delivery" },
    deps.creditsDeps,
  );

  return {
    order: order as PersonalShopperOrderDocument & { _id: ObjectId },
    quote: {
      inRange,
      maxDeliveryRadiusKm,
      distanceKm,
      deliveryCostKobo,
      dueKobo,
      deliveryCreditKobo,
      shortfallKobo: inRange ? Math.max(0, dueKobo - deliveryCreditKobo) : 0,
    },
    address: input.customLocation
      ? {
          deliveryAddress: input.customLocation.formattedAddress,
          deliveryArea: input.customLocation.area,
          deliveryCity: input.customLocation.city,
          customLocationUsed: true,
        }
      : {
          deliveryAddress: order.deliveryAddress,
          deliveryArea: order.deliveryArea,
          deliveryCity: order.deliveryCity,
          customLocationUsed: false,
        },
  };
}

/** Live dispatch quote for her saved address or a one-off drop-off. Changes nothing. */
export async function quotePersonalShopperDispatch(
  ownerUserId: string,
  rawInput: unknown,
  deps: PersonalShopperDeps = {},
): Promise<DispatchQuoteDto> {
  const input = dispatchInputSchema.parse(rawInput);
  return (await resolveDispatch(ownerUserId, input, deps)).quote;
}

async function finishDispatch(
  resolved: { order: PersonalShopperOrderDocument & { _id: ObjectId }; dueKobo: number; deliveryCostKobo: number; distanceKm: number; address: ResolvedDispatch["address"]; closeCycleEarly: boolean },
  deps: PersonalShopperDeps,
): Promise<PersonalShopperOrderDocument | null> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const orderId = resolved.order._id.toHexString();

  // Spend delivery credit (concierge + recomputed trip). Idempotent per order.
  if (resolved.dueKobo > 0) {
    await recordDebit(
      {
        idempotencyKey: `dispatch:${orderId}`,
        recipientId: resolved.order.ownerUserId,
        storeId: resolved.order.storeId,
        cycleId: resolved.order.packageId,
        kind: "delivery",
        amountKobo: resolved.dueKobo,
        note: "Personal Shopper concierge + delivery at dispatch",
      },
      deps.creditsDeps,
    );
  }
  // Sending a basket to the store closes that basket for this cycle. The cycle itself only
  // locks once all her baskets are closed (or straight away if this is her only one).
  const closure = deps.basketClosure ?? (deps.repo ? null : createMongoBasketClosureStore());
  if (closure) {
    await closeBasket({ packageId: resolved.order.packageId, basketId: resolved.order.basketId }, closure, now);
  }

  const updated = await repo.dispatchToStoreAtomically({
    id: orderId,
    ownerUserId: resolved.order.ownerUserId,
    patch: {
      ...resolved.address,
      distanceKm: resolved.distanceKm,
      dispatchDeliveryCostKobo: resolved.deliveryCostKobo,
      deliveryCreditSpentKobo: resolved.dueKobo,
    },
    now,
  });
  if (!updated) return null;

  const store = await repo.findPartnerStoreById(updated.storeId);
  if (store) {
    try {
      await dispatchNewDeliveryAlerts(updated, store, { ...deps.alertDeps, now: deps.now });
    } catch {
      // Never fail dispatch on transient alert errors.
    }
  }
  return updated;
}

export type DispatchResult =
  | { status: "dispatched"; order: PersonalShopperOrderDocument }
  | { status: "shortfall"; quote: DispatchQuoteDto };

/**
 * She sends her delivery to the store. Delivery credit pays first. If it does not
 * cover concierge + the recomputed delivery cost, nothing is dispatched and she is
 * asked to pay the shortfall (see the shortfall checkout in the gifting service).
 */
export async function initiatePersonalShopperDispatch(
  ownerUserId: string,
  rawInput: unknown,
  deps: PersonalShopperDeps = {},
): Promise<DispatchResult> {
  const input = dispatchInputSchema.parse(rawInput);
  const overview = await getRecipientActionsOverview(ownerUserId, deps);
  if (!overview.cycleReady && !input.closeCycleEarly) {
    throw new PersonalShopperError(409, "CYCLE_NOT_READY", "Your cycle is still open for gifting. Choose 'Close cycle early' if you want delivery now.");
  }
  const thisOrder = overview.personalShopperOrders.find((o) => o.id === input.orderId);
  if (!thisOrder || thisOrder.goodsCreditKobo <= 0) {
    throw new PersonalShopperError(409, "NO_CREDITS", "Wait until at least one gift is paid for before sending a delivery.");
  }
  const resolved = await resolveDispatch(ownerUserId, input, deps);
  if (!resolved.quote.inRange) {
    throw new PersonalShopperError(
      400,
      "OUT_OF_RANGE",
      `That address is outside this store's ${resolved.quote.maxDeliveryRadiusKm} km delivery radius. Pick a nearer spot or use your saved address.`,
    );
  }
  if (resolved.quote.shortfallKobo > 0) return { status: "shortfall", quote: resolved.quote };

  try {
    const updated = await finishDispatch(
      {
        order: resolved.order,
        dueKobo: resolved.quote.dueKobo,
        deliveryCostKobo: resolved.quote.deliveryCostKobo,
        distanceKm: resolved.quote.distanceKm,
        address: resolved.address,
        closeCycleEarly: input.closeCycleEarly,
      },
      deps,
    );
    if (!updated) throw new PersonalShopperError(409, "ALREADY_DISPATCHED", "This delivery has already been sent to the store.");
    return { status: "dispatched", order: updated };
  } catch (error) {
    if (error instanceof InsufficientCreditError) {
      return { status: "shortfall", quote: { ...resolved.quote, deliveryCreditKobo: error.availableKobo, shortfallKobo: resolved.quote.dueKobo - error.availableKobo } };
    }
    throw error;
  }
}

/** Saves the pending shortfall before her split checkout starts. Returns the fresh quote. */
export async function prepareDeliveryShortfall(
  ownerUserId: string,
  rawInput: unknown,
  reference: string,
  deps: PersonalShopperDeps = {},
): Promise<{ order: PersonalShopperOrderDocument; quote: DispatchQuoteDto }> {
  const input = dispatchInputSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const resolved = await resolveDispatch(ownerUserId, input, deps);
  if (!resolved.quote.inRange) {
    throw new PersonalShopperError(400, "OUT_OF_RANGE", `That address is outside this store's ${resolved.quote.maxDeliveryRadiusKm} km delivery radius.`);
  }
  if (resolved.quote.shortfallKobo <= 0) {
    throw new PersonalShopperError(400, "NO_SHORTFALL", "Your delivery credit already covers this delivery.");
  }
  const saved = await repo.savePendingShortfall({
    id: input.orderId,
    ownerUserId,
    pendingShortfall: {
      reference,
      amountKobo: resolved.quote.shortfallKobo,
      deliveryCostKobo: resolved.quote.deliveryCostKobo,
      ...resolved.address,
      distanceKm: resolved.quote.distanceKm,
      closeCycleEarly: input.closeCycleEarly,
      createdAt: now,
    },
    now,
  });
  if (!saved) throw new PersonalShopperError(409, "ALREADY_DISPATCHED", "This delivery has already been sent to the store.");
  return { order: saved, quote: resolved.quote };
}

/**
 * Settlement of the shortfall checkout. The paid amount is already delivery credit;
 * spend concierge + the recomputed delivery cost and alert the store.
 */
export async function completeDeliveryShortfallAndDispatch(
  psOrderId: string,
  reference: string,
  deps: PersonalShopperDeps = {},
): Promise<{ dispatched: boolean; order: PersonalShopperOrderDocument | null }> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const order = await repo.findById(psOrderId);
  const pending = order?.pendingShortfall;
  if (!order || !order._id || order.status !== "awaiting_recipient" || !pending || pending.reference !== reference) {
    return { dispatched: false, order: order ?? null };
  }
  try {
    const updated = await finishDispatch(
      {
        order: order as PersonalShopperOrderDocument & { _id: ObjectId },
        dueKobo: deliveryCreditDueKobo(order, pending.deliveryCostKobo),
        deliveryCostKobo: pending.deliveryCostKobo,
        distanceKm: pending.distanceKm,
        address: {
          deliveryAddress: pending.deliveryAddress,
          deliveryArea: pending.deliveryArea,
          deliveryCity: pending.deliveryCity,
          customLocationUsed: pending.customLocationUsed,
        },
        closeCycleEarly: pending.closeCycleEarly,
      },
      deps,
    );
    return { dispatched: Boolean(updated), order: updated };
  } catch (error) {
    // Credit moved between quote and payment: the paid amount stays as delivery credit
    // and she can dispatch again from her actions screen.
    if (error instanceof InsufficientCreditError) return { dispatched: false, order };
    throw error;
  }
}
