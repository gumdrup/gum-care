import { getAdminFinancialOverview } from "@/lib/admin/overview";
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
  users: {
    totalUsers: number;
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
}

export async function loadAdminOverview(isRoot: boolean): Promise<AdminOverviewView> {
  const db = await getDb();
  const { partnerStores, storeProducts, storeRequests, personalShopperOrders, refundDues, carePassRedemptions } =
    getCollections(db);

  const [
    overview,
    activeStores,
    openStoreRequests,
    photosToReview,
    openPersonalShopper,
    activePersonalShopper,
    openRefunds,
    completedRedemptions,
    reconciliation,
    storesNeedingAction,
  ] = await Promise.all([
    getAdminFinancialOverview({ includeFinancials: isRoot }),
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
    carePassRedemptions.countDocuments({ status: "completed" }),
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
  ]);

  return {
    isRoot,
    users: {
      totalUsers: overview.totalUsers,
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
  };
}
