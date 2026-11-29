import { ObjectId } from "mongodb";
import { z } from "zod";
import { decryptBankDetails, type VendorBankDetails } from "@/lib/crypto/field-encryption";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CarePassRedemptionDocument,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
  type StorePayoutDocument,
} from "@/lib/db/collections";
import { getApprovedRiderAdjustmentKobo } from "@/lib/personal-shopper/service";
import { formatStoreDisplayName } from "@/lib/stores/service";
import { CarePassError } from "./service";

export interface StoreRedemptionItemDto {
  id: string;
  receiptCode: string;
  recipientFirstName: string;
  amountKobo: number;
  completedAt: string;
  payoutId: string | null;
}

export interface StoreConciergePayoutItemDto {
  id: string;
  deliveryArea: string;
  distanceKm: number;
  conciergeFeeKobo: number;
  deliveryAllowanceKobo: number;
  approvedRiderAdjustmentKobo: number;
  totalKobo: number;
  deliveredAt: string;
  payoutId: string | null;
}

export interface StorePayoutBatchDto {
  id: string;
  storeId: string;
  storeName: string;
  bankName: string;
  bankLast4: string;
  redemptionCount: number;
  deliveryCount: number;
  conciergeAllowanceTotalKobo: number;
  totalAmountKobo: number;
  bankTransferReference: string;
  paidByEmail: string;
  paidAt: string;
}

export interface PartnerStorePayoutOverviewDto {
  storeId: string;
  storeName: string;
  bankName: string;
  bankLast4: string;
  pendingTotalKobo: number;
  pendingRedemptions: StoreRedemptionItemDto[];
  pendingDeliveries: StoreConciergePayoutItemDto[];
  settledTotalKobo: number;
  payoutHistory: StorePayoutBatchDto[];
}

export interface AdminPendingStorePayoutGroupDto {
  storeId: string;
  storeName: string;
  bankName: string;
  bankLast4: string;
  /** Decrypted ONLY on Root Admin paths for bank transfer execution. */
  bankDetails: VendorBankDetails | null;
  pendingCount: number;
  pendingDeliveryCount: number;
  pendingConciergeAllowanceKobo: number;
  pendingTotalKobo: number;
  redemptions: StoreRedemptionItemDto[];
  deliveries: StoreConciergePayoutItemDto[];
}

export interface StorePayoutsRepository {
  listCompletedRedemptions(storeId?: string): Promise<CarePassRedemptionDocument[]>;
  listDeliveredPersonalShopperOrders?(
    storeId?: string,
  ): Promise<PersonalShopperOrderDocument[]>;
  listPayouts(storeId?: string): Promise<StorePayoutDocument[]>;
  listPartnerStores(): Promise<PartnerStoreDocument[]>;
  findPartnerStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
  insertPayout(doc: StorePayoutDocument): Promise<StorePayoutDocument>;
  linkRedemptionsToPayout(
    redemptionIds: string[],
    payoutId: string,
    now: Date,
  ): Promise<number>;
  linkPersonalShopperOrdersToPayout?(
    orderIds: string[],
    payoutId: string,
    now: Date,
  ): Promise<number>;
}

export interface StorePayoutsDeps {
  repo?: StorePayoutsRepository;
  encryptionKey?: string;
  now?: () => Date;
}

