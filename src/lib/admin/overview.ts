import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CareCreditEntryDocument,
  type OrderDocument,
  type PackageDocument,
  type PersonalShopperOrderDocument,
} from "@/lib/db/collections";
import { getApprovedRiderAdjustmentKobo } from "@/lib/personal-shopper/service";

export interface FinancialLedgerRowDto {
  reference: string;
  packageId: string;
  recipientName: string;
  payerType: "giver" | "owner";
  paidAt: string;
  /** Service fee % snapshotted at checkout time (null on legacy orders). */
  serviceFeePercentSnapshot: number | null;
  /** Exact amount confirmed paid by Bachs. */
  paidAmountKobo: number;
  /** Exact product cost / Care Credits liability at checkout time. */
  actualProductCostKobo: number;
  /** Exact service fee captured at checkout time. */
  serviceFeeKobo: number;
  /** Exact processor/gateway charge reported by Bachs. */
  processorChargeKobo: number;
  /** Personal Shopper fee paid by customer (0 if none). */
  personalShopperFeeKobo: number;
  /** Store concierge + delivery allowance cost for Personal Shopper (0 if none). */
  personalShopperStoreCostKobo: number;
  /** Net profit for this checkout: paidAmount - actualProductCost - psStoreCost - processorCharge. */
  netProfitKobo: number;
}

export interface AdminFinancialOverviewDto {
  totalUsers: number;
  activeUsers24h: number;
  openBasketsCount: number;
  fundedBasketsCount: number;
  /** Sum of funded Care Credits currently inside open baskets (kobo). */
  openBasketsFundedSumKobo: number;
  /** Sum of target basket value across open baskets (kobo). */
  openBasketsTargetSumKobo: number;
  /** Total Care Credits funded across all baskets to date (kobo). */
  allBasketsFundedSumKobo: number;
  paidOrdersCount: number;
  grossPaidKobo: number;
  actualProductCostKobo: number;
  serviceFeeCapturedKobo: number;
  personalShopperFeeCollectedKobo: number;
  personalShopperStoreCostKobo: number;
  processorChargeKobo: number;
  netSettledKobo: number;
  netProfitKobo: number;
  avgProfitPerBasketKobo: number;
  avgGrossPerBasketKobo: number;
  recentLedgerRows: FinancialLedgerRowDto[];
}

