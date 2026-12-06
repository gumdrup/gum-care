import { getAdminFinancialOverview } from "@/lib/admin/overview";
import {
  bucketTrend,
  resolveOverviewRange,
  type OverviewRange,
  type ResolvedRange,
  type TrendPoint,
  type TrendUnit,
} from "@/lib/admin/overview-range";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { listStoreReconciliation } from "@/lib/reconciliation/service";

/**
 * Everything the control app's Overview shows, in one read. Mirrors the old
 * Next /admin page. Support staff (location_admin) get `financials: null` and
 * no per-store credit, exactly as that page hid them.
 */
export interface AdminOverviewView {
  isRoot: boolean;
  /** The range every scoped number below uses. */
  range: OverviewRange;
  /** First Lagos day in the range (YYYY-MM-DD); null for all time. */
  rangeStartDay: string | null;
  users: {
    totalUsers: number;
    /** Lists created in the range. */
    newUsers: number;
    activeUsers24h: number;
    openBasketsCount: number;
    fundedBasketsCount: number;
    openBasketsFundedSumKobo: number;
    openBasketsTargetSumKobo: number;
  };
  counts: {
    activeStores: number;
    openStoreRequests: number;
    photosToReview: number;
    openPersonalShopper: number;
    activePersonalShopper: number;
    openRefunds: number;
    /** PIN-verified Care Pass sales completed in the range. */
    completedRedemptions: number;
    /** Root only (0 for support): pending activation, bank change, or stalled setup. */
    storesNeedingAction: number;
  };
  financials: {
    paidOrdersCount: number;
    grossPaidKobo: number;
    avgGrossPerBasketKobo: number;
    storeShareSettledKobo: number;
    outstandingCreditKobo: number;
    goodsCreditOwedKobo: number;
    conciergeCreditKobo: number;
    processorChargeKobo: number;
    netRevenueKobo: number;
    avgNetRevenuePerBasketKobo: number;
    serviceChargeKobo: number;
    conciergeRevenueKobo: number;
    /** Output VAT collected (owed to FIRS). */
    vatCollectedKobo: number;
    /** Input VAT inside the payment provider's fees. */
    providerVatKobo: number;
  } | null;
  /** Root only: stores by credit still owed, highest first (top 6), and how many stores in total. */
  creditByStore: {
    storeCount: number;
    top: Array<{
      storeId: string;
      storeName: string;
      outstandingCreditKobo: number;
      goodsOwedKobo: number;
      conciergeOwedKobo: number;
      giftsSettledKobo: number;
      creditRedeemedKobo: number;
    }>;
  } | null;
  /** Root only: city waitlist demand. `inRange`, `cityCount` and `topCities` (top 5) cover the range. */
  waitlist: {
    total: number;
    inRange: number;
    cityCount: number;
    topCities: Array<{ name: string; slug: string; count: number }>;
  } | null;
  /** Root only: paid checkouts per bucket (Lagos time), oldest first, zero-filled. */
  paymentsTrend: { unit: TrendUnit; points: TrendPoint[] } | null;
}

const TREND_TZ = "Africa/Lagos";

/** `{ field >= since }`, or no filter for all time. */
function sinceFilter(field: string, since: Date | null): Record<string, unknown> {
  return since ? { [field]: { $gte: since } } : {};
}

