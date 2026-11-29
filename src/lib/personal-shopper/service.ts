import { ObjectId } from "mongodb";
import { z } from "zod";
import { getOrCreateCarePass, type CarePassDeps } from "@/lib/care-pass/service";
import { getCycleCreditSummary, type CareCreditsDeps } from "@/lib/credits/ledger";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type GiftItemDocument,
  type OrderPayerType,
  type PackageDocument,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
  type PersonalShopperOrderStatus,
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
import {
  computeDeliveryAllowanceKobo,
  computeEstimatedRoadDistanceKm,
  computePersonalShopperPricing,
  type PersonalShopperPricingBreakdown,
} from "@/lib/pricing/fees";
import type { AppSettings, DeliveryAllowanceTier } from "@/lib/settings/schema";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import { analyzeBasketStores } from "@/lib/stores/basket";
import { formatStoreDisplayName } from "@/lib/stores/service";
import {
  dispatchNewDeliveryAlerts,
  type DeliveryAlertDeps,
} from "./alerts";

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
  | "multi_store"
  | "no_store"
  | "store_no_delivery"
  | "out_of_delivery_range"
  | "already_covered";

export interface RiderFareAdjustmentDto {
  actualFareKobo: number;
  requestedTopUpKobo: number;
  approvedTopUpKobo: number | null;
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
  deliveryAllowanceKobo: number;
  conciergeFeeKobo: number;
  orderStatus: PersonalShopperOrderStatus;
  adjustment: RiderFareAdjustmentDto;
}

export function getApprovedRiderAdjustmentKobo(
  doc: Pick<PersonalShopperOrderDocument, "riderAdjustment">,
): number {
  const adj = doc.riderAdjustment;
  if (
    adj &&
    adj.status === "approved" &&
    typeof adj.approvedTopUpKobo === "number" &&
    adj.approvedTopUpKobo > 0
  ) {
    return adj.approvedTopUpKobo;
  }
  return 0;
}

function serializeRiderAdjustment(
  adj?: RiderFareAdjustmentRecord | null,
): RiderFareAdjustmentDto | null {
  if (!adj) return null;
  return {
    actualFareKobo: adj.actualFareKobo,
    requestedTopUpKobo: adj.requestedTopUpKobo,
    approvedTopUpKobo: adj.approvedTopUpKobo ?? null,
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
  /** Customer-facing concierge line (percentage of full basket, clamped min–max). */
  conciergeFeeKobo: number;
  /** Customer-facing distance-based doorstep delivery line (100% pass-through to store). */
  deliveryFeeKobo: number;
  /** Combined customer total: conciergeFeeKobo + deliveryFeeKobo. */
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
  deliveryAllowanceKobo: number;
  approvedRiderAdjustmentKobo: number;
  riderAdjustment: RiderFareAdjustmentDto | null;
  storePayoutTotalKobo: number;
  payoutId: string | null;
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
  availableCreditsKobo: number | null;
  basketItems: DeliveryBasketItemDto[];
  redemptionId: string | null;
  tillAmountKobo: number | null;
  tillReceiptPhotoUrl: string | null;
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
    storePayoutTotalKobo: number;
  }>;
  latestUnclaimedAt: string | null;
}

