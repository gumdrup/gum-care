import { getDb } from "@/lib/db/client";
import {
  COLLECTION_NAMES,
  getCollections,
  type OrderDocument,
  type PackageDocument,
  type StoreCreditEntryDocument,
} from "@/lib/db/collections";

/**
 * Root financial overview under the store-bound model. Gumdrup never holds gift money:
 * each payment's store share is split to the store at payment, so Gumdrup's revenue is
 * exactly `total - storeShare` (service charge + 25% of any concierge fee), and the
 * processor fee comes out of that side.
 */

export interface FinancialLedgerRowDto {
  reference: string;
  packageId: string;
  recipientName: string;
  storeName: string;
  payerType: "giver" | "owner";
  paidAt: string;
  paidAmountKobo: number;
  /** Split straight to the store's subaccount. */
  storeShareKobo: number;
  serviceChargeKobo: number;
  processorChargeKobo: number;
  /** Gumdrup's share minus the processor fee. */
  netRevenueKobo: number;
}

export interface AdminFinancialOverviewDto {
  totalUsers: number;
  activeUsers24h: number;
  openBasketsCount: number;
  fundedBasketsCount: number;
  /** Goods credit issued into open cycles (kobo). */
  openBasketsFundedSumKobo: number;
  /** Sum of target list value across open baskets (kobo). */
  openBasketsTargetSumKobo: number;
  paidOrdersCount: number;
  grossPaidKobo: number;
  /** Total split to stores at payment. */
  storeShareSettledKobo: number;
  /** Gumdrup's service fees, excluding the VAT on them. */
  serviceChargeKobo: number;
  /** Output VAT Gumdrup collected (on its fees and concierge cut); owed to FIRS, not revenue. */
  vatCollectedKobo: number;
  /** Input VAT inside the processor charges the payment provider reported. */
  providerVatKobo: number;
  /** Gumdrup's 25% of concierge fees. */
  conciergeRevenueKobo: number;
  /** serviceCharge + concierge share. */
  gumdrupRevenueKobo: number;
  processorChargeKobo: number;
  netRevenueKobo: number;
  /** Credit stores still owe customers (all stores, all kinds). */
  outstandingCreditKobo: number;
  /** The goods part of outstandingCreditKobo: spendable at tills. */
  goodsCreditOwedKobo: number;
  /** The concierge part: Personal Shopper deliveries paid for, not yet sent. */
  conciergeCreditKobo: number;
  avgNetRevenuePerBasketKobo: number;
  avgGrossPerBasketKobo: number;
  recentLedgerRows: FinancialLedgerRowDto[];
}

export function computeFinancialOverviewSnapshot(input: {
  totalUsers: number;
  activeUsers24h: number;
  openPackages: PackageDocument[];
  paidOrders: OrderDocument[];
  creditEntries?: StoreCreditEntryDocument[];
  recipientNamesByUserId?: Map<string, string>;
}): AdminFinancialOverviewDto {
  const openPackageIds = new Set<string>();
  let openBasketsTargetSumKobo = 0;
  for (const pkg of input.openPackages) {
    if (pkg._id) openPackageIds.add(pkg._id.toHexString());
    openBasketsTargetSumKobo += Math.max(0, pkg.totalValueKobo || 0);
  }

  const paid = input.paidOrders
    .filter((o) => o.status === "paid")
    .sort((a, b) => (b.paidAt ?? b.createdAt).getTime() - (a.paidAt ?? a.createdAt).getTime());

  const fundedPackageIds = new Set<string>();
  let grossPaidKobo = 0;
  let storeShareSettledKobo = 0;
  let serviceChargeKobo = 0;
  let conciergeRevenueKobo = 0;
  let processorChargeKobo = 0;
  let vatCollectedKobo = 0;
  let providerVatKobo = 0;
  const ledgerRows: FinancialLedgerRowDto[] = [];

  for (const order of paid) {
    if (order.kind === "gift") fundedPackageIds.add(order.packageId);
    const paidAmount = order.paidAmountKobo ?? order.totalKobo;
    const processor = order.processorChargeKobo ?? 0;
    const conciergeShare = order.lineBreakdown.conciergeFeeKobo - order.lineBreakdown.conciergeStoreShareKobo;
    const vat = order.vatKobo ?? order.lineBreakdown.vatKobo ?? 0;
    grossPaidKobo += paidAmount;
    storeShareSettledKobo += order.storeShareKobo;
    serviceChargeKobo += order.serviceChargeKobo - vat;
    vatCollectedKobo += vat;
    providerVatKobo += order.providerVatKobo ?? 0;
    conciergeRevenueKobo += conciergeShare;
    processorChargeKobo += processor;

    if (ledgerRows.length < 12) {
      ledgerRows.push({
        reference: order.reference,
        packageId: order.packageId,
        recipientName: input.recipientNamesByUserId?.get(order.ownerUserId) ?? "Recipient",
        storeName: order.storeName,
        payerType: order.payerType,
        paidAt: (order.paidAt ?? order.createdAt).toISOString(),
        paidAmountKobo: paidAmount,
        storeShareKobo: order.storeShareKobo,
        serviceChargeKobo: order.serviceChargeKobo,
        processorChargeKobo: processor,
        netRevenueKobo: order.totalKobo - order.storeShareKobo - processor - vat,
      });
    }
  }

  let openBasketsFundedSumKobo = 0;
  let outstandingCreditKobo = 0;
  let conciergeCreditKobo = 0;
  for (const entry of input.creditEntries ?? []) {
    outstandingCreditKobo += entry.amountKobo;
    if (entry.kind === "delivery") conciergeCreditKobo += entry.amountKobo;
    if (entry.kind === "goods" && entry.type === "credit" && openPackageIds.has(entry.cycleId)) {
      openBasketsFundedSumKobo += entry.amountKobo;
    }
  }

  const gumdrupRevenueKobo = serviceChargeKobo + conciergeRevenueKobo;
  const netRevenueKobo = gumdrupRevenueKobo - processorChargeKobo;
  const fundedBasketsCount = fundedPackageIds.size;

  return {
    totalUsers: input.totalUsers,
    activeUsers24h: input.activeUsers24h,
    openBasketsCount: input.openPackages.length,
    fundedBasketsCount,
    openBasketsFundedSumKobo,
    openBasketsTargetSumKobo,
    paidOrdersCount: paid.length,
    grossPaidKobo,
    storeShareSettledKobo,
    serviceChargeKobo,
    vatCollectedKobo,
    providerVatKobo,
    conciergeRevenueKobo,
    gumdrupRevenueKobo,
    processorChargeKobo,
    netRevenueKobo,
    outstandingCreditKobo,
    goodsCreditOwedKobo: outstandingCreditKobo - conciergeCreditKobo,
    conciergeCreditKobo,
    avgNetRevenuePerBasketKobo: fundedBasketsCount > 0 ? Math.round(netRevenueKobo / fundedBasketsCount) : 0,
    avgGrossPerBasketKobo: fundedBasketsCount > 0 ? Math.round(grossPaidKobo / fundedBasketsCount) : 0,
    recentLedgerRows: ledgerRows,
  };
}