async function loadWaitlistSummary(
  cityWaitlist: ReturnType<typeof getCollections>["cityWaitlist"],
  since: Date | null,
): Promise<NonNullable<AdminOverviewView["waitlist"]>> {
  const [total, byCity] = await Promise.all([
    cityWaitlist.countDocuments({}),
    cityWaitlist
      .aggregate<{ _id: string; name: string; count: number }>([
        { $match: sinceFilter("createdAt", since) },
        { $group: { _id: "$cityNormalized", name: { $first: "$city" }, count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
      ])
      .toArray(),
  ]);
  return {
    total,
    inRange: byCity.reduce((sum, c) => sum + c.count, 0),
    cityCount: byCity.length,
    topCities: byCity.slice(0, 5).map((c) => ({ name: c.name, slug: c._id, count: c.count })),
  };
}

async function loadPaymentsTrend(
  orders: ReturnType<typeof getCollections>["orders"],
  resolved: ResolvedRange,
): Promise<NonNullable<AdminOverviewView["paymentsTrend"]>> {
  const { since } = resolved;
  const rows = await orders
    .aggregate<{ _id: string; grossKobo: number; checkouts: number }>([
      {
        $match: {
          status: "paid",
          ...(since ? { $or: [{ paidAt: { $gte: since } }, { paidAt: null, createdAt: { $gte: since } }] } : {}),
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%d", date: { $ifNull: ["$paidAt", "$createdAt"] }, timezone: TREND_TZ },
          },
          grossKobo: { $sum: { $ifNull: ["$paidAmountKobo", "$totalKobo"] } },
          checkouts: { $sum: 1 },
        },
      },
    ])
    .toArray();
  return { unit: resolved.unit, points: bucketTrend(rows, resolved) };
}

export async function loadAdminOverview(
  isRoot: boolean,
  range: OverviewRange,
  now: Date = new Date(),
): Promise<AdminOverviewView> {
  const resolved = resolveOverviewRange(range, now);
  const { since } = resolved;
  const db = await getDb();
  const {
    recipientProfiles,
    partnerStores,
    storeProducts,
    storeRequests,
    personalShopperOrders,
    refundDues,
    carePassRedemptions,
    cityWaitlist,
    orders,
  } = getCollections(db);

  const [
    overview,
    newUsers,
    activeStores,
    openStoreRequests,
    photosToReview,
    openPersonalShopper,
    activePersonalShopper,
    openRefunds,
    completedRedemptions,
    reconciliation,
    storesNeedingAction,
    waitlist,
    paymentsTrend,
  ] = await Promise.all([
    getAdminFinancialOverview({ includeFinancials: isRoot, since, now }),
    recipientProfiles.countDocuments(sinceFilter("createdAt", since)),
    partnerStores.countDocuments({ active: true }),
    storeRequests.countDocuments({ status: "open" }),
    // Photos the automatic check flagged (not yet confirmed) or couldn't check.
    storeProducts.countDocuments({
      $or: [
        { "photoModeration.status": "flagged", "photoModeration.reviewedByEmail": null },
        { "photoModeration.status": "pending" },
      ],
    }),
    personalShopperOrders.countDocuments({ status: "open" }),
    personalShopperOrders.countDocuments({ status: { $in: ["claimed", "shopping", "out_for_delivery"] } }),
    refundDues.countDocuments({ status: "due" }),
    carePassRedemptions.countDocuments({ status: "completed", ...sinceFilter("completedAt", since) }),
    isRoot ? listStoreReconciliation() : Promise.resolve([]),
    isRoot
      ? partnerStores.countDocuments({
          $or: [
            { status: "pending_activation" },
            { pendingBankChange: { $ne: null }, status: "active" },
            { status: "invited", setupStalledAt: { $ne: null } },
          ],
        })
      : Promise.resolve(0),
    isRoot ? loadWaitlistSummary(cityWaitlist, since) : Promise.resolve(null),
    isRoot ? loadPaymentsTrend(orders, resolved) : Promise.resolve(null),
  ]);

  return {
    isRoot,
    range,
    rangeStartDay: resolved.startDay,
    users: {
      totalUsers: overview.totalUsers,
      newUsers,
      activeUsers24h: overview.activeUsers24h,
      openBasketsCount: overview.openBasketsCount,
      fundedBasketsCount: overview.fundedBasketsCount,
      openBasketsFundedSumKobo: overview.openBasketsFundedSumKobo,
      openBasketsTargetSumKobo: overview.openBasketsTargetSumKobo,
    },
    counts: {
      activeStores,
      openStoreRequests,
      photosToReview,
      openPersonalShopper,
      activePersonalShopper,
      openRefunds,
      completedRedemptions,
      storesNeedingAction,
    },
    financials: isRoot
      ? {
          paidOrdersCount: overview.paidOrdersCount,
          grossPaidKobo: overview.grossPaidKobo,
          avgGrossPerBasketKobo: overview.avgGrossPerBasketKobo,
          storeShareSettledKobo: overview.storeShareSettledKobo,
          outstandingCreditKobo: overview.outstandingCreditKobo,
          goodsCreditOwedKobo: overview.goodsCreditOwedKobo,
          conciergeCreditKobo: overview.conciergeCreditKobo,
          processorChargeKobo: overview.processorChargeKobo,
          netRevenueKobo: overview.netRevenueKobo,
          avgNetRevenuePerBasketKobo: overview.avgNetRevenuePerBasketKobo,
          serviceChargeKobo: overview.serviceChargeKobo,
          conciergeRevenueKobo: overview.conciergeRevenueKobo,
          vatCollectedKobo: overview.vatCollectedKobo,
          providerVatKobo: overview.providerVatKobo,
        }
      : null,
    creditByStore: isRoot
      ? {
          storeCount: reconciliation.length,
          top: [...reconciliation]
            .sort((a, b) => b.outstandingCreditKobo - a.outstandingCreditKobo)
            .slice(0, 6)
            .map((s) => ({
              storeId: s.storeId,
              storeName: s.storeName,
              outstandingCreditKobo: s.outstandingCreditKobo,
              goodsOwedKobo: s.goodsOwedKobo,
              conciergeOwedKobo: s.conciergeOwedKobo,
              giftsSettledKobo: s.giftsSettledKobo,
              creditRedeemedKobo: s.creditRedeemedKobo,
            })),
        }
      : null,
    waitlist,
    paymentsTrend,
  };
}
