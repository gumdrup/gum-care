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
  type RecipientProfileDocument,
  type StoreProductDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import { haversineDistanceKm } from "@/lib/location/places";
import { getRoadDistanceKm, type RoadDistanceDeps } from "@/lib/location/road-distance";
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
 * - concierge fee: a % of her list total (settings), 75% store / 25% Gumdrup,
 *   LOCKED at payment and never recomputed;
 * - delivery cost: per started km step of ROAD distance store→address (settings), 100% to
 *   the store, quoted at payment and RECOMPUTED when she sends the delivery.
 *
 * Both become `delivery` credit at the store. When she sends the delivery, the concierge share
 * plus the recomputed delivery cost are spent from delivery credit. If credit doesn't cover it,
 * the gap is recorded as `balanceDueKobo`: the store calls her and collects it before dispatching
 * (no in-app balance payment). A surplus stays as delivery credit at the same store.
 * The store delivers its own way. Nothing here ever creates a payout.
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
  /** True for out-of-radius nationwide delivery: flat delivery only, no Personal Shopper concierge. */
  deliveryOnlyMode?: boolean;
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
  /** What this delivery earns the store: 75% concierge + delivery cost. */
  storeShareKobo: number;
  /** Delivery cost not covered by her delivery credit: call her and collect it before dispatching. */
  balanceDueKobo: number;
  /** Optional tracking link / note the store added when dispatching. */
  trackingUrl: string | null;
  trackingNote: string | null;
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
  /** awaiting_recipient -> open, applying `patch`. */
  dispatchToStoreAtomically(params: {
    id: string;
    ownerUserId: string;
    patch: Partial<PersonalShopperOrderDocument>;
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
  roadDistanceDeps?: RoadDistanceDeps;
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

    async dispatchToStoreAtomically({ id, ownerUserId, patch, now }) {
      if (!ObjectId.isValid(id)) return null;
      return (await orders()).findOneAndUpdate(
        { _id: new ObjectId(id), ownerUserId, status: "awaiting_recipient" },
        { $set: { ...patch, status: "open", dispatchedAt: now, updatedAt: now } },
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

/** Straight-line distance store → point, in km. Used for the delivery RADIUS only. */
export function storeDistanceKm(store: PartnerStoreDocument, point: { lat: number; lng: number }): number | null {
  if (!store.location || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  return haversineDistanceKm(point.lat, point.lng, store.location.coordinates[1], store.location.coordinates[0]);
}

/**
 * Road distance store → point for the delivery COST (Google Routes, cached; straight-line
 * fallback). Null when the store or point has no coordinates.
 */
export async function storeDeliveryDistanceKm(
  store: PartnerStoreDocument | null,
  point: { lat: number; lng: number } | null | undefined,
  deps: PersonalShopperDeps = {},
): Promise<number | null> {
  if (!store?.location || !point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const from = { lat: store.location.coordinates[1], lng: store.location.coordinates[0] };
  return (await getRoadDistanceKm(from, point, deps.roadDistanceDeps)).km;
}

export interface DeliveryQuote {
  eligible: boolean;
  reason: PersonalShopperEligibilityReason;
  distanceKm: number | null;
  conciergeFeeKobo: number;
  conciergeStoreShareKobo: number;
  deliveryCostKobo: number;
  /** True when nationwide inter-state delivery applies (delivery only — no Personal Shopper concierge). */
  deliveryOnlyMode?: boolean;
}

/** Default flat inter-state delivery fee (₦4,500) if a nationwide store has none configured. */
export const DEFAULT_INTERSTATE_DELIVERY_FEE_KOBO = 450_000;

function effectiveInterstateFeeKobo(store: PartnerStoreDocument): number {
  return typeof store.interstateDeliveryFeeKobo === "number" &&
    Number.isFinite(store.interstateDeliveryFeeKobo) &&
    store.interstateDeliveryFeeKobo > 0
    ? store.interstateDeliveryFeeKobo
    : DEFAULT_INTERSTATE_DELIVERY_FEE_KOBO;
}

/** The up-front quote shown on her list and charged in checkout. */
export function quoteListDelivery(params: {
  settings: AppSettings;
  store: PartnerStoreDocument | null;
  recipientLocation: { lat: number; lng: number; city?: string | null } | null | undefined;
  listTotalKobo: number;
  /** Her personal shopper switch for this basket (missing = on). */
  allowShopper?: boolean;
  /** Road distance for the cost (see storeDeliveryDistanceKm). Missing: straight-line distance. */
  deliveryDistanceKm?: number | null;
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

  const nationwide = Boolean(store.nationwide);
  const straightKm = storeDistanceKm(store, params.recipientLocation);
  if (straightKm === null && !nationwide) return none("no_location");

  const maxRadiusKm = effectiveRadiusKm(store, settings);
  const withinLocalRadius = straightKm !== null && straightKm <= maxRadiusKm;

  if (!withinLocalRadius && !nationwide) {
    return none("out_of_delivery_range", straightKm);
  }

  const distanceKm = withinLocalRadius
    ? (params.deliveryDistanceKm ?? straightKm ?? 0)
    : (straightKm ?? 0);
  // Outside local radius on a nationwide store: flat delivery only (no Personal Shopper concierge fee).
  if (!withinLocalRadius && nationwide) {
    return {
      eligible: true,
      reason: "eligible",
      distanceKm,
      conciergeFeeKobo: 0,
      conciergeStoreShareKobo: 0,
      deliveryCostKobo: effectiveInterstateFeeKobo(store),
      deliveryOnlyMode: true,
    };
  }
  const concierge = computeConciergeFee(params.listTotalKobo, conciergeRuleFromSettings(settings));
  const deliveryCostKobo = computeDeliveryCostKobo(distanceKm, deliveryRuleFromSettings(settings));

  return {
    eligible: true,
    reason: "eligible",
    distanceKm,
    conciergeFeeKobo: concierge.conciergeFeeKobo,
    conciergeStoreShareKobo: concierge.storeShareKobo,
    deliveryCostKobo,
    deliveryOnlyMode: false,
  };
}

function summaryFromQuote(
  quote: DeliveryQuote,
  store: PartnerStoreDocument | null,
  existing: PersonalShopperOrderDocument | null,
  coveredByOrderId: string | null,
  existingDeliveryCreditKobo = 0,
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
      deliveryOnlyMode: existing.conciergeFeeKobo === 0,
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
      deliveryOnlyMode: Boolean(quote.deliveryOnlyMode),
      storeId,
      storeName,
    };
  }
  // Reuse unused rolled-over delivery credit at this store so friends aren't charged again
  // when her existing delivery credit already covers the store's concierge share + trip cost.
  const requiredStoreCreditKobo = quote.conciergeStoreShareKobo + quote.deliveryCostKobo;
  if (quote.eligible && requiredStoreCreditKobo > 0 && existingDeliveryCreditKobo >= requiredStoreCreditKobo) {
    return {
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
      orderId: null,
      orderStatus: "awaiting_recipient",
      conciergeFeeKobo: quote.conciergeFeeKobo,
      deliveryFeeKobo: quote.deliveryCostKobo,
      feeKobo: quote.conciergeFeeKobo + quote.deliveryCostKobo,
      deliveryOnlyMode: Boolean(quote.deliveryOnlyMode),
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
    deliveryOnlyMode: Boolean(quote.deliveryOnlyMode),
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
  /** Existing unused delivery credit at this store (prevents double-charging across cycles). */
  existingDeliveryCreditKobo?: number;
  allowShopper?: boolean;
  deliveryDistanceKm?: number | null;
}): { summary: PersonalShopperSummaryDto; quote: DeliveryQuote } {
  const quote = quoteListDelivery(params);
  return {
    quote,
    summary: summaryFromQuote(
      quote,
      params.store,
      params.existingOrder ?? null,
      params.personalShopperCoveredByOrderId ?? null,
      params.existingDeliveryCreditKobo ?? 0,
    ),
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
    const [existingOrder, store, listTotalKobo, existingDeliveryCreditKobo] = await Promise.all([
      packageId ? repo.findByPackageAndBasket(packageId, basketId) : Promise.resolve(null),
      repo.findPartnerStoreById(basket.storeId),
      listTotalForItems(items, repo),
      !deps.repo || deps.creditsDeps
        ? getBalanceKobo({ recipientId: ownerUserId, storeId: basket.storeId, kind: "delivery" }, deps.creditsDeps).then((v) =>
            Math.max(0, v),
          )
        : Promise.resolve(0),
    ]);
    const deliveryDistanceKm = existingOrder ? null : await storeDeliveryDistanceKm(store, profile?.location, deps);
    const { summary } = buildPersonalShopperSummary({
      deliveryDistanceKm,
      settings,
      store,
      recipientLocation: profile?.location ?? null,
      listTotalKobo,
      existingOrder,
      personalShopperCoveredByOrderId: pkg?.personalShopperCoverage?.[basketId] ?? null,
      existingDeliveryCreditKobo,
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
  const distanceKm = (await storeDeliveryDistanceKm(store, profile.location, deps)) ?? 0;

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
    balanceDueKobo: 0,
    trackingUrl: null,
    trackingNote: null,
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
    (doc.dispatchDeliveryCostKobo ?? doc.quotedDeliveryCostKobo)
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
    storeShareKobo: storeShareOf(doc),
    balanceDueKobo: doc.balanceDueKobo ?? 0,
    trackingUrl: doc.trackingUrl ?? null,
    trackingNote: doc.trackingNote ?? null,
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
  /** Optional when dispatching: a rider tracking link and/or a short note she and her gifters see. */
  trackingUrl: z
    .string()
    .trim()
    .max(500)
    .url("Enter a full tracking link starting with https://")
    .refine((v) => /^https?:\/\//i.test(v), "Enter a full tracking link starting with https://")
    .optional()
    .nullable()
    .or(z.literal("")),
  trackingNote: z.string().trim().max(200).optional().nullable(),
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
    patch.trackingUrl = parsed.trackingUrl || null;
    patch.trackingNote = parsed.trackingNote?.trim() || null;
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
// Her side: actions, dispatch
// ---------------------------------------------------------------------------

/** What she and the friends who gifted see: Paid -> Dispatched -> Delivered. */
export type SimpleDeliveryStatus = "paid" | "dispatched" | "delivered";

export function simpleDeliveryStatus(status: PersonalShopperOrderStatus): SimpleDeliveryStatus {
  if (status === "delivered") return "delivered";
  if (status === "out_for_delivery") return "dispatched";
  return "paid";
}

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
  /** True for out-of-radius nationwide delivery (flat delivery only, no Personal Shopper concierge). */
  deliveryOnlyMode: boolean;
  /** True when this order's partner store is paused/deactivated on Gumdrup. */
  storeInactive: boolean;
  /** Item funding counts for THIS basket specifically. */
  basketListedItemCount: number;
  basketGiftedItemCount: number;
  /** True when this specific basket is ready to deliver without closing early. */
  cycleReady: boolean;
  canInitiateDelivery: boolean;
  canCloseEarlyAndDeliver: boolean;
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
  /** Delivery cost her credit didn't cover: the store calls her for it before dispatching. */
  balanceDueKobo: number;
  simpleStatus: SimpleDeliveryStatus;
  outForDeliveryAt: string | null;
  trackingUrl: string | null;
  trackingNote: string | null;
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
  /** Stores where she still holds credit but the store is currently paused on Gumdrup. */
  inactiveCreditStores: Array<{
    storeId: string;
    storeName: string;
    goodsKobo: number;
    deliveryKobo: number;
  }>;
  /** Active stores where she holds rolled-over delivery credit with ₦0 goods credit (and no awaiting order card). */
  strandedDeliveryCredits: Array<{
    storeId: string;
    storeName: string;
    deliveryKobo: number;
  }>;
  /** Any basket's delivery waits for her and is ready to send. */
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
  /** What her credit doesn't cover: the store calls her and collects it before dispatching (0 when covered). */
  balanceDueKobo: number;
}

function lagosToday(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function getRecipientActionsOverview(
  ownerUserId: string,
  deps: PersonalShopperDeps = {},
): Promise<RecipientActionsOverviewDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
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

  // Resolve store metadata (including inactive stores) for every order, basket, and non-zero balance.
  const storeIdsToLoad = Array.from(
    new Set([
      ...psOrders.map((o) => o.storeId),
      ...baskets.filter((b) => b.status !== "closed" && b.storeId).map((b) => b.storeId!),
      ...balances.filter((b) => b.balanceKobo > 0).map((b) => b.storeId),
    ]),
  );
  const loadedStores = await Promise.all(storeIdsToLoad.map((id) => repo.findPartnerStoreById(id)));
  const storeById = new Map<string, PartnerStoreDocument>();
  for (let i = 0; i < storeIdsToLoad.length; i += 1) {
    const s = loadedStores[i];
    if (s) storeById.set(storeIdsToLoad[i]!, s);
  }

  // If she holds unused rolled-over delivery credit + goods credit at a basket's active store
  // and has no Personal Shopper order for this cycle yet, materialize an awaiting_recipient order
  // so she can dispatch her rolled-over delivery without anyone paying for Personal Shopper again.
  if (pkg && packageId && profile?.location) {
    const existingBasketIds = new Set(psOrders.map((o) => o.basketId));
    const candidates = baskets.filter((b) => {
      if (!b._id || b.status === "closed" || b.allowShopper === false || !b.storeId) return false;
      const bId = b._id.toHexString();
      if (existingBasketIds.has(bId)) return false;
      const s = storeById.get(b.storeId);
      if (!s || !s.active) return false;
      return balanceAt(b.storeId, "goods") > 0 && balanceAt(b.storeId, "delivery") > 0;
    });
    if (candidates.length > 0) {
      const settings = await getSettings(deps.settingsDeps);
      for (const basket of candidates) {
        const basketId = basket._id!.toHexString();
        const store = storeById.get(basket.storeId!)!;
        const items = (wishlist?.items ?? []).filter((i) => i.basketId === basketId);
        const [listTotalKobo, deliveryDistanceKm] = await Promise.all([
          listTotalForItems(items, repo),
          storeDeliveryDistanceKm(store, profile.location, deps),
        ]);
        const quote = quoteListDelivery({
          settings,
          store,
          recipientLocation: profile.location,
          listTotalKobo,
          allowShopper: true,
          deliveryDistanceKm,
        });
        const requiredStoreCreditKobo = quote.conciergeStoreShareKobo + quote.deliveryCostKobo;
        if (
          quote.eligible &&
          requiredStoreCreditKobo > 0 &&
          balanceAt(basket.storeId!, "delivery") >= requiredStoreCreditKobo
        ) {
          const created = await createPersonalShopperOrderOnSettlement(
            {
              packageId,
              basketId,
              basketName: basket.name,
              cycleStartDate: pkg.cycleStartDate,
              ownerUserId,
              storeId: basket.storeId!,
              paidOrderReference: `rollover:${packageId}:${basketId}`,
              payerType: "owner",
              conciergeFeeKobo: quote.conciergeFeeKobo,
              storeConciergeShareKobo: quote.conciergeStoreShareKobo,
              quotedDeliveryCostKobo: quote.deliveryCostKobo,
            },
            deps,
          );
          if (created.order) {
            psOrders.push(created.order);
            existingBasketIds.add(basketId);
          }
        }
      }
    }
  }

  const availableCreditsKobo = balances
    .filter((b) => b.kind === "goods")
    .reduce((sum, b) => sum + Math.max(0, b.balanceKobo), 0);

  const listedItemCount = wishlist?.items.length ?? 0;
  const giftedProductIds = new Set(giftItems.filter((g) => g.status === "gifted").map((g) => g.productId));
  const giftedItemCount = giftItems.filter((g) => g.status === "gifted").length;
  const cutoffPassed = Boolean(pkg?.giftingCutoffDate && lagosToday(now) > pkg.giftingCutoffDate);
  const packageUnlocked = Boolean(
    pkg && (pkg.fulfilmentStatus === "open" || pkg.status === "locked" || cutoffPassed),
  );
  const cycleReady = Boolean(
    pkg && (packageUnlocked || (listedItemCount > 0 && giftedItemCount >= listedItemCount)),
  );

  const orderDtos: RecipientActionsOrderDto[] = psOrders
    .filter((o) => o._id)
    .map((psOrder) => {
      const goodsCreditKobo = balanceAt(psOrder.storeId, "goods");
      const deliveryCreditKobo = balanceAt(psOrder.storeId, "delivery");
      const shopperAllowed = !shopperOffBasketIds.has(psOrder.basketId);
      const store = storeById.get(psOrder.storeId);
      const storeInactive = Boolean(store && !store.active);
      const basketItems = (wishlist?.items ?? []).filter((item) => item.basketId === psOrder.basketId);
      const basketListedItemCount = basketItems.length;
      const basketGiftedItemCount = basketItems.filter((item) => giftedProductIds.has(item.productId)).length;
      const basketClosed = Boolean(pkg?.closedBasketIds?.includes(psOrder.basketId));
      const basketFull = basketListedItemCount > 0 && basketGiftedItemCount >= basketListedItemCount;
      const orderCycleReady = Boolean(pkg && (packageUnlocked || basketClosed || basketFull));
      const canInitiate =
        psOrder.status === "awaiting_recipient" &&
        shopperAllowed &&
        !storeInactive &&
        orderCycleReady &&
        goodsCreditKobo > 0;
      const canCloseEarly =
        psOrder.status === "awaiting_recipient" &&
        shopperAllowed &&
        !storeInactive &&
        !orderCycleReady &&
        goodsCreditKobo > 0;

      return {
        id: psOrder._id!.toHexString(),
        packageId: psOrder.packageId,
        basketId: psOrder.basketId,
        basketName: psOrder.basketName,
        goodsCreditKobo,
        deliveryCreditKobo,
        shopperAllowed,
        deliveryOnlyMode: psOrder.conciergeFeeKobo === 0,
        storeInactive,
        basketListedItemCount,
        basketGiftedItemCount,
        cycleReady: orderCycleReady,
        canInitiateDelivery: canInitiate,
        canCloseEarlyAndDeliver: canCloseEarly,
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
        balanceDueKobo: psOrder.balanceDueKobo ?? 0,
        simpleStatus: simpleDeliveryStatus(psOrder.status),
        outForDeliveryAt: psOrder.outForDeliveryAt ? psOrder.outForDeliveryAt.toISOString() : null,
        trackingUrl: psOrder.trackingUrl ?? null,
        trackingNote: psOrder.trackingNote ?? null,
        tillSpend: serializeTillSpend(psOrder.tillSpend),
      };
    });

  // Summarize credits held at paused stores and rolled-over delivery credits with ₦0 goods credit.
  const awaitingOrderStoreIds = new Set(
    orderDtos.filter((o) => o.status === "awaiting_recipient").map((o) => o.storeId),
  );
  const creditsByStore = new Map<string, { goodsKobo: number; deliveryKobo: number }>();
  for (const b of balances) {
    if (b.balanceKobo <= 0) continue;
    const entry = creditsByStore.get(b.storeId) ?? { goodsKobo: 0, deliveryKobo: 0 };
    if (b.kind === "goods") entry.goodsKobo += b.balanceKobo;
    else entry.deliveryKobo += b.balanceKobo;
    creditsByStore.set(b.storeId, entry);
  }
  const inactiveCreditStores: RecipientActionsOverviewDto["inactiveCreditStores"] = [];
  const strandedDeliveryCredits: RecipientActionsOverviewDto["strandedDeliveryCredits"] = [];
  for (const [storeId, totals] of creditsByStore.entries()) {
    const store = storeById.get(storeId);
    const storeName = store
      ? formatStoreDisplayName(store.name, store.branchName)
      : orderDtos.find((o) => o.storeId === storeId)?.storeName ?? "Partner store";
    if (store && !store.active) {
      inactiveCreditStores.push({
        storeId,
        storeName,
        goodsKobo: totals.goodsKobo,
        deliveryKobo: totals.deliveryKobo,
      });
    } else if (totals.goodsKobo <= 0 && totals.deliveryKobo > 0 && !awaitingOrderStoreIds.has(storeId)) {
      strandedDeliveryCredits.push({
        storeId,
        storeName,
        deliveryKobo: totals.deliveryKobo,
      });
    }
  }

  const readyToSend = orderDtos.filter((o) => o.canInitiateDelivery);
  const canInitiateDelivery = readyToSend.length > 0;
  const canCloseEarlyAndDeliver = orderDtos.some((o) => o.canCloseEarlyAndDeliver);
  const activeGoodsCreditsKobo = Array.from(creditsByStore.entries()).reduce((sum, [storeId, totals]) => {
    const store = storeById.get(storeId);
    if (store && !store.active) return sum;
    return sum + totals.goodsKobo;
  }, 0);
  const canWalkInRedeem = activeGoodsCreditsKobo > 0;

  let pendingActionCount = 0;
  if (profile && !whatsappConfirmed) pendingActionCount += 1;
  if (canInitiateDelivery) pendingActionCount += readyToSend.length;
  else if (cycleReady && activeGoodsCreditsKobo > 0 && orderDtos.length === 0) pendingActionCount += 1;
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
    inactiveCreditStores,
    strandedDeliveryCredits,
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
  if (!store.active) {
    throw new PersonalShopperError(
      409,
      "STORE_INACTIVE",
      "This partner store is currently paused on Gumdrup. Please contact Gumdrup support at hello@gumdrup.com for help with your remaining Care Credits.",
    );
  }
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
  const nationwide = Boolean(store.nationwide);
  const straightKm = storeDistanceKm(store, point);
  if (straightKm === null && !nationwide) {
    throw new PersonalShopperError(400, "NO_ADDRESS", "We could not place that address.");
  }
  const maxDeliveryRadiusKm = effectiveRadiusKm(store, settings);
  const withinLocalRadius = straightKm !== null && straightKm <= maxDeliveryRadiusKm;
  const inRange = withinLocalRadius || nationwide;
  const distanceKm = withinLocalRadius
    ? ((await storeDeliveryDistanceKm(store, point, deps)) ?? straightKm ?? 0)
    : (straightKm ?? 0);

  // Concierge fee was locked at payment. Inside local radius, trip is recomputed from real distance;
  // outside local radius for a nationwide store, the flat inter-state delivery fee applies.
  const deliveryCostKobo = !inRange
    ? 0
    : withinLocalRadius
      ? computeDeliveryCostKobo(distanceKm, deliveryRuleFromSettings(settings))
      : effectiveInterstateFeeKobo(store);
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
      balanceDueKobo: inRange ? Math.max(0, dueKobo - Math.max(0, deliveryCreditKobo)) : 0,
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

/** Debits min(due, delivery credit). Retries once if the balance moved under us. */
async function spendDeliveryCredit(
  order: PersonalShopperOrderDocument,
  orderId: string,
  dueKobo: number,
  deps: PersonalShopperDeps,
): Promise<number> {
  if (dueKobo <= 0) return 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const balance = await getBalanceKobo(
      { recipientId: order.ownerUserId, storeId: order.storeId, kind: "delivery" },
      deps.creditsDeps,
    );
    const amountKobo = Math.min(dueKobo, Math.max(0, balance));
    if (amountKobo <= 0) return 0;
    try {
      await recordDebit(
        {
          idempotencyKey: `dispatch:${orderId}`,
          recipientId: order.ownerUserId,
          storeId: order.storeId,
          cycleId: order.packageId,
          kind: "delivery",
          amountKobo,
          note: "Personal Shopper concierge + delivery at dispatch",
        },
        deps.creditsDeps,
      );
      return amountKobo;
    } catch (error) {
      if (!(error instanceof InsufficientCreditError) || attempt === 1) throw error;
    }
  }
  return 0;
}

async function finishDispatch(
  resolved: { order: PersonalShopperOrderDocument & { _id: ObjectId }; dueKobo: number; deliveryCostKobo: number; distanceKm: number; address: ResolvedDispatch["address"]; closeCycleEarly: boolean },
  deps: PersonalShopperDeps,
): Promise<PersonalShopperOrderDocument | null> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const orderId = resolved.order._id.toHexString();

  // Spend delivery credit (concierge + recomputed trip) up to what she has. Idempotent per order.
  // Whatever credit doesn't cover, the store collects from her by phone before dispatching.
  const spentKobo = await spendDeliveryCredit(resolved.order, orderId, resolved.dueKobo, deps);
  const balanceDueKobo = resolved.dueKobo - spentKobo;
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
      deliveryCreditSpentKobo: spentKobo,
      balanceDueKobo,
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
  if (!deps.repo) {
    void import("@/lib/lifecycle/dormancy").then(({ touchRecipientActivity }) =>
      touchRecipientActivity(updated.ownerUserId, now),
    );
  }

  return updated;
}

export type DispatchResult = { status: "dispatched"; order: PersonalShopperOrderDocument; balanceDueKobo: number };

/**
 * She sends her delivery to the store. Delivery credit pays for concierge + the recomputed
 * delivery cost as far as it goes; any gap is left for the store to collect by phone.
 */
export async function initiatePersonalShopperDispatch(
  ownerUserId: string,
  rawInput: unknown,
  deps: PersonalShopperDeps = {},
): Promise<DispatchResult> {
  const input = dispatchInputSchema.parse(rawInput);
  const overview = await getRecipientActionsOverview(ownerUserId, deps);
  const thisOrder = overview.personalShopperOrders.find((o) => o.id === input.orderId);
  if (thisOrder?.storeInactive) {
    throw new PersonalShopperError(
      409,
      "STORE_INACTIVE",
      "This partner store is currently paused on Gumdrup. Please contact Gumdrup support at hello@gumdrup.com for help with your remaining Care Credits.",
    );
  }
  const orderReady = thisOrder ? thisOrder.cycleReady : overview.cycleReady;
  if (!orderReady && !input.closeCycleEarly) {
    throw new PersonalShopperError(409, "CYCLE_NOT_READY", "This basket is still open for gifting. Choose 'Close this basket early' if you want delivery now.");
  }
  if (!thisOrder || thisOrder.goodsCreditKobo <= 0) {
    throw new PersonalShopperError(409, "NO_CREDITS", "Wait until at least one gift at this store is paid for before sending a delivery.");
  }
  const resolved = await resolveDispatch(ownerUserId, input, deps);
  if (!resolved.quote.inRange) {
    throw new PersonalShopperError(
      400,
      "OUT_OF_RANGE",
      `That address is outside this store's ${resolved.quote.maxDeliveryRadiusKm} km delivery radius. Pick a nearer spot or use your saved address.`,
    );
  }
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
  return { status: "dispatched", order: updated, balanceDueKobo: updated.balanceDueKobo ?? 0 };
}