export function createMongoStorePayoutsRepository(): StorePayoutsRepository {
  return {
    async listCompletedRedemptions(storeId) {
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      return carePassRedemptions
        .find({
          status: "completed",
          ...(storeId ? { storeId } : {}),
        })
        .sort({ completedAt: -1 })
        .limit(500)
        .toArray();
    },

    async listDeliveredPersonalShopperOrders(storeId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders
        .find({
          status: "delivered",
          ...(storeId ? { storeId } : {}),
        })
        .sort({ deliveredAt: -1 })
        .limit(500)
        .toArray();
    },

    async listPayouts(storeId) {
      const db = await getDb();
      const { storePayouts } = getCollections(db);
      return storePayouts
        .find(storeId ? { storeId } : {})
        .sort({ paidAt: -1 })
        .limit(200)
        .toArray();
    },

    async listPartnerStores() {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.find({}).toArray();
    },

    async findPartnerStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOne({ _id: new ObjectId(storeId) });
    },

    async insertPayout(doc) {
      const db = await getDb();
      const { storePayouts } = getCollections(db);
      const { insertedId } = await storePayouts.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async linkRedemptionsToPayout(redemptionIds, payoutId, now) {
      const objectIds = redemptionIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));
      if (objectIds.length === 0) return 0;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      const result = await carePassRedemptions.updateMany(
        {
          _id: { $in: objectIds },
          status: "completed",
          payoutId: null,
        },
        { $set: { payoutId, updatedAt: now } },
      );
      return result.modifiedCount;
    },

    async linkPersonalShopperOrdersToPayout(orderIds, payoutId, now) {
      const objectIds = orderIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));
      if (objectIds.length === 0) return 0;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const result = await personalShopperOrders.updateMany(
        {
          _id: { $in: objectIds },
          status: "delivered",
          payoutId: null,
        },
        { $set: { payoutId, updatedAt: now } },
      );
      return result.modifiedCount;
    },
  };
}

function serializeRedemptionItem(
  doc: CarePassRedemptionDocument,
): StoreRedemptionItemDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    receiptCode: doc.receiptCode ?? "",
    recipientFirstName: doc.recipientFirstName,
    amountKobo: doc.requestedAmountKobo,
    completedAt: (doc.completedAt ?? doc.updatedAt).toISOString(),
    payoutId: doc.payoutId ?? null,
  };
}

function serializeDeliveryPayoutItem(
  doc: PersonalShopperOrderDocument,
): StoreConciergePayoutItemDto {
  const approvedRiderAdjustmentKobo = getApprovedRiderAdjustmentKobo(doc);
  return {
    id: doc._id ? doc._id.toHexString() : "",
    deliveryArea: doc.deliveryArea,
    distanceKm: doc.distanceKm,
    conciergeFeeKobo: doc.conciergeFeeKobo,
    deliveryAllowanceKobo: doc.deliveryAllowanceKobo,
    approvedRiderAdjustmentKobo,
    totalKobo:
      doc.conciergeFeeKobo +
      doc.deliveryAllowanceKobo +
      approvedRiderAdjustmentKobo,
    deliveredAt: (doc.deliveredAt ?? doc.updatedAt).toISOString(),
    payoutId: doc.payoutId ?? null,
  };
}

function serializePayoutBatch(doc: StorePayoutDocument): StorePayoutBatchDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    storeId: doc.storeId,
    storeName: doc.storeName,
    bankName: doc.bankName,
    bankLast4: doc.bankLast4,
    redemptionCount: doc.redemptionIds.length,
    deliveryCount: doc.personalShopperOrderIds?.length ?? 0,
    conciergeAllowanceTotalKobo: doc.conciergeAllowanceTotalKobo ?? 0,
    totalAmountKobo: doc.totalAmountKobo,
    bankTransferReference: doc.bankTransferReference,
    paidByEmail: doc.paidByEmail,
    paidAt: doc.paidAt.toISOString(),
  };
}