export interface PersonalShopperRepository {
  findByPackageId(packageId: string): Promise<PersonalShopperOrderDocument | null>;
  findById(id: string): Promise<PersonalShopperOrderDocument | null>;
  insertOrder(
    doc: PersonalShopperOrderDocument,
  ): Promise<{ inserted: PersonalShopperOrderDocument | null; duplicate: boolean }>;
  listByStoreId(storeId: string): Promise<PersonalShopperOrderDocument[]>;
  listUnclaimedByStoreId(storeId: string): Promise<PersonalShopperOrderDocument[]>;
  claimAtomically(
    id: string,
    storeId: string,
    staffEmail: string,
    now: Date,
  ): Promise<PersonalShopperOrderDocument | null>;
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
  saveRiderAdjustment?(params: {
    id: string;
    storeId: string;
    adjustment: RiderFareAdjustmentRecord;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  reviewRiderAdjustment?(params: {
    id: string;
    decision: "approved" | "rejected";
    approvedTopUpKobo: number | null;
    rejectionReason: string | null;
    reviewerEmail: string;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  listPendingRiderAdjustments?(): Promise<PersonalShopperOrderDocument[]>;
  dispatchToStoreAtomically?(params: {
    id: string;
    ownerUserId: string;
    patch: Partial<PersonalShopperOrderDocument>;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  savePendingTopUp?(params: {
    id: string;
    ownerUserId: string;
    pendingTopUp: NonNullable<PersonalShopperOrderDocument["pendingTopUp"]>;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  completeTopUpAndDispatch?(params: {
    id: string;
    reference: string;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  markPackageClosedIfCollecting?(packageId: string, now: Date): Promise<void>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findWishlistByUserId(userId: string): Promise<WishlistDocument | null>;
  findActivePackageByUserId(userId: string): Promise<PackageDocument | null>;
  findPartnerStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
  listGiftItemsForPackage(packageId: string): Promise<GiftItemDocument[]>;
  listStoreProductsByIds(ids: string[]): Promise<StoreProductDocument[]>;
}

export interface PersonalShopperDeps {
  repo?: PersonalShopperRepository;
  settingsDeps?: SettingsServiceDeps;
  creditsDeps?: CareCreditsDeps;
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
  return {
    async findByPackageId(packageId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOne({ packageId });
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOne({ _id: new ObjectId(id) });
    },

    async insertOrder(doc) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      try {
        const { insertedId } = await personalShopperOrders.insertOne(doc);
        return { inserted: { ...doc, _id: insertedId }, duplicate: false };
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          return { inserted: null, duplicate: true };
        }
        throw error;
      }
    },

    async listByStoreId(storeId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders
        .find({ storeId, status: { $ne: "awaiting_recipient" } })
        .sort({ dispatchedAt: -1, createdAt: -1 })
        .limit(100)
        .toArray();
    },

    async listUnclaimedByStoreId(storeId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders
        .find({ storeId, status: "open" })
        .sort({ createdAt: 1 })
        .limit(50)
        .toArray();
    },

    async claimAtomically(id, storeId, staffEmail, now) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        { _id: new ObjectId(id), storeId, status: "open" },
        {
          $set: {
            status: "claimed",
            claimedByEmail: staffEmail.trim().toLowerCase(),
            claimedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async updateStatus({ id, storeId, expectedStatuses, nextStatus, patch, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          storeId,
          status: { $in: expectedStatuses },
        },
        {
          $set: {
            ...patch,
            status: nextStatus,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async attachRedemption({
      id,
      storeId,
      redemptionId,
      tillAmountKobo,
      tillReceiptPhotoUrl,
      now,
    }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          storeId,
          status: { $in: ["claimed", "shopping", "out_for_delivery"] },
        },
        {
          $set: {
            redemptionId,
            tillAmountKobo,
            ...(tillReceiptPhotoUrl !== undefined
              ? { tillReceiptPhotoUrl }
              : {}),
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async saveRiderAdjustment({ id, storeId, adjustment, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          storeId,
          status: { $in: ["out_for_delivery", "delivered"] },
          payoutId: null,
        },
        {
          $set: {
            riderAdjustment: adjustment,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async reviewRiderAdjustment({
      id,
      decision,
      approvedTopUpKobo,
      rejectionReason,
      reviewerEmail,
      now,
    }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          payoutId: null,
          "riderAdjustment.status": "pending",
        },
        {
          $set: {
            "riderAdjustment.status": decision,
            "riderAdjustment.approvedTopUpKobo":
              decision === "approved" ? approvedTopUpKobo : null,
            "riderAdjustment.rejectionReason":
              decision === "rejected" ? rejectionReason : null,
            "riderAdjustment.reviewedByEmail": reviewerEmail,
            "riderAdjustment.reviewedAt": now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async listPendingRiderAdjustments() {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders
        .find({
          payoutId: null,
          "riderAdjustment.status": "pending",
        })
        .sort({ "riderAdjustment.requestedAt": -1 })
        .limit(100)
        .toArray();
    },

    async dispatchToStoreAtomically({ id, ownerUserId, patch, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          ownerUserId,
          status: "awaiting_recipient",
        },
        {
          $set: {
            ...patch,
            status: "open",
            dispatchedAt: now,
            pendingTopUp: null,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async savePendingTopUp({ id, ownerUserId, pendingTopUp, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          ownerUserId,
          status: "awaiting_recipient",
        },
        {
          $set: {
            pendingTopUp,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async completeTopUpAndDispatch({ id, reference, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const existing = await personalShopperOrders.findOne({
        _id: new ObjectId(id),
        status: "awaiting_recipient",
        "pendingTopUp.reference": reference,
      });
      if (!existing?.pendingTopUp) return null;
      const topUp = existing.pendingTopUp;
      return personalShopperOrders.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          status: "awaiting_recipient",
          "pendingTopUp.reference": reference,
        },
        {
          $set: {
            status: "open",
            deliveryAddress: topUp.deliveryAddress,
            deliveryArea: topUp.deliveryArea,
            deliveryCity: topUp.deliveryCity,
            distanceKm: topUp.distanceKm,
            deliveryAllowanceKobo: topUp.newDeliveryAllowanceKobo,
            feePaidKobo: existing.feePaidKobo + topUp.deltaKobo,
            customLocationUsed: true,
            dispatchedAt: now,
            pendingTopUp: null,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async markPackageClosedIfCollecting(packageId, now) {
      if (!ObjectId.isValid(packageId)) return;
      const db = await getDb();
      const { packages } = getCollections(db);
      await packages.updateOne(
        {
          _id: new ObjectId(packageId),
          $or: [
            { fulfilmentStatus: "collecting" },
            { fulfilmentStatus: { $exists: false } },
          ],
        },
        {
          $set: {
            fulfilmentStatus: "open",
            status: "locked",
            openedAt: now,
            updatedAt: now,
          },
        },
      );
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async findWishlistByUserId(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async findActivePackageByUserId(userId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne({ userId }, { sort: { cycleStartDate: -1 } });
    },

    async findPartnerStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOne({ _id: new ObjectId(storeId) });
    },

    async listGiftItemsForPackage(packageId) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      return giftItems.find({ packageId }).toArray();
    },

    async listStoreProductsByIds(ids) {
      const objectIds = ids
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));
      if (objectIds.length === 0) return [];
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts.find({ _id: { $in: objectIds } }).toArray();
    },
  };
}

/**
 * Computes private straight-line distance, road-adjusted distance (× 1.5), and
 * the 2-line Personal Shopper pricing breakdown (clamped % concierge with
 * proportional store/Gumdrup split + road-distance-tiered delivery pass-through).
 * Uses store-specific delivery tiers when configured, falling back to global settings.
 * Note: `distanceKm` is strictly internal/partner-side and must never be leaked to public givers.
 */
export function resolvePersonalShopperPricing(params: {
  settings: AppSettings;
  basketTotalKobo: number;
  recipientLocation?: { lat: number; lng: number } | null;
  storeLocation?: { lat: number; lng: number } | null;
  storeDeliveryTiers?: ReadonlyArray<DeliveryAllowanceTier> | null;
}): {
  distanceKm: number;
  roadDistanceKm: number;
  breakdown: PersonalShopperPricingBreakdown;
} {
  const hasCoords =
    params.recipientLocation != null &&
    params.storeLocation != null &&
    Number.isFinite(params.recipientLocation.lat) &&
    Number.isFinite(params.recipientLocation.lng) &&
    Number.isFinite(params.storeLocation.lat) &&
    Number.isFinite(params.storeLocation.lng);

  const distanceKm = hasCoords
    ? Math.round(
        haversineDistanceKm(
          params.recipientLocation!.lat,
          params.recipientLocation!.lng,
          params.storeLocation!.lat,
          params.storeLocation!.lng,
        ) * 10,
      ) / 10
    : 0;

  const roadDistanceKm = computeEstimatedRoadDistanceKm(distanceKm);
  const effectiveTiers =
    params.storeDeliveryTiers && params.storeDeliveryTiers.length > 0
      ? params.storeDeliveryTiers
      : params.settings.deliveryAllowanceTiers;

  const deliveryFeeKobo = computeDeliveryAllowanceKobo(
    roadDistanceKm,
    effectiveTiers,
  );

  const breakdown = computePersonalShopperPricing({
    basketTotalKobo: params.basketTotalKobo,
    conciergePercent: params.settings.personalShopperConciergePercent,
    storeSharePercent: params.settings.personalShopperStoreSharePercent,
    minConciergeKobo: params.settings.personalShopperConciergeMinKobo,
    maxConciergeKobo: params.settings.personalShopperConciergeMaxKobo,
    deliveryFeeKobo,
  });

  return { distanceKm, roadDistanceKm, breakdown };
}

/**
 * Pure eligibility rule: Personal Shopper & Delivery is enabled ONLY when
 * all items in the recipient's basket come from 1 partner store that offers
 * delivery and is within its effective delivery radius.
 */
export function evaluatePersonalShopperEligibility(params: {
  wishlistItems: Array<{ storeId?: string | null; storeName?: string | null }>;
  existingOrder?: PersonalShopperOrderDocument | null;
  personalShopperCoveredByOrderId?: string | null;
  storeOffersDelivery?: boolean;
  distanceKm?: number | null;
  maxDeliveryRadiusKm?: number | null;
  conciergeFeeKobo?: number;
  deliveryFeeKobo?: number;
  feeKobo: number;
}): PersonalShopperSummaryDto {
  const {
    wishlistItems,
    existingOrder,
    personalShopperCoveredByOrderId,
    storeOffersDelivery = true,
    distanceKm,
    maxDeliveryRadiusKm,
    feeKobo,
  } = params;
  const deliveryFeeKobo = params.deliveryFeeKobo ?? 0;
  const conciergeFeeKobo =
    params.conciergeFeeKobo ?? Math.max(0, feeKobo - deliveryFeeKobo);

  if (existingOrder) {
    const paidDelivery = existingOrder.deliveryAllowanceKobo;
    const paidConcierge = Math.max(0, existingOrder.feePaidKobo - paidDelivery);
    return {
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
      orderId: existingOrder._id ? existingOrder._id.toHexString() : null,
      orderStatus: existingOrder.status,
      conciergeFeeKobo: paidConcierge,
      deliveryFeeKobo: paidDelivery,
      feeKobo: existingOrder.feePaidKobo,
      storeId: existingOrder.storeId,
      storeName: existingOrder.storeName,
    };
  }

  if (personalShopperCoveredByOrderId) {
    return {
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
      orderId: null,
      orderStatus: "open",
      conciergeFeeKobo,
      deliveryFeeKobo,
      feeKobo,
      storeId: null,
      storeName: null,
    };
  }

  const analysis = analyzeBasketStores(wishlistItems);
  if (analysis.personalShopperEligible && analysis.singleStoreId) {
    const matchedItem = wishlistItems.find(
      (i) => i.storeId?.trim() === analysis.singleStoreId,
    );
    const storeName = matchedItem?.storeName?.trim() || "Partner store";

    if (!storeOffersDelivery) {
      return {
        eligible: false,
        reason: "store_no_delivery",
        alreadyCovered: false,
        orderId: null,
        orderStatus: null,
        conciergeFeeKobo: 0,
        deliveryFeeKobo: 0,
        feeKobo: 0,
        storeId: analysis.singleStoreId,
        storeName,
      };
    }

    if (
      typeof distanceKm === "number" &&
      Number.isFinite(distanceKm) &&
      typeof maxDeliveryRadiusKm === "number" &&
      Number.isFinite(maxDeliveryRadiusKm) &&
      maxDeliveryRadiusKm > 0 &&
      distanceKm > maxDeliveryRadiusKm
    ) {
      return {
        eligible: false,
        reason: "out_of_delivery_range",
        alreadyCovered: false,
        orderId: null,
        orderStatus: null,
        conciergeFeeKobo: 0,
        deliveryFeeKobo: 0,
        feeKobo: 0,
        storeId: analysis.singleStoreId,
        storeName,
      };
    }

    return {
      eligible: true,
      reason: "eligible",
      alreadyCovered: false,
      orderId: null,
      orderStatus: null,
      conciergeFeeKobo,
      deliveryFeeKobo,
      feeKobo,
      storeId: analysis.singleStoreId,
      storeName,
    };
  }

  if (analysis.isMultiStore) {
    return {
      eligible: false,
      reason: "multi_store",
      alreadyCovered: false,
      orderId: null,
      orderStatus: null,
      conciergeFeeKobo: 0,
      deliveryFeeKobo: 0,
      feeKobo: 0,
      storeId: null,
      storeName: null,
    };
  }

  return {
    eligible: false,
    reason: "no_store",
    alreadyCovered: false,
    orderId: null,
    orderStatus: null,
    conciergeFeeKobo: 0,
    deliveryFeeKobo: 0,
    feeKobo: 0,
    storeId: null,
    storeName: null,
  };
}

export async function getRecipientPersonalShopperSummary(
  ownerUserId: string,
  deps: PersonalShopperDeps = {},
): Promise<PersonalShopperSummaryDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [settings, wishlist, pkg, profile] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findWishlistByUserId(ownerUserId),
    repo.findActivePackageByUserId(ownerUserId),
    repo.findProfileByUserId(ownerUserId),
  ]);

  const packageId = pkg?._id ? pkg._id.toHexString() : null;
  const existingOrder = packageId
    ? await repo.findByPackageId(packageId)
    : null;

  const wishlistItems = wishlist?.items ?? [];
  const analysis = analyzeBasketStores(wishlistItems);

  let conciergeFeeKobo = 0;
  let deliveryFeeKobo = 0;
  let feeKobo = 0;
  let storeOffersDelivery = true;
  let distanceKm: number | null = null;
  let maxDeliveryRadiusKm: number | null = null;

  if (
    !existingOrder &&
    !pkg?.personalShopperCoveredByOrderId &&
    analysis.personalShopperEligible &&
    analysis.singleStoreId
  ) {
    const productIds = wishlistItems.map((i) => i.productId);
    const [store, products] = await Promise.all([
      repo.findPartnerStoreById(analysis.singleStoreId),
      repo.listStoreProductsByIds(productIds),
    ]);
    const priceById = new Map(
      products
        .filter((p) => p._id)
        .map((p) => [p._id!.toHexString(), p.priceKobo]),
    );
    const basketTotalKobo = wishlistItems.reduce((sum, item) => {
      const unitPrice = priceById.get(item.productId) ?? 0;
      return sum + unitPrice * normalizeItemQuantity(item.quantity);
    }, 0);

    storeOffersDelivery = store ? store.offersDelivery !== false : true;
    maxDeliveryRadiusKm =
      store &&
      typeof store.maxDeliveryRadiusKm === "number" &&
      store.maxDeliveryRadiusKm > 0
        ? store.maxDeliveryRadiusKm
        : settings.storeDiscoveryRadiusKm;

    const priced = resolvePersonalShopperPricing({
      settings,
      basketTotalKobo,
      recipientLocation: profile?.location ?? null,
      storeLocation: store
        ? {
            lat: store.location.coordinates[1],
            lng: store.location.coordinates[0],
          }
        : null,
      storeDeliveryTiers: store?.deliveryTiersOverride ?? null,
    });
    if (profile?.location && store) {
      distanceKm = priced.distanceKm;
    }
    conciergeFeeKobo = priced.breakdown.conciergeFeeKobo;
    deliveryFeeKobo = priced.breakdown.deliveryFeeKobo;
    feeKobo = priced.breakdown.totalFeeKobo;
  }

  return evaluatePersonalShopperEligibility({
    wishlistItems,
    existingOrder,
    personalShopperCoveredByOrderId: pkg?.personalShopperCoveredByOrderId ?? null,
    storeOffersDelivery,
    distanceKm,
    maxDeliveryRadiusKm,
    conciergeFeeKobo,
    deliveryFeeKobo,
    feeKobo,
  });
}

/**
 * Called during `settlePaidOrder` when a paid order includes the Personal Shopper
 * upgrade and atomically won `claimPersonalShopper` on the cycle's package.
 * Creates the store concierge order and fires Layer 1 Meta WhatsApp + Email alerts.
 */
export async function createPersonalShopperOrderOnSettlement(
  params: {
    packageId: string;
    cycleStartDate: string;
    ownerUserId: string;
    storeId: string;
    paidOrderReference: string;
    payerType: OrderPayerType;
    feePaidKobo: number;
    /** Snapshotted store share of the concierge fee (e.g. 75% of clamped 20%). */
    storeConciergeFeeKobo?: number;
    /** Snapshotted distance-tiered delivery allowance passed 100% to the store. */
    deliveryAllowanceKobo?: number;
  },
  deps: PersonalShopperDeps = {},
): Promise<{
  created: boolean;
  order: PersonalShopperOrderDocument | null;
  alertChannels: string[];
}> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [settings, profile, store] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findProfileByUserId(params.ownerUserId),
    repo.findPartnerStoreById(params.storeId),
  ]);

  if (!profile || !store) {
    return { created: false, order: null, alertChannels: [] };
  }

  let basketTotalKobo = 0;
  if (params.storeConciergeFeeKobo === undefined) {
    const wishlist = await repo.findWishlistByUserId(params.ownerUserId);
    const items = wishlist?.items ?? [];
    const products = await repo.listStoreProductsByIds(
      items.map((i) => i.productId),
    );
    const priceById = new Map(
      products
        .filter((p) => p._id)
        .map((p) => [p._id!.toHexString(), p.priceKobo]),
    );
    basketTotalKobo = items.reduce((sum, item) => {
      const unitPrice = priceById.get(item.productId) ?? 0;
      return sum + unitPrice * normalizeItemQuantity(item.quantity);
    }, 0);
  }

  const { distanceKm, breakdown } = resolvePersonalShopperPricing({
    settings,
    basketTotalKobo,
    recipientLocation: profile.location ?? null,
    storeLocation: {
      lat: store.location.coordinates[1],
      lng: store.location.coordinates[0],
    },
    storeDeliveryTiers: store.deliveryTiersOverride ?? null,
  });

  const storeConciergeFeeKobo =
    params.storeConciergeFeeKobo ?? breakdown.storeConciergeShareKobo;
  const deliveryAllowanceKobo =
    params.deliveryAllowanceKobo ?? breakdown.deliveryFeeKobo;
  const storeDisplay = formatStoreDisplayName(store.name, store.branchName);

  const deliveryAddress =
    profile.location?.formattedAddress?.trim() ||
    [profile.address?.street, profile.address?.area, profile.city]
      .filter(Boolean)
      .join(", ");

  const doc: PersonalShopperOrderDocument = {
    packageId: params.packageId,
    cycleStartDate: params.cycleStartDate,
    ownerUserId: params.ownerUserId,
    recipientName: profile.name,
    recipientPhone: profile.phone ?? "",
    recipientWhatsappPhone: resolveRecipientWhatsAppPhone(profile),
    deliveryAddress,
    deliveryArea: profile.location?.area ?? profile.zone ?? profile.city ?? "",
    deliveryCity: profile.location?.city ?? profile.city ?? "",
    storeId: params.storeId,
    storeName: storeDisplay,
    distanceKm,
    paidOrderReference: params.paidOrderReference,
    payerType: params.payerType,
    feePaidKobo: params.feePaidKobo,
    conciergeFeeKobo: storeConciergeFeeKobo,
    deliveryAllowanceKobo,
    pendingTopUp: null,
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
    payoutId: null,
    alertSentAt: null,
    alertChannels: [],
    escalatedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const { inserted, duplicate } = await repo.insertOrder(doc);
  if (duplicate || !inserted) {
    const existing = await repo.findByPackageId(params.packageId);
    return { created: false, order: existing, alertChannels: existing?.alertChannels ?? [] };
  }

  // Do NOT alert the partner store yet — the order stays in `awaiting_recipient`
  // until the recipient confirms availability & drop-off location in /my-list/actions.
  return { created: true, order: inserted, alertChannels: [] };
}

async function hydratePartnerDeliveryOrder(
  doc: PersonalShopperOrderDocument,
  repo: PersonalShopperRepository,
  now: Date,
  deps: PersonalShopperDeps,
): Promise<PartnerDeliveryOrderDto> {
  const unlocked = doc.status !== "open" && doc.status !== "awaiting_recipient";
  const waitingOrigin = doc.dispatchedAt ?? doc.createdAt;
  const waitingMinutes = Math.max(
    0,
    Math.round((now.getTime() - waitingOrigin.getTime()) / 60_000),
  );

  let passCode: string | null = null;
  let availableCreditsKobo: number | null = null;
  let basketItems: DeliveryBasketItemDto[] = [];

  if (unlocked) {
    const [wishlist, giftItems, creditSummary, pass] = await Promise.all([
      repo.findWishlistByUserId(doc.ownerUserId),
      repo.listGiftItemsForPackage(doc.packageId),
      getCycleCreditSummary(doc.ownerUserId, doc.packageId, deps.creditsDeps),
      getOrCreateCarePass(doc.ownerUserId, deps.carePassDeps),
    ]);

    passCode = pass.code;
    availableCreditsKobo = creditSummary.availableKobo;

    const paidIds = new Set(
      giftItems.filter((g) => g.status === "gifted").map((g) => g.productId),
    );
    const wishlistItems = wishlist?.items ?? [];
    const productIds = wishlistItems.map((item) => item.productId);
    const qtyByProductId = new Map(
      wishlistItems.map((item) => [
        item.productId,
        normalizeItemQuantity(item.quantity),
      ]),
    );
    const products = await repo.listStoreProductsByIds(productIds);
    const prodById = new Map(
      products
        .filter((p) => p._id)
        .map((p) => [p._id!.toHexString(), p]),
    );

    basketItems = productIds.flatMap((pid) => {
      const p = prodById.get(pid);
      if (!p) return [];
      const qty = qtyByProductId.get(pid) ?? 1;
      return [
        {
          productId: pid,
          name: p.name,
          brandName: p.brandName ?? null,
          quantity: qty,
          priceKobo: p.priceKobo * qty,
          photoUrl: p.photoUrl,
          paid: paidIds.has(pid),
        },
      ];
    });
  }

  const whatsappTargetPhone =
    doc.recipientWhatsappPhone !== undefined
      ? doc.recipientWhatsappPhone
      : doc.recipientPhone;
  const recipientWhatsappUrl =
    unlocked && whatsappTargetPhone
      ? buildWhatsAppChatLink(
          whatsappTargetPhone,
          `Hi ${doc.recipientName.split(/\s+/)[0] || "there"}, this is ${doc.storeName} regarding your Gumdrup Personal Shopper delivery. Could we confirm your drop-off address and any item preferences?`,
        )
      : null;

  const approvedRiderAdjustmentKobo = getApprovedRiderAdjustmentKobo(doc);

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
    deliveryAllowanceKobo: doc.deliveryAllowanceKobo,
    approvedRiderAdjustmentKobo,
    riderAdjustment: serializeRiderAdjustment(doc.riderAdjustment),
    storePayoutTotalKobo:
      doc.conciergeFeeKobo +
      doc.deliveryAllowanceKobo +
      approvedRiderAdjustmentKobo,
    payoutId: doc.payoutId ?? null,
    claimedByEmail: doc.claimedByEmail,
    claimedAt: doc.claimedAt ? doc.claimedAt.toISOString() : null,
    shoppingStartedAt: doc.shoppingStartedAt
      ? doc.shoppingStartedAt.toISOString()
      : null,
    outForDeliveryAt: doc.outForDeliveryAt
      ? doc.outForDeliveryAt.toISOString()
      : null,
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
  };
}

export async function listPartnerDeliveriesForStore(
  storeId: string,
  deps: PersonalShopperDeps = {},
): Promise<PartnerDeliveryOrderDto[]> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const docs = await repo.listByStoreId(storeId);
  return Promise.all(
    docs.map((doc) => hydratePartnerDeliveryOrder(doc, repo, now, deps)),
  );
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
    waitingMinutes: Math.max(
      0,
      Math.round((now.getTime() - doc.createdAt.getTime()) / 60_000),
    ),
    storePayoutTotalKobo: doc.conciergeFeeKobo + doc.deliveryAllowanceKobo,
  }));

  const latest =
    unclaimed.length > 0
      ? unclaimed[unclaimed.length - 1]!.createdAt.toISOString()
      : null;

  return {
    storeId,
    unclaimedCount: items.length,
    unclaimedOrders: items,
    latestUnclaimedAt: latest,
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
    throw new PersonalShopperError(
      409,
      "ALREADY_CLAIMED",
      "This delivery order was already claimed by another team member.",
    );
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

  let expectedStatuses: PersonalShopperOrderStatus[];
  const patch: Partial<PersonalShopperOrderDocument> = {};

  if (parsed.nextStatus === "shopping") {
    expectedStatuses = ["claimed"];
    patch.shoppingStartedAt = now;
  } else if (parsed.nextStatus === "out_for_delivery") {
    expectedStatuses = ["claimed", "shopping"];
    patch.outForDeliveryAt = now;
    if (parsed.tillReceiptPhotoUrl) {
      patch.tillReceiptPhotoUrl = parsed.tillReceiptPhotoUrl;
    }
  } else {
    expectedStatuses = ["out_for_delivery"];
    patch.deliveredAt = now;
  }

  const updated = await repo.updateStatus({
    id: parsed.orderId,
    storeId,
    expectedStatuses,
    nextStatus: parsed.nextStatus,
    patch,
    now,
  });

  if (!updated) {
    throw new PersonalShopperError(
      409,
      "INVALID_STATUS_TRANSITION",
      "This delivery cannot move to that status right now.",
    );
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
    throw new PersonalShopperError(
      404,
      "ORDER_NOT_FOUND",
      "Could not link that till verification to this delivery order.",
    );
  }

  return hydratePartnerDeliveryOrder(updated, repo, now, deps);
}

const requestRiderAdjustmentSchema = z.object({
  orderId: z.string().trim().min(1),
  actualFareKobo: z
    .number()
    .int("Actual rider fare must be whole kobo.")
    .positive("Enter the actual rider fare paid."),
  receiptPhotoUrl: z
    .string()
    .trim()
    .url("Upload the Bolt/inDrive or rider receipt screenshot first.")
    .max(500),
  note: z.string().trim().max(240).optional().nullable(),
});

/**
 * Store staff submits a receipt-backed rider fare top-up request when an actual
 * Bolt/inDrive/dispatch ride exceeded the order's delivery allowance.
 * Capped automatically by `settings.riderFareAdjustmentCapKobo`.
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
  const [settings, order] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findById(parsed.orderId),
  ]);

  if (!order || order.storeId !== storeId) {
    throw new PersonalShopperError(
      404,
      "ORDER_NOT_FOUND",
      "Delivery order was not found for this store.",
    );
  }
  if (order.payoutId) {
    throw new PersonalShopperError(
      409,
      "ALREADY_SETTLED",
      "This delivery has already been settled in a payout batch.",
    );
  }
  if (order.status !== "out_for_delivery" && order.status !== "delivered") {
    throw new PersonalShopperError(
      409,
      "ORDER_NOT_DISPATCHED",
      "Mark the order out for delivery or delivered before requesting a rider adjustment.",
    );
  }
  if (order.riderAdjustment?.status === "approved") {
    throw new PersonalShopperError(
      409,
      "ALREADY_APPROVED",
      "A rider fare adjustment has already been approved for this delivery.",
    );
  }
  if (settings.riderFareAdjustmentCapKobo <= 0) {
    throw new PersonalShopperError(
      400,
      "ADJUSTMENTS_DISABLED",
      "Rider fare adjustments are currently disabled.",
    );
  }

  const shortfallKobo = parsed.actualFareKobo - order.deliveryAllowanceKobo;
  if (shortfallKobo <= 0) {
    throw new PersonalShopperError(
      400,
      "FARE_WITHIN_ALLOWANCE",
      "Actual rider fare is within the delivery allowance already paid — no top-up needed.",
    );
  }

  const requestedTopUpKobo = Math.min(
    shortfallKobo,
    settings.riderFareAdjustmentCapKobo,
  );

  if (!repo.saveRiderAdjustment) {
    throw new PersonalShopperError(
      500,
      "NOT_SUPPORTED",
      "Rider fare adjustment storage is unavailable.",
    );
  }

  const updated = await repo.saveRiderAdjustment({
    id: parsed.orderId,
    storeId,
    adjustment: {
      actualFareKobo: parsed.actualFareKobo,
      requestedTopUpKobo,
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
    throw new PersonalShopperError(
      409,
      "ADJUSTMENT_CONFLICT",
      "Could not save rider fare adjustment for this order.",
    );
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
 * Root Admin approves (adding capped top-up to store payout) or rejects a
 * store's pending rider fare adjustment request.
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
}> {
  const parsed = reviewRiderAdjustmentSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  const [settings, order] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findById(parsed.orderId),
  ]);

  if (!order || !order.riderAdjustment) {
    throw new PersonalShopperError(
      404,
      "ADJUSTMENT_NOT_FOUND",
      "No rider fare adjustment request found for this delivery.",
    );
  }
  if (order.riderAdjustment.status !== "pending") {
    throw new PersonalShopperError(
      409,
      "ALREADY_REVIEWED",
      "This rider fare adjustment has already been reviewed.",
    );
  }
  if (order.payoutId) {
    throw new PersonalShopperError(
      409,
      "ALREADY_SETTLED",
      "This delivery has already been settled in a payout batch.",
    );
  }
  if (!repo.reviewRiderAdjustment) {
    throw new PersonalShopperError(
      500,
      "NOT_SUPPORTED",
      "Rider fare review storage is unavailable.",
    );
  }

  const maxAllowed = Math.min(
    order.riderAdjustment.requestedTopUpKobo,
    settings.riderFareAdjustmentCapKobo > 0
      ? settings.riderFareAdjustmentCapKobo
      : order.riderAdjustment.requestedTopUpKobo,
  );
  const approvedTopUpKobo =
    parsed.decision === "approved"
      ? Math.min(parsed.approvedTopUpKobo ?? maxAllowed, maxAllowed)
      : null;

  const updated = await repo.reviewRiderAdjustment({
    id: parsed.orderId,
    decision: parsed.decision,
    approvedTopUpKobo,
    rejectionReason:
      parsed.decision === "rejected"
        ? parsed.rejectionReason?.trim() || "Declined by finance review."
        : null,
    reviewerEmail: reviewerEmail.trim().toLowerCase(),
    now,
  });

  if (!updated) {
    throw new PersonalShopperError(
      409,
      "ALREADY_REVIEWED",
      "This rider fare adjustment was already reviewed.",
    );
  }

  return {
    orderId: parsed.orderId,
    storeName: updated.storeName,
    status: parsed.decision,
    approvedTopUpKobo,
  };
}

export async function listPendingRiderAdjustmentsForAdmin(
  deps: PersonalShopperDeps = {},
): Promise<AdminPendingRiderAdjustmentDto[]> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  if (!repo.listPendingRiderAdjustments) return [];
  const docs = await repo.listPendingRiderAdjustments();
  return docs.flatMap((doc) => {
    const adjustment = serializeRiderAdjustment(doc.riderAdjustment);
    if (!adjustment || !doc._id) return [];
    return [
      {
        orderId: doc._id.toHexString(),
        storeId: doc.storeId,
        storeName: doc.storeName,
        deliveryArea: doc.deliveryArea,
        deliveryCity: doc.deliveryCity,
        distanceKm: doc.distanceKm,
        deliveryAllowanceKobo: doc.deliveryAllowanceKobo,
        conciergeFeeKobo: doc.conciergeFeeKobo,
        orderStatus: doc.status,
        adjustment,
      },
    ];
  });
}

export interface RecipientActionsOrderDto {
  id: string;
  packageId: string;
  status: PersonalShopperOrderStatus;
  storeId: string;
  storeName: string;
  deliveryAddress: string;
  deliveryArea: string;
  deliveryCity: string;
  distanceKm: number;
  deliveryAllowanceKobo: number;
  conciergeFeeKobo: number;
  feePaidKobo: number;
  customLocationUsed: boolean;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  pendingTopUp: {
    reference: string;
    deltaKobo: number;
    deliveryAddress: string;
    deliveryArea: string;
    newDeliveryAllowanceKobo: number;
  } | null;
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
  availableCreditsKobo: number;
  personalShopperOrder: RecipientActionsOrderDto | null;
  canInitiateDelivery: boolean;
  canCloseEarlyAndDeliver: boolean;
  canWalkInRedeem: boolean;
  pendingActionCount: number;
}

export interface DropoffQuoteDto {
  inRange: boolean;
  maxDeliveryRadiusKm: number;
  distanceKm: number;
  roadDistanceKm: number;
  currentAllowanceKobo: number;
  newAllowanceKobo: number;
  deltaKobo: number;
}

export async function getRecipientActionsOverview(
  ownerUserId: string,
  deps: PersonalShopperDeps = {},
): Promise<RecipientActionsOverviewDto> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [profile, wishlist, pkg] = await Promise.all([
    repo.findProfileByUserId(ownerUserId),
    repo.findWishlistByUserId(ownerUserId),
    repo.findActivePackageByUserId(ownerUserId),
  ]);

  const whatsappConfirmed = profile ? isWhatsAppConfirmed(profile) : false;
  const whatsappVerified = Boolean(profile?.whatsappVerified);
  const noWhatsappConfirmed = Boolean(profile?.noWhatsappConfirmed);

  const packageId = pkg?._id ? pkg._id.toHexString() : null;
  const [giftItems, creditSummary, psOrder] = packageId
    ? await Promise.all([
        repo.listGiftItemsForPackage(packageId),
        getCycleCreditSummary(ownerUserId, packageId, deps.creditsDeps).catch(
          () => null,
        ),
        repo.findByPackageId(packageId),
      ])
    : [[], null, null];

  const listedItemCount = wishlist?.items.length ?? 0;
  const giftedItemCount = giftItems.filter((g) => g.status === "gifted").length;
  const availableCreditsKobo = creditSummary?.availableKobo ?? 0;

  const cycleReady = Boolean(
    pkg &&
      (pkg.fulfilmentStatus === "open" ||
        pkg.status === "locked" ||
        (listedItemCount > 0 && giftedItemCount >= listedItemCount)),
  );

  const orderDto: RecipientActionsOrderDto | null =
    psOrder && psOrder._id
      ? {
          id: psOrder._id.toHexString(),
          packageId: psOrder.packageId,
          status: psOrder.status,
          storeId: psOrder.storeId,
          storeName: psOrder.storeName,
          deliveryAddress: psOrder.deliveryAddress,
          deliveryArea: psOrder.deliveryArea,
          deliveryCity: psOrder.deliveryCity,
          distanceKm: psOrder.distanceKm,
          deliveryAllowanceKobo: psOrder.deliveryAllowanceKobo,
          conciergeFeeKobo: psOrder.conciergeFeeKobo,
          feePaidKobo: psOrder.feePaidKobo,
          customLocationUsed: Boolean(psOrder.customLocationUsed),
          dispatchedAt: psOrder.dispatchedAt
            ? psOrder.dispatchedAt.toISOString()
            : null,
          deliveredAt: psOrder.deliveredAt
            ? psOrder.deliveredAt.toISOString()
            : null,
          pendingTopUp: psOrder.pendingTopUp
            ? {
                reference: psOrder.pendingTopUp.reference,
                deltaKobo: psOrder.pendingTopUp.deltaKobo,
                deliveryAddress: psOrder.pendingTopUp.deliveryAddress,
                deliveryArea: psOrder.pendingTopUp.deliveryArea,
                newDeliveryAllowanceKobo:
                  psOrder.pendingTopUp.newDeliveryAllowanceKobo,
              }
            : null,
        }
      : null;

  const isAwaitingRecipient = orderDto?.status === "awaiting_recipient";
  const canInitiateDelivery = Boolean(isAwaitingRecipient && cycleReady);
  const canCloseEarlyAndDeliver = Boolean(
    isAwaitingRecipient && !cycleReady && availableCreditsKobo > 0,
  );
  const canWalkInRedeem = Boolean(
    availableCreditsKobo > 0 && (!orderDto || isAwaitingRecipient),
  );

  let pendingActionCount = 0;
  if (profile && !whatsappConfirmed) pendingActionCount += 1;
  if (canInitiateDelivery) {
    pendingActionCount += 1;
  } else if (cycleReady && availableCreditsKobo > 0 && !orderDto) {
    pendingActionCount += 1;
  }

  return {
    whatsappConfirmed,
    whatsappVerified,
    noWhatsappConfirmed,
    hasActiveCycle: Boolean(pkg),
    cycleReady,
    giftingCutoffDate: pkg?.giftingCutoffDate ?? null,
    listedItemCount,
    giftedItemCount,
    availableCreditsKobo,
    personalShopperOrder: orderDto,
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

const quoteDropoffSchema = z.object({
  orderId: z.string().trim().min(1),
  location: dropoffLocationSchema,
});

/**
 * Computes a live delivery quote for a one-off drop-off location (e.g. work)
 * without altering the recipient's saved home address.
 */
export async function quotePersonalShopperDropoff(
  ownerUserId: string,
  rawInput: unknown,
  deps: PersonalShopperDeps = {},
): Promise<DropoffQuoteDto> {
  const parsed = quoteDropoffSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const [settings, order] = await Promise.all([
    getSettings(deps.settingsDeps),
    repo.findById(parsed.orderId),
  ]);

  if (!order || order.ownerUserId !== ownerUserId) {
    throw new PersonalShopperError(
      404,
      "ORDER_NOT_FOUND",
      "Delivery order was not found.",
    );
  }
  if (order.status !== "awaiting_recipient") {
    throw new PersonalShopperError(
      409,
      "ALREADY_DISPATCHED",
      "This delivery has already been sent to the store.",
    );
  }

  const store = await repo.findPartnerStoreById(order.storeId);
  if (!store) {
    throw new PersonalShopperError(
      404,
      "STORE_NOT_FOUND",
      "Partner store was not found.",
    );
  }

  const distanceKm =
    Math.round(
      haversineDistanceKm(
        parsed.location.lat,
        parsed.location.lng,
        store.location.coordinates[1],
        store.location.coordinates[0],
      ) * 10,
    ) / 10;

  const roadDistanceKm = computeEstimatedRoadDistanceKm(distanceKm);
  const maxDeliveryRadiusKm =
    typeof store.maxDeliveryRadiusKm === "number" &&
    store.maxDeliveryRadiusKm > 0
      ? store.maxDeliveryRadiusKm
      : settings.storeDiscoveryRadiusKm;

  if (distanceKm > maxDeliveryRadiusKm) {
    return {
      inRange: false,
      maxDeliveryRadiusKm,
      distanceKm,
      roadDistanceKm,
      currentAllowanceKobo: order.deliveryAllowanceKobo,
      newAllowanceKobo: 0,
      deltaKobo: 0,
    };
  }

  const tiers =
    store.deliveryTiersOverride && store.deliveryTiersOverride.length > 0
      ? store.deliveryTiersOverride
      : settings.deliveryAllowanceTiers;
  const newAllowanceKobo = computeDeliveryAllowanceKobo(roadDistanceKm, tiers);
  const deltaKobo = Math.max(0, newAllowanceKobo - order.deliveryAllowanceKobo);

  return {
    inRange: true,
    maxDeliveryRadiusKm,
    distanceKm,
    roadDistanceKm,
    currentAllowanceKobo: order.deliveryAllowanceKobo,
    newAllowanceKobo,
    deltaKobo,
  };
}

const initiateDispatchSchema = z.object({
  orderId: z.string().trim().min(1),
  closeCycleEarly: z.boolean().optional().default(false),
  customLocation: dropoffLocationSchema.nullable().optional(),
});

/**
 * Transitions a Personal Shopper order from `awaiting_recipient` -> `open`
 * when no extra top-up is required, optionally closing the cycle early and
 * applying a one-off drop-off location, then fires Layer 1 store alerts.
 */
export async function initiatePersonalShopperDispatch(
  ownerUserId: string,
  rawInput: unknown,
  deps: PersonalShopperDeps = {},
): Promise<{
  dispatched: boolean;
  order: PersonalShopperOrderDocument;
  alertChannels: string[];
}> {
  const parsed = initiateDispatchSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();

  const [order, overview] = await Promise.all([
    repo.findById(parsed.orderId),
    getRecipientActionsOverview(ownerUserId, deps),
  ]);

  if (!order || order.ownerUserId !== ownerUserId) {
    throw new PersonalShopperError(
      404,
      "ORDER_NOT_FOUND",
      "Delivery order was not found.",
    );
  }
  if (order.status !== "awaiting_recipient") {
    throw new PersonalShopperError(
      409,
      "ALREADY_DISPATCHED",
      "This delivery has already been sent to the store.",
    );
  }

  if (!overview.cycleReady && !parsed.closeCycleEarly) {
    throw new PersonalShopperError(
      409,
      "CYCLE_NOT_READY",
      "Your cycle is still open for gifting. Choose 'Close cycle early' if you want delivery now.",
    );
  }
  if (overview.availableCreditsKobo <= 0) {
    throw new PersonalShopperError(
      409,
      "NO_CREDITS",
      "Wait until at least one item in your basket is funded before initiating delivery.",
    );
  }

  const patch: Partial<PersonalShopperOrderDocument> = {};
  if (parsed.customLocation) {
    const quote = await quotePersonalShopperDropoff(
      ownerUserId,
      { orderId: parsed.orderId, location: parsed.customLocation },
      deps,
    );
    if (!quote.inRange) {
      throw new PersonalShopperError(
        400,
        "OUT_OF_RANGE",
        `That drop-off spot is outside this store's ${quote.maxDeliveryRadiusKm} km delivery radius. Pick another nearby spot or use your original address.`,
      );
    }
    if (quote.deltaKobo > 0) {
      throw new PersonalShopperError(
        402,
        "TOPUP_REQUIRED",
        "This drop-off address costs more than your pre-paid delivery allowance. Pay the top-up or use your original address.",
      );
    }
    patch.deliveryAddress = parsed.customLocation.formattedAddress;
    patch.deliveryArea = parsed.customLocation.area;
    patch.deliveryCity = parsed.customLocation.city;
    patch.distanceKm = quote.distanceKm;
    patch.customLocationUsed = true;
  }

  if (!repo.dispatchToStoreAtomically) {
    throw new PersonalShopperError(
      500,
      "NOT_SUPPORTED",
      "Dispatch storage is unavailable.",
    );
  }

  if (parsed.closeCycleEarly && repo.markPackageClosedIfCollecting) {
    await repo.markPackageClosedIfCollecting(order.packageId, now);
  }

  const updated = await repo.dispatchToStoreAtomically({
    id: parsed.orderId,
    ownerUserId,
    patch,
    now,
  });
  if (!updated) {
    throw new PersonalShopperError(
      409,
      "ALREADY_DISPATCHED",
      "This delivery has already been sent to the store.",
    );
  }

  const store = await repo.findPartnerStoreById(updated.storeId);
  let alertChannels: string[] = [];
  if (store) {
    try {
      const alertRes = await dispatchNewDeliveryAlerts(updated, store, {
        ...deps.alertDeps,
        now: deps.now,
      });
      alertChannels = alertRes.channels;
    } catch {
      // Never fail dispatch on transient alert errors.
    }
  }

  return { dispatched: true, order: updated, alertChannels };
}

/**
 * Called during payment webhook settlement when a one-off delivery address
 * delta top-up finishes paying. Applies the new address & allowance, closes
 * the cycle package if still collecting, moves the order to `open`, and
 * fires Layer 1 store alerts.
 */
export async function completeDeliveryTopUpAndDispatch(
  orderId: string,
  reference: string,
  deps: PersonalShopperDeps = {},
): Promise<{
  dispatched: boolean;
  order: PersonalShopperOrderDocument | null;
  alertChannels: string[];
}> {
  const repo = deps.repo ?? createMongoPersonalShopperRepository();
  const now = (deps.now ?? (() => new Date()))();
  if (!repo.completeTopUpAndDispatch) {
    return { dispatched: false, order: null, alertChannels: [] };
  }

  const updated = await repo.completeTopUpAndDispatch({
    id: orderId,
    reference,
    now,
  });
  if (!updated) {
    return { dispatched: false, order: null, alertChannels: [] };
  }

  if (repo.markPackageClosedIfCollecting) {
    await repo.markPackageClosedIfCollecting(updated.packageId, now);
  }

  const store = await repo.findPartnerStoreById(updated.storeId);
  let alertChannels: string[] = [];
  if (store) {
    try {
      const alertRes = await dispatchNewDeliveryAlerts(updated, store, {
        ...deps.alertDeps,
        now: deps.now,
      });
      alertChannels = alertRes.channels;
    } catch {
      // Never fail webhook settlement on transient alert errors.
    }
  }

  return { dispatched: true, order: updated, alertChannels };
}
