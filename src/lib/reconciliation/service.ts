import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CarePassRedemptionDocument,
  type OrderDocument,
  type PartnerStoreDocument,
  type StoreCreditEntryDocument,
} from "@/lib/db/collections";
import { computeStoreLedgerTotals, type StoreLedgerTotals } from "@/lib/credits/ledger";
import {
  clampPageSize,
  decodeCursor,
  DEFAULT_PAGE_SIZE,
  olderThan,
  pageInMemory,
  toPage,
  type Page,
} from "@/lib/pagination";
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
  /** Newest payments first; `recentPaymentsNextCursor` loads more. */
  recentPayments: SettledPaymentDto[];
  recentPaymentsNextCursor: string | null;
}

/** Concierge part of a paid order's store share (store's concierge share + delivery). */
function conciergeShareOf(order: OrderDocument): number {
  const b = order.lineBreakdown;
  if (!b) return 0;
  return Math.min(order.storeShareKobo, (b.conciergeStoreShareKobo ?? 0) + (b.deliveryCostKobo ?? 0));
}

/** Per-store sums over every paid order (computed in the database, never capped). */
export interface StoreOrderTotals {
  giftsSettledKobo: number;
  conciergeSettledKobo: number;
  gumdrupRevenueKobo: number;
  count: number;
}

const EMPTY_ORDER_TOTALS: StoreOrderTotals = { giftsSettledKobo: 0, conciergeSettledKobo: 0, gumdrupRevenueKobo: 0, count: 0 };

/** Same sums in memory (test doubles). */
export function sumOrderTotals(orders: ReadonlyArray<OrderDocument>): Map<string, StoreOrderTotals> {
  const result = new Map<string, StoreOrderTotals>();
  for (const o of orders) {
    if (o.status !== "paid") continue;
    const t = result.get(o.storeId) ?? { ...EMPTY_ORDER_TOTALS };
    t.giftsSettledKobo += o.storeShareKobo;
    t.conciergeSettledKobo += conciergeShareOf(o);
    t.gumdrupRevenueKobo += o.totalKobo - o.storeShareKobo;
    t.count += 1;
    result.set(o.storeId, t);
  }
  return result;
}

/** Ledger sums grouped by store, type and kind, folded into the per-store totals. */
export function foldLedgerGroups(
  groups: ReadonlyArray<{ storeId: string; type: StoreCreditEntryDocument["type"]; kind: StoreCreditEntryDocument["kind"]; amountKobo: number }>,
): Map<string, StoreLedgerTotals> {
  const byStore = new Map<string, StoreCreditEntryDocument[]>();
  for (const g of groups) {
    const list = byStore.get(g.storeId) ?? [];
    // One synthetic entry per group: computeStoreLedgerTotals only reads type, kind and amount.
    list.push({ type: g.type, kind: g.kind, amountKobo: g.amountKobo } as StoreCreditEntryDocument);
    byStore.set(g.storeId, list);
  }
  return new Map([...byStore].map(([storeId, entries]) => [storeId, computeStoreLedgerTotals(storeId, entries)]));
}

export interface ReconciliationRepository {
  listStores(): Promise<PartnerStoreDocument[]>;
  findStore(storeId: string): Promise<PartnerStoreDocument | null>;
  orderTotals(storeId?: string): Promise<Map<string, StoreOrderTotals>>;
  ledgerTotals(storeId?: string): Promise<Map<string, StoreLedgerTotals>>;
  /** Paid orders at the store, newest first. */
  pagePayments(storeId: string, cursor: string | null, limit: number): Promise<Page<OrderDocument>>;
  /** Completed redemptions at the store, newest first. */
  pageRedemptions(storeId: string, cursor: string | null, limit: number): Promise<Page<CarePassRedemptionDocument>>;
}

const paidAtOf = (o: OrderDocument) => o.paidAt ?? o.createdAt;
const completedAtOf = (r: CarePassRedemptionDocument) => r.completedAt ?? r.updatedAt;