export async function listStorePayoutOverviewForStore(
  storeId: string,
  deps: StorePayoutsDeps = {},
): Promise<PartnerStorePayoutOverviewDto> {
  const repo = deps.repo ?? createMongoStorePayoutsRepository();
  const [store, redemptions, deliveredOrders, payouts] = await Promise.all([
    repo.findPartnerStoreById(storeId),
    repo.listCompletedRedemptions(storeId),
    repo.listDeliveredPersonalShopperOrders
      ? repo.listDeliveredPersonalShopperOrders(storeId)
      : Promise.resolve([]),
    repo.listPayouts(storeId),
  ]);

  const pending = redemptions
    .filter((r) => !r.payoutId)
    .map(serializeRedemptionItem);
  const pendingDeliveries = deliveredOrders
    .filter((d) => !d.payoutId)
    .map(serializeDeliveryPayoutItem);
  const pendingTotalKobo =
    pending.reduce((sum, r) => sum + r.amountKobo, 0) +
    pendingDeliveries.reduce((sum, d) => sum + d.totalKobo, 0);
  const payoutHistory = payouts.map(serializePayoutBatch);
  const settledTotalKobo = payoutHistory.reduce(
    (sum, p) => sum + p.totalAmountKobo,
    0,
  );

  return {
    storeId,
    storeName: store ? formatStoreDisplayName(store.name, store.branchName) : "Partner store",
    bankName: store?.bankName ?? "",
    bankLast4: store?.bankLast4 ?? "",
    pendingTotalKobo,
    pendingRedemptions: pending,
    pendingDeliveries,
    settledTotalKobo,
    payoutHistory,
  };
}

/**
 * Root Admin view: groups all unpaid completed redemptions + delivered Personal
 * Shopper concierge/delivery payouts by partner store and decrypts bank details.
 */
export async function listAllStorePayoutsForAdmin(
  deps: StorePayoutsDeps = {},
): Promise<{
  pendingGroups: AdminPendingStorePayoutGroupDto[];
  settledPayouts: StorePayoutBatchDto[];
}> {
  const repo = deps.repo ?? createMongoStorePayoutsRepository();
  const [stores, completedRedemptions, deliveredOrders, payouts] =
    await Promise.all([
      repo.listPartnerStores(),
      repo.listCompletedRedemptions(),
      repo.listDeliveredPersonalShopperOrders
        ? repo.listDeliveredPersonalShopperOrders()
        : Promise.resolve([]),
      repo.listPayouts(),
    ]);

  const storeById = new Map(
    stores
      .filter((s) => s._id)
      .map((s) => [s._id!.toHexString(), s]),
  );

  const unpaidRedemptionsByStore = new Map<string, CarePassRedemptionDocument[]>();
  for (const r of completedRedemptions) {
    if (r.payoutId) continue;
    const list = unpaidRedemptionsByStore.get(r.storeId) ?? [];
    list.push(r);
    unpaidRedemptionsByStore.set(r.storeId, list);
  }

  const unpaidDeliveriesByStore = new Map<string, PersonalShopperOrderDocument[]>();
  for (const d of deliveredOrders) {
    if (d.payoutId) continue;
    const list = unpaidDeliveriesByStore.get(d.storeId) ?? [];
    list.push(d);
    unpaidDeliveriesByStore.set(d.storeId, list);
  }

  const storeIds = new Set<string>([
    ...unpaidRedemptionsByStore.keys(),
    ...unpaidDeliveriesByStore.keys(),
  ]);

  const pendingGroups: AdminPendingStorePayoutGroupDto[] = [];
  for (const storeId of storeIds) {
    const docs = unpaidRedemptionsByStore.get(storeId) ?? [];
    const delDocs = unpaidDeliveriesByStore.get(storeId) ?? [];
    const store = storeById.get(storeId);
    let bankDetails: VendorBankDetails | null = null;
    if (store?.bankDetailsEncrypted) {
      try {
        bankDetails = decryptBankDetails(
          store.bankDetailsEncrypted,
          deps.encryptionKey,
        );
      } catch {
        bankDetails = null;
      }
    }
    const items = docs.map(serializeRedemptionItem);
    const deliveries = delDocs.map(serializeDeliveryPayoutItem);
    const pendingConciergeAllowanceKobo = deliveries.reduce(
      (sum, d) => sum + d.totalKobo,
      0,
    );
    const pendingTotalKobo =
      items.reduce((sum, i) => sum + i.amountKobo, 0) +
      pendingConciergeAllowanceKobo;
    pendingGroups.push({
      storeId,
      storeName: store
        ? formatStoreDisplayName(store.name, store.branchName)
        : (docs[0]?.storeName ?? delDocs[0]?.storeName ?? "Partner store"),
      bankName: store?.bankName ?? "",
      bankLast4: store?.bankLast4 ?? "",
      bankDetails,
      pendingCount: items.length,
      pendingDeliveryCount: deliveries.length,
      pendingConciergeAllowanceKobo,
      pendingTotalKobo,
      redemptions: items,
      deliveries,
    });
  }

  pendingGroups.sort((a, b) => b.pendingTotalKobo - a.pendingTotalKobo);

  return {
    pendingGroups,
    settledPayouts: payouts.map(serializePayoutBatch),
  };
}