export async function getAdminFinancialOverview(options: {
  includeFinancials: boolean;
  now?: Date;
  /** Only paid orders from this instant on (by paidAt, else createdAt). Balances are never scoped. */
  since?: Date | null;
}): Promise<AdminFinancialOverviewDto> {
  const db = await getDb();
  const {
    packages,
    orders,
    storeCreditEntries,
    recipientProfiles,
  } = getCollections(db);

  const now = options.now ?? new Date();
  const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    activeUsers24h,
    openPackages,
    paidOrders,
    creditEntries,
  ] = await Promise.all([
    // Users are women with a list (a recipient profile). Admin and store staff accounts
    // only count when they have a list of their own.
    recipientProfiles.countDocuments({}),
    recipientProfiles
      .aggregate<{ n: number }>([
        { $project: { uid: { $convert: { input: "$userId", to: "objectId", onError: null, onNull: null } } } },
        { $match: { uid: { $ne: null } } },
        { $lookup: { from: COLLECTION_NAMES.users, localField: "uid", foreignField: "_id", as: "user" } },
        { $unwind: "$user" },
        {
          $match: {
            $or: [
              { "user.lastActiveAt": { $gte: cutoff24h } },
              { "user.lastActiveAt": { $exists: false }, "user.updatedAt": { $gte: cutoff24h } },
            ],
          },
        },
        { $count: "n" },
      ])
      .toArray()
      .then((rows) => rows[0]?.n ?? 0),
    packages.find({ status: "open" }).toArray(),
    options.includeFinancials
      ? orders
          .find({
            status: "paid",
            ...(options.since
              ? { $or: [{ paidAt: { $gte: options.since } }, { paidAt: null, createdAt: { $gte: options.since } }] }
              : {}),
          })
          .sort({ paidAt: -1, createdAt: -1 })
          .toArray()
      : Promise.resolve([] as OrderDocument[]),
    options.includeFinancials
      ? storeCreditEntries.find({}).toArray()
      : Promise.resolve([] as StoreCreditEntryDocument[]),
  ]);

  const ownerIds = Array.from(
    new Set(paidOrders.slice(0, 20).map((o) => o.ownerUserId)),
  );
  const profiles =
    ownerIds.length > 0
      ? await recipientProfiles
          .find({ userId: { $in: ownerIds } })
          .project<{ userId: string; name: string }>({ userId: 1, name: 1 })
          .toArray()
      : [];
  const recipientNamesByUserId = new Map(
    profiles.map((p) => [p.userId, p.name || "Recipient"]),
  );

  return computeFinancialOverviewSnapshot({
    totalUsers,
    activeUsers24h,
    openPackages,
    paidOrders,
    creditEntries,
    recipientNamesByUserId,
  });
}