export function computeFinancialOverviewSnapshot(input: {
  totalUsers: number;
  activeUsers24h: number;
  openPackages: PackageDocument[];
  paidOrders: OrderDocument[];
  personalShopperOrders: PersonalShopperOrderDocument[];
  creditEntries?: CareCreditEntryDocument[];
  recipientNamesByUserId?: Map<string, string>;
}): AdminFinancialOverviewDto {
  const openPackageIds = new Set<string>();
  let openBasketsTargetSumKobo = 0;

  for (const pkg of input.openPackages) {
    if (pkg._id) {
      openPackageIds.add(pkg._id.toHexString());
    }
    openBasketsTargetSumKobo += Math.max(0, pkg.totalValueKobo || 0);
  }

  const psOrderByOrderRef = new Map<string, PersonalShopperOrderDocument>();
  for (const ps of input.personalShopperOrders) {
    psOrderByOrderRef.set(ps.paidOrderReference, ps);
  }

  const fundedPackageIds = new Set<string>();
  let grossPaidKobo = 0;
  let actualProductCostKobo = 0;
  let serviceFeeCapturedKobo = 0;
  let personalShopperFeeCollectedKobo = 0;
  let personalShopperStoreCostKobo = 0;
  let processorChargeKobo = 0;
  let netSettledKobo = 0;
  let openBasketsPaidProductSumKobo = 0;

  const sortedOrders = [...input.paidOrders].sort((a, b) => {
    const aTime = (a.paidAt ?? a.createdAt).getTime();
    const bTime = (b.paidAt ?? b.createdAt).getTime();
    return bTime - aTime;
  });

  const ledgerRows: FinancialLedgerRowDto[] = [];

  for (const order of sortedOrders) {
    if (order.status !== "paid") continue;
    fundedPackageIds.add(order.packageId);

    const paidAmount = order.paidAmountKobo ?? order.totalKobo;
    const productCost = order.actualProductCostKobo ?? order.itemsSubtotalKobo;
    const serviceFee = order.serviceFeeKobo ?? 0;
    const psFee = order.personalShopperIncluded
      ? (order.personalShopperFeeKobo ?? 0)
      : 0;
    const processorCharge = order.processorChargeKobo ?? 0;
    const netSettled =
      order.netSettledKobo ?? Math.max(0, paidAmount - processorCharge);

    const linkedPs = psOrderByOrderRef.get(order.reference);
    const psStoreCost = linkedPs
      ? linkedPs.conciergeFeeKobo +
        linkedPs.deliveryAllowanceKobo +
        getApprovedRiderAdjustmentKobo(linkedPs)
      : 0;

    const netProfit = paidAmount - productCost - psStoreCost - processorCharge;

    grossPaidKobo += paidAmount;
    actualProductCostKobo += productCost;
    serviceFeeCapturedKobo += serviceFee;
    personalShopperFeeCollectedKobo += psFee;
    personalShopperStoreCostKobo += psStoreCost;
    processorChargeKobo += processorCharge;
    netSettledKobo += netSettled;

    if (openPackageIds.has(order.packageId)) {
      openBasketsPaidProductSumKobo += productCost;
    }

    if (ledgerRows.length < 12) {
      ledgerRows.push({
        reference: order.reference,
        packageId: order.packageId,
        recipientName:
          input.recipientNamesByUserId?.get(order.ownerUserId) ?? "Recipient",
        payerType: order.payerType ?? "giver",
        paidAt: (order.paidAt ?? order.createdAt).toISOString(),
        serviceFeePercentSnapshot:
          typeof order.snapshot?.serviceFeePercent === "number"
            ? order.snapshot.serviceFeePercent
            : null,
        paidAmountKobo: paidAmount,
        actualProductCostKobo: productCost,
        serviceFeeKobo: serviceFee,
        processorChargeKobo: processorCharge,
        personalShopperFeeKobo: psFee,
        personalShopperStoreCostKobo: psStoreCost,
        netProfitKobo: netProfit,
      });
    }
  }

  // Compute exact open-basket Care Credits sum from ledger entries if available (accounts for redemptions & rollovers),
  // falling back to paid order product totals on open baskets when no ledger entries exist.
  let openBasketsFundedSumKobo = openBasketsPaidProductSumKobo;
  if (input.creditEntries && input.creditEntries.length > 0) {
    let creditNet = 0;
    for (const entry of input.creditEntries) {
      if (!openPackageIds.has(entry.packageId)) continue;
      if (entry.type === "contribution" || entry.type === "rollover_in") {
        creditNet += entry.amountKobo;
      } else {
        creditNet -= entry.amountKobo;
      }
    }
    openBasketsFundedSumKobo = Math.max(0, creditNet);
  }

  const netProfitKobo =
    grossPaidKobo -
    actualProductCostKobo -
    personalShopperStoreCostKobo -
    processorChargeKobo;

  const fundedBasketsCount = fundedPackageIds.size;
  const avgProfitPerBasketKobo =
    fundedBasketsCount > 0 ? Math.round(netProfitKobo / fundedBasketsCount) : 0;
  const avgGrossPerBasketKobo =
    fundedBasketsCount > 0 ? Math.round(grossPaidKobo / fundedBasketsCount) : 0;

  return {
    totalUsers: input.totalUsers,
    activeUsers24h: input.activeUsers24h,
    openBasketsCount: input.openPackages.length,
    fundedBasketsCount,
    openBasketsFundedSumKobo,
    openBasketsTargetSumKobo,
    allBasketsFundedSumKobo: actualProductCostKobo,
    paidOrdersCount: sortedOrders.filter((o) => o.status === "paid").length,
    grossPaidKobo,
    actualProductCostKobo,
    serviceFeeCapturedKobo,
    personalShopperFeeCollectedKobo,
    personalShopperStoreCostKobo,
    processorChargeKobo,
    netSettledKobo,
    netProfitKobo,
    avgProfitPerBasketKobo,
    avgGrossPerBasketKobo,
    recentLedgerRows: ledgerRows,
  };
}

export async function getAdminFinancialOverview(options: {
  includeFinancials: boolean;
  now?: Date;
}): Promise<AdminFinancialOverviewDto> {
  const db = await getDb();
  const {
    users,
    packages,
    orders,
    personalShopperOrders,
    careCreditEntries,
    recipientProfiles,
  } = getCollections(db);

  const now = options.now ?? new Date();
  const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    activeUsers24h,
    openPackages,
    paidOrders,
    psOrders,
    creditEntries,
  ] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments({
      $or: [
        { lastActiveAt: { $gte: cutoff24h } },
        {
          lastActiveAt: { $exists: false },
          updatedAt: { $gte: cutoff24h },
        },
      ],
    }),
    packages.find({ status: "open" }).toArray(),
    options.includeFinancials
      ? orders.find({ status: "paid" }).sort({ paidAt: -1, createdAt: -1 }).toArray()
      : Promise.resolve([]),
    options.includeFinancials
      ? personalShopperOrders.find({}).toArray()
      : Promise.resolve([]),
    options.includeFinancials
      ? careCreditEntries.find({}).toArray()
      : Promise.resolve([]),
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
    personalShopperOrders: psOrders,
    creditEntries,
    recipientNamesByUserId,
  });
}