export function createMongoReconciliationRepository(): ReconciliationRepository {
  const col = async () => getCollections(await getDb());
  return {
    async listStores() {
      return (await col()).partnerStores.find({ status: { $ne: "invited" } }).sort({ name: 1 }).toArray();
    },
    async findStore(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      return (await col()).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
    async orderTotals(storeId) {
      const rows = await (await col()).orders
        .aggregate<{ _id: string } & StoreOrderTotals>([
          { $match: { status: "paid", ...(storeId ? { storeId } : {}) } },
          {
            $group: {
              _id: "$storeId",
              giftsSettledKobo: { $sum: "$storeShareKobo" },
              conciergeSettledKobo: {
                $sum: {
                  $min: [
                    "$storeShareKobo",
                    {
                      $add: [
                        { $ifNull: ["$lineBreakdown.conciergeStoreShareKobo", 0] },
                        { $ifNull: ["$lineBreakdown.deliveryCostKobo", 0] },
                      ],
                    },
                  ],
                },
              },
              gumdrupRevenueKobo: { $sum: { $subtract: ["$totalKobo", "$storeShareKobo"] } },
              count: { $sum: 1 },
            },
          },
        ])
        .toArray();
      return new Map(rows.map(({ _id, ...t }) => [_id, t]));
    },
    async ledgerTotals(storeId) {
      const rows = await (await col()).storeCreditEntries
        .aggregate<{ _id: { storeId: string; type: StoreCreditEntryDocument["type"]; kind: StoreCreditEntryDocument["kind"] }; amountKobo: number }>([
          { $match: storeId ? { storeId } : {} },
          { $group: { _id: { storeId: "$storeId", type: "$type", kind: "$kind" }, amountKobo: { $sum: "$amountKobo" } } },
        ])
        .toArray();
      return foldLedgerGroups(rows.map((r) => ({ ...r._id, amountKobo: r.amountKobo })));
    },
    async pagePayments(storeId, cursor, limit) {
      const rows = await (await col()).orders
        .find({ storeId, status: "paid", ...olderThan("paidAt", decodeCursor(cursor)) })
        .sort({ paidAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      return toPage(rows, limit, paidAtOf);
    },
    async pageRedemptions(storeId, cursor, limit) {
      const rows = await (await col()).carePassRedemptions
        .find({ storeId, status: "completed", ...olderThan("completedAt", decodeCursor(cursor)) })
        .sort({ completedAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      return toPage(rows, limit, completedAtOf);
    },
  };
}

/** In-memory repository over plain arrays (tests). */
export function createInMemoryReconciliationRepository(db: {
  stores: PartnerStoreDocument[];
  orders: OrderDocument[];
  entries: StoreCreditEntryDocument[];
  redemptions: CarePassRedemptionDocument[];
}): ReconciliationRepository {
  return {
    async listStores() {
      return db.stores.filter((s) => s.status !== "invited");
    },
    async findStore(storeId) {
      return db.stores.find((s) => s._id?.toHexString() === storeId) ?? null;
    },
    async orderTotals(storeId) {
      return sumOrderTotals(db.orders.filter((o) => !storeId || o.storeId === storeId));
    },
    async ledgerTotals(storeId) {
      const entries = db.entries.filter((e) => !storeId || e.storeId === storeId);
      return foldLedgerGroups(entries.map((e) => ({ storeId: e.storeId, type: e.type, kind: e.kind, amountKobo: e.amountKobo })));
    },
    async pagePayments(storeId, cursor, limit) {
      return pageInMemory(db.orders.filter((o) => o.storeId === storeId && o.status === "paid"), cursor, limit, paidAtOf);
    },
    async pageRedemptions(storeId, cursor, limit) {
      return pageInMemory(
        db.redemptions.filter((r) => r.storeId === storeId && r.status === "completed"),
        cursor,
        limit,
        completedAtOf,
      );
    },
  };
}

export function toPayment(order: OrderDocument): SettledPaymentDto {
  return {
    reference: order.reference,
    providerReference: order.providerReference,
    kind: order.kind,
    paidAt: paidAtOf(order).toISOString(),
    totalKobo: order.totalKobo,
    storeShareKobo: order.storeShareKobo,
    gumdrupShareKobo: order.totalKobo - order.storeShareKobo,
  };
}

export function toRedemption(r: CarePassRedemptionDocument): RedemptionDto {
  return {
    id: r._id ? r._id.toHexString() : "",
    receiptCode: r.receiptCode,
    recipientFirstName: r.recipientFirstName,
    tillAmountKobo: r.tillAmountKobo,
    redeemedKobo: r.requestedAmountKobo,
    counterShortfallKobo: r.counterShortfallKobo,
    completedAt: completedAtOf(r).toISOString(),
  };
}

export function buildStoreReconciliation(
  store: PartnerStoreDocument,
  orderTotals: StoreOrderTotals | undefined,
  ledger: StoreLedgerTotals | undefined,
  recent: Page<OrderDocument>,
): StoreReconciliationDto {
  const storeId = store._id!.toHexString();
  const o = orderTotals ?? EMPTY_ORDER_TOTALS;
  const totals = ledger ?? computeStoreLedgerTotals(storeId, []);
  return {
    storeId,
    storeName: formatStoreDisplayName(store.name, store.branchName),
    giftsSettledKobo: o.giftsSettledKobo,
    goodsSettledKobo: o.giftsSettledKobo - o.conciergeSettledKobo,
    conciergeSettledKobo: o.conciergeSettledKobo,
    settledPaymentCount: o.count,
    gumdrupRevenueKobo: o.gumdrupRevenueKobo,
    creditIssuedKobo: totals.creditedKobo,
    creditRedeemedKobo: totals.redeemedKobo,
    creditAdjustedKobo: totals.adjustedKobo,
    outstandingCreditKobo: totals.outstandingKobo,
    goodsOwedKobo: totals.outstandingByKind.goods,
    conciergeOwedKobo: totals.outstandingByKind.delivery,
    recentPayments: recent.items.map(toPayment),
    recentPaymentsNextCursor: recent.nextCursor,
  };
}

/** Every store's reconciliation, with its 10 most recent payments (more via `pageStorePayments`). */
export async function listStoreReconciliation(
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<StoreReconciliationDto[]> {
  const [stores, orderTotals, ledger] = await Promise.all([repo.listStores(), repo.orderTotals(), repo.ledgerTotals()]);
  return Promise.all(
    stores
      .filter((s) => s._id)
      .map(async (s) => {
        const id = s._id!.toHexString();
        return buildStoreReconciliation(s, orderTotals.get(id), ledger.get(id), await repo.pagePayments(id, null, 10));
      }),
  );
}

export interface PartnerStoreLedgerDto {
  reconciliation: StoreReconciliationDto;
  redemptions: RedemptionDto[];
  redemptionsNextCursor: string | null;
}

export async function getPartnerStoreLedger(
  storeId: string,
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<PartnerStoreLedgerDto | null> {
  const [store, orderTotals, ledger, payments, redemptions] = await Promise.all([
    repo.findStore(storeId),
    repo.orderTotals(storeId),
    repo.ledgerTotals(storeId),
    repo.pagePayments(storeId, null, DEFAULT_PAGE_SIZE),
    repo.pageRedemptions(storeId, null, DEFAULT_PAGE_SIZE),
  ]);
  if (!store?._id) return null;
  return {
    reconciliation: buildStoreReconciliation(store, orderTotals.get(storeId), ledger.get(storeId), payments),
    redemptions: redemptions.items.map(toRedemption),
    redemptionsNextCursor: redemptions.nextCursor,
  };
}

/** One more page of a store's payments received. */
export async function pageStorePayments(
  storeId: string,
  cursor: string | null,
  limit = DEFAULT_PAGE_SIZE,
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<{ items: SettledPaymentDto[]; nextCursor: string | null }> {
  const page = await repo.pagePayments(storeId, cursor, clampPageSize(limit));
  return { items: page.items.map(toPayment), nextCursor: page.nextCursor };
}

/** One more page of a store's completed redemptions. */
export async function pageStoreRedemptions(
  storeId: string,
  cursor: string | null,
  limit = DEFAULT_PAGE_SIZE,
  repo: ReconciliationRepository = createMongoReconciliationRepository(),
): Promise<{ items: RedemptionDto[]; nextCursor: string | null }> {
  const page = await repo.pageRedemptions(storeId, cursor, clampPageSize(limit));
  return { items: page.items.map(toRedemption), nextCursor: page.nextCursor };
}