export const markStorePayoutSchema = z.object({
  storeId: z.string().trim().min(1, "Store is required."),
  bankTransferReference: z
    .string()
    .trim()
    .min(3, "Enter the bank transfer reference.")
    .max(100),
});

/**
 * Root Admin marks all currently unpaid completed redemptions AND delivered
 * Personal Shopper concierge/delivery payouts for a partner store as paid out.
 */
export async function markStorePayoutPaid(
  rawInput: unknown,
  paidByEmail: string,
  deps: StorePayoutsDeps = {},
): Promise<StorePayoutBatchDto> {
  const parsed = markStorePayoutSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoStorePayoutsRepository();
  const now = (deps.now ?? (() => new Date()))();

  const [store, completed, delivered] = await Promise.all([
    repo.findPartnerStoreById(parsed.storeId),
    repo.listCompletedRedemptions(parsed.storeId),
    repo.listDeliveredPersonalShopperOrders
      ? repo.listDeliveredPersonalShopperOrders(parsed.storeId)
      : Promise.resolve([]),
  ]);

  const unpaid = completed.filter((r) => !r.payoutId && r._id);
  const unpaidDeliveries = delivered.filter((d) => !d.payoutId && d._id);
  if (unpaid.length === 0 && unpaidDeliveries.length === 0) {
    throw new CarePassError(
      409,
      "NO_PENDING_PAYOUT",
      "There are no unpaid redemptions or deliveries waiting for this store.",
    );
  }

  const redemptionIds = unpaid.map((r) => r._id!.toHexString());
  const personalShopperOrderIds = unpaidDeliveries.map((d) =>
    d._id!.toHexString(),
  );
  const conciergeAllowanceTotalKobo = unpaidDeliveries.reduce(
    (sum, d) =>
      sum +
      d.conciergeFeeKobo +
      d.deliveryAllowanceKobo +
      getApprovedRiderAdjustmentKobo(d),
    0,
  );
  const totalAmountKobo =
    unpaid.reduce((sum, r) => sum + r.requestedAmountKobo, 0) +
    conciergeAllowanceTotalKobo;
  const storeName = store
    ? formatStoreDisplayName(store.name, store.branchName)
    : (unpaid[0]?.storeName ?? unpaidDeliveries[0]?.storeName ?? "Partner store");

  const inserted = await repo.insertPayout({
    storeId: parsed.storeId,
    storeName,
    bankName: store?.bankName ?? "",
    bankLast4: store?.bankLast4 ?? "",
    redemptionIds,
    personalShopperOrderIds,
    conciergeAllowanceTotalKobo,
    totalAmountKobo,
    bankTransferReference: parsed.bankTransferReference,
    paidByEmail: paidByEmail.trim().toLowerCase(),
    paidAt: now,
    createdAt: now,
  });

  const payoutId = inserted._id ? inserted._id.toHexString() : "";
  await Promise.all([
    redemptionIds.length > 0
      ? repo.linkRedemptionsToPayout(redemptionIds, payoutId, now)
      : Promise.resolve(0),
    personalShopperOrderIds.length > 0 && repo.linkPersonalShopperOrdersToPayout
      ? repo.linkPersonalShopperOrdersToPayout(
          personalShopperOrderIds,
          payoutId,
          now,
        )
      : Promise.resolve(0),
  ]);

  return serializePayoutBatch(inserted);
}
