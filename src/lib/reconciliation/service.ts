import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CarePassRedemptionDocument,
  type OrderDocument,
  type PartnerStoreDocument,
  type StoreCreditEntryDocument,
} from "@/lib/db/collections";
import { computeStoreLedgerTotals } from "@/lib/credits/ledger";
import { formatStoreDisplayName } from "@/lib/stores/service";

/**
 * Read-only reconciliation. There are no payouts: every store share was split to the
 * store's subaccount at payment. This shows, per store, what was settled to it, what
 * customers have redeemed there, and the credit it still owes customers.
 */

export interface SettledPaymentDto {
  reference: string;
  providerReference: string | null;
  kind: OrderDocument["kind"];
  paidAt: string;
  totalKobo: number;
  storeShareKobo: number;
  gumdrupShareKobo: number;
}

export interface RedemptionDto {
  id: string;
  receiptCode: string | null;
  recipientFirstName: string;
  tillAmountKobo: number;
  redeemedKobo: number;
  counterShortfallKobo: number;
  completedAt: string;
}

export interface StoreReconciliationDto {
  storeId: string;
  storeName: string;
  /** Sum of store shares settled to the store's subaccount (goods + concierge). */
  giftsSettledKobo: number;
  /** The goods part of giftsSettledKobo: money customers spend at the till. */
  goodsSettledKobo: number;
  /**
   * The Personal Shopper part of giftsSettledKobo: the store's concierge share plus
   * delivery (including delivery shortfalls and rider top-ups), paid in advance.
   */
  conciergeSettledKobo: number;
  settledPaymentCount: number;
  /** Gumdrup's side of the same payments (service charge + 25% concierge). */
  gumdrupRevenueKobo: number;
  creditIssuedKobo: number;
  creditRedeemedKobo: number;
  creditAdjustedKobo: number;
  /** Everything the store still owes customers (goods + concierge). */
  outstandingCreditKobo: number;
  /** Goods credit customers can still spend at the till. */
  goodsOwedKobo: number;
  /** Concierge credit: Personal Shopper deliveries paid for but not yet sent. */
  conciergeOwedKobo: number;
  recentPayments: SettledPaymentDto[];
}

/** Concierge part of a paid order's store share (store's concierge share + delivery). */
function conciergeShareOf(order: OrderDocument): number {
  const b = order.lineBreakdown;
  if (!b) return 0;
  return Math.min(order.storeShareKobo, (b.conciergeStoreShareKobo ?? 0) + (b.deliveryCostKobo ?? 0));
}

export interface ReconciliationRepository {
  listStores(): Promise<PartnerStoreDocument[]>;
  findStore(storeId: string): Promise<PartnerStoreDocument | null>;
  listPaidOrders(storeId?: string): Promise<OrderDocument[]>;
  listLedgerEntries(storeId?: string): Promise<StoreCreditEntryDocument[]>;
  listCompletedRedemptions(storeId: string, limit: number): Promise<CarePassRedemptionDocument[]>;
}

export function createMongoReconciliationRepository(): ReconciliationRepository {
  return {
    async listStores() {
      const db = await getDb();
      return getCollections(db).partnerStores.find({ status: { $ne: "invited" } }).sort({ name: 1 }).toArray();
    },
    async findStore(storeId) {
      const db = await getDb();
      const { ObjectId } = await import("mongodb");
      if (!ObjectId.isValid(storeId)) return null;
      return getCollections(db).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
    async listPaidOrders(storeId) {
      const db = await getDb();
      return getCollections(db)
        .orders.find({ status: "paid", ...(storeId ? { storeId } : {}) })
        .sort({ paidAt: -1 })
        .limit(5_000)
        .toArray();
    },
    async listLedgerEntries(storeId) {
      const db = await getDb();
      return getCollections(db).storeCreditEntries.find(storeId ? { storeId } : {}).toArray();
    },
    async listCompletedRedemptions(storeId, limit) {
      const db = await getDb();
      return getCollections(db)
        .carePassRedemptions.find({ storeId, status: "completed" })
        .sort({ completedAt: -1 })
        .limit(limit)
        .toArray();
    },
  };
}

function toPayment(order: OrderDocument): SettledPaymentDto {
  return {
    reference: order.reference,
    providerReference: order.providerReference,
    kind: order.kind,
    paidAt: (order.paidAt ?? order.createdAt).toISOString(),
    totalKobo: order.totalKobo,
    storeShareKobo: order.storeShareKobo,
    gumdrupShareKobo: order.totalKobo - order.storeShareKobo,
  };
}

export function buildStoreReconciliation(
  store: PartnerStoreDocument,
  orders: ReadonlyArray<OrderDocument>,
  entries: ReadonlyArray<StoreCreditEntryDocument>,
  recentLimit = 20,
): StoreReconciliationDto {
  const storeId = store._id!.toHexString();
  const storeOrders = orders.filter((o) => o.storeId === storeId);
  const totals = computeStoreLedgerTotals(storeId, entries.filter((e) => e.storeId === storeId));
  const giftsSettledKobo = storeOrders.reduce((sum, o) => sum + o.storeShareKobo, 0);
  const conciergeSettledKobo = storeOrders.reduce((sum, o) => sum + conciergeShareOf(o), 0);
  return {
    storeId,
    storeName: formatStoreDisplayName(store.name, store.branchName),
    giftsSettledKobo,
    goodsSettledKobo: giftsSettledKobo - conciergeSettledKobo,
    conciergeSettledKobo,
    settledPaymentCount: storeOrders.length,
    gumdrupRevenueKobo: storeOrders.reduce((sum, o) => sum + (o.totalKobo - o.storeShareKobo), 0),
    creditIssuedKobo: totals.creditedKobo,
    creditRedeemedKobo: totals.redeemedKobo,
    creditAdjustedKobo: totals.adjustedKobo,
    outstandingCreditKobo: totals.outstandingKobo,
    goodsOwedKobo: totals.outstandingByKind.goods,
    conciergeOwedKobo: totals.outstandingByKind.delivery,
    recentPayments: storeOrders.slice(0, recentLimit).map(toPayment),
  };
}

export async function listStoreReconciliation(
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<StoreReconciliationDto[]> {
  const [stores, orders, entries] = await Promise.all([repo.listStores(), repo.listPaidOrders(), repo.listLedgerEntries()]);
  return stores.filter((s) => s._id).map((s) => buildStoreReconciliation(s, orders, entries, 10));
}

export interface PartnerStoreLedgerDto {
  reconciliation: StoreReconciliationDto;
  redemptions: RedemptionDto[];
}

export async function getPartnerStoreLedger(
  storeId: string,
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<PartnerStoreLedgerDto | null> {
  const [store, orders, entries, redemptions] = await Promise.all([
    repo.findStore(storeId),
    repo.listPaidOrders(storeId),
    repo.listLedgerEntries(storeId),
    repo.listCompletedRedemptions(storeId, 50),
  ]);
  if (!store?._id) return null;
  return {
    reconciliation: buildStoreReconciliation(store, orders, entries),
    redemptions: redemptions.map((r) => ({
      id: r._id ? r._id.toHexString() : "",
      receiptCode: r.receiptCode,
      recipientFirstName: r.recipientFirstName,
      tillAmountKobo: r.tillAmountKobo,
      redeemedKobo: r.requestedAmountKobo,
      counterShortfallKobo: r.counterShortfallKobo,
      completedAt: (r.completedAt ?? r.updatedAt).toISOString(),
    })),
  };
}
