import { ObjectId, type Filter } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type GiftItemDocument,
  type OrderDocument,
  type OrderLine,
  type PackageDocument,
  type RecipientProfileDocument,
  type RefundDueDocument,
  type RefundDueStatus,
  type ReminderConsentDocument,
  type WishlistDocument,
} from "@/lib/db/collections";

export function packageIdOf(pkg: PackageDocument): string {
  if (!pkg._id) throw new Error("Package is missing an id.");
  return pkg._id.toHexString();
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

export interface OrderSettlementFinancials {
  paidAmountKobo: number;
  processorChargeKobo: number;
  netSettledKobo: number;
  providerPaymentId: string | null;
}

export interface UpsertPackageInput {
  userId: string;
  cycleStartDate: string;
  shipDate: string;
  giftingCutoffDate: string;
  city: string;
  citySlug: string;
  zone: string;
  now: Date;
}

/**
 * Persistence for gifting. Every lock operation here is ONE conditional update so that
 * two givers racing for the same item can never both win.
 */
export interface GiftStore {
  findProfileByUsername(usernameNormalized: string): Promise<RecipientProfileDocument | null>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findRedirect(oldUsernameNormalized: string): Promise<string | null>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  /** Optional lookup for a partner store's private coordinates & delivery config. */
  findPartnerStoreLocation?(storeId: string): Promise<{
    lat: number;
    lng: number;
    offersDelivery?: boolean;
    maxDeliveryRadiusKm?: number | null;
    deliveryTiersOverride?: Array<{ maxKm: number; allowanceKobo: number }> | null;
  } | null>;

  upsertPackage(input: UpsertPackageInput): Promise<PackageDocument>;
  findPackageById(id: string): Promise<PackageDocument | null>;
  /** Sets deliveryCoveredByOrderId only if no OTHER order has covered it. Idempotent per order. */
  claimDelivery(packageId: string, orderId: string, now: Date): Promise<boolean>;
  /** Sets packagingCoveredByOrderId and selected packaging snapshot only if no OTHER order has covered it. Idempotent per order. */
  claimPackaging?(params: {
    packageId: string;
    orderId: string;
    packagingOptionId: string;
    packagingOptionName: string;
    packagingPriceKobo: number;
    packagingImageUrl: string;
    now: Date;
  }): Promise<boolean>;
  /** Atomically claims Personal Shopper & Delivery on a package (at most once per cycle). Idempotent per order. */
  claimPersonalShopper?(
    packageId: string,
    orderId: string,
    now: Date,
  ): Promise<boolean>;

  ensureItems(packageId: string, productIds: string[], now: Date): Promise<void>;
  listItems(packageId: string): Promise<GiftItemDocument[]>;
  /** Succeeds only if the item is free, its hold has expired, or this token already holds it. */
  claimHold(params: {
    packageId: string;
    productId: string;
    token: string;
    now: Date;
    expiresAt: Date;
  }): Promise<boolean>;
  releaseHold(packageId: string, productId: string, token: string): Promise<void>;
  releaseAllHolds(packageId: string, token: string): Promise<void>;
  extendHolds(params: {
    packageId: string;
    token: string;
    now: Date;
    expiresAt: Date;
  }): Promise<void>;
  /**
   * Marks the item gifted unless someone ELSE currently holds it or already gifted it.
   * Idempotent for the same order.
   */
  markGifted(params: {
    packageId: string;
    productId: string;
    token: string | null;
    orderId: string;
    now: Date;
  }): Promise<boolean>;

  insertOrder(order: OrderDocument): Promise<OrderDocument>;
  findOrderByReference(reference: string): Promise<OrderDocument | null>;
  setOrderSession(reference: string, providerSessionId: string): Promise<void>;
  /** Atomic pending -> paid. Returns null if the order was not pending. */
  markOrderPaid(
    reference: string,
    now: Date,
    settlement?: OrderSettlementFinancials,
  ): Promise<OrderDocument | null>;
  /** Atomic pending -> failed. Returns null if the order was not pending. */
  markOrderFailed(reference: string): Promise<OrderDocument | null>;
  markOrderNeedsReview(reference: string): Promise<void>;
  updateOrderLines(
    reference: string,
    patch: { lines: OrderLine[]; packageId: string },
  ): Promise<void>;

  /** Returns false if this event id was already recorded. */
  recordPaymentEvent(event: {
    eventId: string;
    reference: string;
    type: string;
    receivedAt: Date;
  }): Promise<boolean>;

  /** Idempotent: a duplicate (order, kind, product) is ignored. */
  insertRefundDue(due: RefundDueDocument): Promise<void>;
  listRefundDues(status?: RefundDueStatus): Promise<RefundDueDocument[]>;
  listRefundDuesForOrder(orderId: string): Promise<RefundDueDocument[]>;
  findRefundDue(id: string): Promise<RefundDueDocument | null>;
  /** Atomic due -> next. Returns false if it was no longer due. */
  resolveRefundDue(
    id: string,
    status: Exclude<RefundDueStatus, "due">,
    now: Date,
    note: string | null,
  ): Promise<boolean>;

  insertReminderConsent(consent: ReminderConsentDocument): Promise<void>;
}

export function createMongoGiftStore(): GiftStore {
  return {
    async findProfileByUsername(usernameNormalized) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ usernameNormalized });
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async findRedirect(oldUsernameNormalized) {
      const db = await getDb();
      const { usernameRedirects } = getCollections(db);
      const doc = await usernameRedirects.findOne({ oldUsernameNormalized });
      return doc?.targetUsernameNormalized ?? null;
    },

    async findWishlist(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async findPartnerStoreLocation(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      const doc = await partnerStores.findOne(
        { _id: new ObjectId(storeId) },
        {
          projection: {
            location: 1,
            offersDelivery: 1,
            maxDeliveryRadiusKm: 1,
            deliveryTiersOverride: 1,
          },
        },
      );
      if (!doc?.location?.coordinates) return null;
      return {
        lat: doc.location.coordinates[1],
        lng: doc.location.coordinates[0],
        offersDelivery: doc.offersDelivery !== false,
        maxDeliveryRadiusKm: doc.maxDeliveryRadiusKm ?? null,
        deliveryTiersOverride: doc.deliveryTiersOverride ?? null,
      };
    },

    async upsertPackage(input) {
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        { userId: input.userId, cycleStartDate: input.cycleStartDate },
        {
          $set: {
            shipDate: input.shipDate,
            giftingCutoffDate: input.giftingCutoffDate,
            city: input.city,
            citySlug: input.citySlug,
            zone: input.zone,
            updatedAt: input.now,
          },
          $setOnInsert: {
            userId: input.userId,
            cycleStartDate: input.cycleStartDate,
            status: "open",
            fulfilmentStatus: "collecting",
            totalValueKobo: 0,
            deliveryCoveredByOrderId: null,
            packagingCoveredByOrderId: null,
            packagingOptionId: null,
            packagingOptionName: null,
            packagingPriceKobo: null,
            packagingImageUrl: null,
            personalShopperCoveredByOrderId: null,
            createdAt: input.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!result) throw new Error("Failed to persist package.");
      return result;
    },

    async findPackageById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne({ _id: new ObjectId(id) });
    },

    async claimDelivery(packageId, orderId, now) {
      if (!ObjectId.isValid(packageId)) return false;
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          $or: [
            { deliveryCoveredByOrderId: null },
            { deliveryCoveredByOrderId: { $exists: false } },
            { deliveryCoveredByOrderId: orderId },
          ],
        },
        { $set: { deliveryCoveredByOrderId: orderId, updatedAt: now } },
      );
      return result !== null;
    },

    async claimPackaging({
      packageId,
      orderId,
      packagingOptionId,
      packagingOptionName,
      packagingPriceKobo,
      packagingImageUrl,
      now,
    }) {
      if (!ObjectId.isValid(packageId)) return false;
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          $or: [
            { packagingCoveredByOrderId: null },
            { packagingCoveredByOrderId: { $exists: false } },
            { packagingCoveredByOrderId: orderId },
          ],
        },
        {
          $set: {
            packagingCoveredByOrderId: orderId,
            packagingOptionId,
            packagingOptionName,
            packagingPriceKobo,
            packagingImageUrl,
            updatedAt: now,
          },
        },
      );
      return result !== null;
    },

    async claimPersonalShopper(packageId, orderId, now) {
      if (!ObjectId.isValid(packageId)) return false;
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          $or: [
            { personalShopperCoveredByOrderId: null },
            { personalShopperCoveredByOrderId: { $exists: false } },
            { personalShopperCoveredByOrderId: orderId },
          ],
        },
        { $set: { personalShopperCoveredByOrderId: orderId, updatedAt: now } },
      );
      return result !== null;
    },

    async ensureItems(packageId, productIds, now) {
      if (productIds.length === 0) return;
      const db = await getDb();
      const { giftItems } = getCollections(db);
      try {
        await giftItems.bulkWrite(
          productIds.map((productId) => ({
            updateOne: {
              filter: { packageId, productId },
              update: {
                $setOnInsert: {
                  packageId,
                  productId,
                  status: "free" as const,
                  holdToken: null,
                  holdExpiresAt: null,
                  orderId: null,
                  giftedAt: null,
                  updatedAt: now,
                },
              },
              upsert: true,
            },
          })),
          { ordered: false },
        );
      } catch (error) {
        // A concurrent request created the same slot first. That is fine.
        if (!isDuplicateKeyError(error)) throw error;
      }
    },

    async listItems(packageId) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      return giftItems.find({ packageId }).toArray();
    },

    async claimHold({ packageId, productId, token, now, expiresAt }) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      const filter: Filter<GiftItemDocument> = {
        packageId,
        productId,
        $or: [
          { status: "free" },
          { status: "held", holdExpiresAt: { $lte: now } },
          { status: "held", holdToken: token },
        ],
      };
      const result = await giftItems.findOneAndUpdate(filter, {
        $set: {
          status: "held",
          holdToken: token,
          holdExpiresAt: expiresAt,
          updatedAt: now,
        },
      });
      return result !== null;
    },

    async releaseHold(packageId, productId, token) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      await giftItems.updateOne(
        { packageId, productId, status: "held", holdToken: token },
        {
          $set: {
            status: "free",
            holdToken: null,
            holdExpiresAt: null,
            updatedAt: new Date(),
          },
        },
      );
    },

    async releaseAllHolds(packageId, token) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      await giftItems.updateMany(
        { packageId, status: "held", holdToken: token },
        {
          $set: {
            status: "free",
            holdToken: null,
            holdExpiresAt: null,
            updatedAt: new Date(),
          },
        },
      );
    },

    async extendHolds({ packageId, token, now, expiresAt }) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      await giftItems.updateMany(
        {
          packageId,
          status: "held",
          holdToken: token,
          holdExpiresAt: { $gt: now },
        },
        { $set: { holdExpiresAt: expiresAt, updatedAt: now } },
      );
    },

    async markGifted({ packageId, productId, token, orderId, now }) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      const anyOf: Filter<GiftItemDocument>[] = [
        { status: "gifted", orderId },
        { status: "free" },
        { status: "held", holdExpiresAt: { $lte: now } },
      ];
      if (token) anyOf.push({ status: "held", holdToken: token });

      const result = await giftItems.findOneAndUpdate(
        { packageId, productId, $or: anyOf },
        {
          $set: {
            status: "gifted",
            orderId,
            giftedAt: now,
            holdToken: null,
            holdExpiresAt: null,
            updatedAt: now,
          },
        },
      );
      return result !== null;
    },

    async insertOrder(order) {
      const db = await getDb();
      const { orders } = getCollections(db);
      const { insertedId } = await orders.insertOne(order);
      return { ...order, _id: insertedId };
    },

    async findOrderByReference(reference) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders.findOne({ reference });
    },

    async setOrderSession(reference, providerSessionId) {
      const db = await getDb();
      const { orders } = getCollections(db);
      await orders.updateOne({ reference }, { $set: { providerSessionId } });
    },

    async markOrderPaid(reference, now, settlement) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders.findOneAndUpdate(
        { reference, status: "pending" },
        {
          $set: {
            status: "paid",
            paidAt: now,
            ...(settlement
              ? {
                  paidAmountKobo: settlement.paidAmountKobo,
                  processorChargeKobo: settlement.processorChargeKobo,
                  netSettledKobo: settlement.netSettledKobo,
                  providerPaymentId: settlement.providerPaymentId,
                }
              : {}),
          },
        },
        { returnDocument: "after" },
      );
    },

    async markOrderFailed(reference) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders.findOneAndUpdate(
        { reference, status: "pending" },
        { $set: { status: "failed" } },
        { returnDocument: "after" },
      );
    },

    async markOrderNeedsReview(reference) {
      const db = await getDb();
      const { orders } = getCollections(db);
      await orders.updateOne(
        { reference, status: "pending" },
        { $set: { status: "needs_review" } },
      );
    },

    async updateOrderLines(reference, patch) {
      const db = await getDb();
      const { orders } = getCollections(db);
      await orders.updateOne(
        { reference },
        { $set: { lines: patch.lines, packageId: patch.packageId } },
      );
    },

    async recordPaymentEvent(event) {
      const db = await getDb();
      const { paymentEvents } = getCollections(db);
      try {
        await paymentEvents.insertOne(event);
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },

    async insertRefundDue(due) {
      const db = await getDb();
      const { refundDues } = getCollections(db);
      try {
        await refundDues.insertOne(due);
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
      }
    },

    async listRefundDues(status) {
      const db = await getDb();
      const { refundDues } = getCollections(db);
      return refundDues
        .find(status ? { status } : {})
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray();
    },

    async listRefundDuesForOrder(orderId) {
      const db = await getDb();
      const { refundDues } = getCollections(db);
      return refundDues.find({ orderId }).toArray();
    },

    async findRefundDue(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { refundDues } = getCollections(db);
      return refundDues.findOne({ _id: new ObjectId(id) });
    },

    async resolveRefundDue(id, status, now, note) {
      if (!ObjectId.isValid(id)) return false;
      const db = await getDb();
      const { refundDues } = getCollections(db);
      const result = await refundDues.updateOne(
        { _id: new ObjectId(id), status: "due" },
        { $set: { status, resolvedAt: now, note } },
      );
      return result.modifiedCount > 0;
    },

    async insertReminderConsent(consent) {
      const db = await getDb();
      const { reminderConsents } = getCollections(db);
      try {
        await reminderConsents.insertOne(consent);
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
      }
    },
  };
}
