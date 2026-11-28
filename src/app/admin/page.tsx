import Link from "next/link";
import { forbidden } from "next/navigation";
import { getAdminFinancialOverview } from "@/lib/admin/overview";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listAllStorePayoutsForAdmin } from "@/lib/care-pass/payouts";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import {
  OverviewShortcutsModal,
  type ShortcutModalItem,
} from "./OverviewShortcutsModal";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";

function formatSignedKobo(amountKobo: number): string {
  if (amountKobo < 0) {
    return `−${formatKobo(Math.abs(amountKobo))}`;
  }
  return formatKobo(amountKobo);
}

export default async function AdminOverviewPage() {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 403) {
      forbidden();
    }
    throw error;
  }

  const isRoot = actor.role === "root";
  const db = await getDb();
  const {
    partnerStores,
    storeProducts,
    storeRequests,
    personalShopperOrders,
    refundDues,
    carePassRedemptions,
  } = getCollections(db);

  const [
    overview,
    activeStoresCount,
    openStoreRequestsCount,
    pendingProductsCount,
    openPersonalShopperCount,
    activePersonalShopperCount,
    openRefundsCount,
    completedRedemptionsCount,
    payoutsOverview,
  ] = await Promise.all([
    getAdminFinancialOverview({ includeFinancials: isRoot }),
    partnerStores.countDocuments({ active: true }),
    storeRequests.countDocuments({ status: "open" }),
    storeProducts.countDocuments({ active: true, approvalStatus: "pending" }),
    personalShopperOrders.countDocuments({ status: "open" }),
    personalShopperOrders.countDocuments({
      status: { $in: ["claimed", "shopping", "out_for_delivery"] },
    }),
    refundDues.countDocuments({ status: "due" }),
    carePassRedemptions.countDocuments({ status: "completed" }),
    isRoot
      ? listAllStorePayoutsForAdmin()
      : Promise.resolve({ pendingGroups: [], settledPayouts: [] }),
  ]);

  const pendingPayoutTotalKobo = payoutsOverview.pendingGroups.reduce(
    (sum, g) => sum + g.pendingTotalKobo,
    0,
  );
  const settledPayoutTotalKobo = payoutsOverview.settledPayouts.reduce(
    (sum, b) => sum + b.totalAmountKobo,
    0,
  );
  const activePct =
    overview.totalUsers > 0
      ? Math.round((overview.activeUsers24h / overview.totalUsers) * 100)
      : 0;

  const actionQueue: Array<{
    key: string;
    label: string;
    value: string;
    hint: string;
    href: string;
  }> = [];

  if (pendingProductsCount > 0) {
    actionQueue.push({
      key: "products",
      label: "Pending product reviews",
      value: String(pendingProductsCount),
      hint: "Review store submissions →",
      href: "/admin/products-review",
    });
  }
  if (openRefundsCount > 0) {
    actionQueue.push({
      key: "refunds",
      label: "Open refunds due",
      value: String(openRefundsCount),
      hint: "Resolve customer refunds →",
      href: "/admin/refunds",
    });
  }
  if (isRoot && payoutsOverview.pendingGroups.length > 0) {
    actionQueue.push({
      key: "payouts",
      label: "Pending store payouts",
      value: formatKobo(pendingPayoutTotalKobo),
      hint: `Settle ${payoutsOverview.pendingGroups.length} ${payoutsOverview.pendingGroups.length === 1 ? "store" : "stores"} →`,
      href: "/admin/payouts",
    });
  }
  if (isRoot && openStoreRequestsCount > 0) {
    actionQueue.push({
      key: "requests",
      label: "Requested partner stores",
      value: String(openStoreRequestsCount),
      hint: "Review store demand →",
      href: "/admin/stores",
    });
  }

  const shortcutItems: ShortcutModalItem[] = isRoot
    ? [
        {
          href: "/admin/stores",
          title: "Partner Stores",
          description: "Onboard stores, staff logins & store requests",
          badgeText: `${activeStoresCount} live`,
          badgeWarn: openStoreRequestsCount > 0,
        },
        {
          href: "/admin/products-review",
          title: "Product Review",
          description: "Approve or reject store catalogue submissions",
          badgeText: `${pendingProductsCount} pending`,
          badgeWarn: pendingProductsCount > 0,
        },
        {
          href: "/admin/payouts",
          title: "Store Payouts",
          description: "Settle 100% till spend & concierge allowances",
          badgeText: `${payoutsOverview.pendingGroups.length} due`,
          badgeWarn: payoutsOverview.pendingGroups.length > 0,
        },
        {
          href: "/admin/refunds",
          title: "Refunds",
          description: "Process held-item or payment refunds cleanly",
          badgeText: `${openRefundsCount} open`,
          badgeWarn: openRefundsCount > 0,
        },
        {
          href: "/admin/categories",
          title: "Care Categories",
          description: "Curate Gumdrup's approved product taxonomy",
        },
        {
          href: "/admin/team",
          title: "Support Team",
          description: "Invite or disable Gumdrup support staff",
        },
        {
          href: "/admin/settings",
          title: "Settings",
          description: "Service charge %, Personal Shopper & cycle rules",
        },
      ]
    : [
        {
          href: "/admin/products-review",
          title: "Product Review",
          description: "Review and approve store product submissions",
          badgeText: `${pendingProductsCount} pending`,
          badgeWarn: pendingProductsCount > 0,
        },
        {
          href: "/admin/refunds",
          title: "Refunds",
          description: "Handle open customer refund requests",
          badgeText: `${openRefundsCount} open`,
          badgeWarn: openRefundsCount > 0,
        },
      ];

  return (
    <div className={styles.dashboard}>
      <header className={styles.pageHeader}>
        <div className={styles.pageHeaderRow}>
          <div>
            <h1 className={styles.pageTitle}>
              {isRoot ? "Gumdrup Financial & Operations Overview" : "Support Overview"}
            </h1>
            <p className={styles.pageSubtitle}>
              {isRoot
                ? "Live user growth, open care baskets, and immutable per-checkout financial ledger."
                : "Live user activity, open care baskets, product reviews, and refunds."}
            </p>
          </div>
          <OverviewShortcutsModal
            items={shortcutItems}
            attentionCount={actionQueue.length}
          />
        </div>
      </header>

      {/* PRIORITY 1: Users & Baskets KPI Grid */}
      <section className={styles.sectionGroup} aria-label="Users and baskets">
        <h2 className={styles.sectionEyebrow}>Users &amp; Baskets</h2>
        <div className={styles.kpiGrid}>
          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Total users</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {overview.totalUsers.toLocaleString("en-NG")}
            </strong>
            <span className={styles.statMeta}>
              Registered Gumdrup accounts
            </span>
          </article>

          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Active last 24h</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {overview.activeUsers24h.toLocaleString("en-NG")}
            </strong>
            <span className={styles.statMeta}>
              {activePct}% of total users active in 24h
            </span>
          </article>

          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Open baskets</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <path d="M16 10a4 4 0 0 1-8 0" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {overview.openBasketsCount.toLocaleString("en-NG")}
            </strong>
            <span className={styles.statMeta}>
              {isRoot
                ? `${overview.fundedBasketsCount} funded cycles · ${activeStoresCount} live stores`
                : `${completedRedemptionsCount} verified Care Pass sales`}
            </span>
          </article>

          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Sum in open baskets</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
                  <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
                  <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {formatKobo(overview.openBasketsFundedSumKobo)}
            </strong>
            <span className={styles.statMeta}>
              Target value across open baskets:{" "}
              {formatKobo(overview.openBasketsTargetSumKobo)}
            </span>
          </article>
        </div>
      </section>

      {/* PRIORITY 2: Financial Overview (Root Admin) */}
      {isRoot && (
        <section
          className={styles.sectionGroup}
          aria-label="Financial overview"
        >
          <h2 className={styles.sectionEyebrow}>
            Financial Overview (Per-Checkout Snapshots)
          </h2>
          <div className={styles.kpiGrid}>
            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Paid amount (Bachs)</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="2" y="5" width="20" height="14" rx="2" />
                    <line x1="2" y1="10" x2="22" y2="10" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatKobo(overview.grossPaidKobo)}
              </strong>
              <span className={styles.statMeta}>
                Across {overview.paidOrdersCount} paid{" "}
                {overview.paidOrdersCount === 1 ? "checkout" : "checkouts"} ·
                Avg {formatKobo(overview.avgGrossPerBasketKobo)} / basket
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Actual product cost</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
                    <path d="m3.3 7 8.7 5 8.7-5" />
                    <path d="M12 22V12" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatKobo(overview.actualProductCostKobo)}
              </strong>
              <span className={styles.statMeta}>
                100% Care Credits · {completedRedemptionsCount} in-store sales ·{" "}
                {formatKobo(overview.personalShopperStoreCostKobo)} concierge
                payouts
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Processor charges</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
                    <path d="M8 7h8" />
                    <path d="M8 11h8" />
                    <path d="M8 15h5" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatKobo(overview.processorChargeKobo)}
              </strong>
              <span className={styles.statMeta}>
                Net settled by Bachs: {formatKobo(overview.netSettledKobo)}
              </span>
            </article>

            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Net profit &amp; / basket</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
                    <polyline points="16 7 22 7 22 13" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatSignedKobo(overview.netProfitKobo)}
              </strong>
              <span className={styles.statMeta}>
                <strong>
                  {formatSignedKobo(overview.avgProfitPerBasketKobo)} / basket
                </strong>{" "}
                · {formatKobo(overview.serviceFeeCapturedKobo)} checkout fees
              </span>
            </article>
          </div>
        </section>
      )}

      {/* PRIORITY 3: Store & Operations Metrics */}
      <section
        className={styles.sectionGroup}
        aria-label="Store and operations metrics"
      >
        <h2 className={styles.sectionEyebrow}>Stores &amp; Operations</h2>
        <div className={styles.kpiGrid}>
          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Active partner stores</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7" />
                  <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                  <path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4" />
                  <path d="M2 7h20" />
                  <path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>{activeStoresCount}</strong>
            <span className={styles.statMeta}>
              {openStoreRequestsCount} open store{" "}
              {openStoreRequestsCount === 1 ? "request" : "requests"}
            </span>
          </article>

          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Verified Care Pass sales</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {completedRedemptionsCount}
            </strong>
            <span className={styles.statMeta}>
              PIN-verified in-store redemptions
            </span>
          </article>

          <article className={styles.kpiCard}>
            <div className={styles.kpiCardHead}>
              <span className={styles.kpiLabel}>Personal Shopper orders</span>
              <span className={styles.kpiIconBox} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
                  <path d="M15 18H9" />
                  <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
                  <circle cx="17" cy="18" r="2" />
                  <circle cx="7" cy="18" r="2" />
                </svg>
              </span>
            </div>
            <strong className={styles.kpiValue}>
              {openPersonalShopperCount + activePersonalShopperCount}
            </strong>
            <span className={styles.statMeta}>
              {openPersonalShopperCount} unclaimed ·{" "}
              {activePersonalShopperCount} in progress
            </span>
          </article>

          {isRoot ? (
            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Pending store payouts</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="12" y1="2" x2="12" y2="22" />
                    <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {formatKobo(pendingPayoutTotalKobo)}
              </strong>
              <span className={styles.statMeta}>
                {formatKobo(settledPayoutTotalKobo)} settled across{" "}
                {payoutsOverview.settledPayouts.length}{" "}
                {payoutsOverview.settledPayouts.length === 1
                  ? "batch"
                  : "batches"}
              </span>
            </article>
          ) : (
            <article className={styles.kpiCard}>
              <div className={styles.kpiCardHead}>
                <span className={styles.kpiLabel}>Open support queue</span>
                <span className={styles.kpiIconBox} aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                </span>
              </div>
              <strong className={styles.kpiValue}>
                {pendingProductsCount + openRefundsCount}
              </strong>
              <span className={styles.statMeta}>
                {pendingProductsCount} reviews · {openRefundsCount} refunds
              </span>
            </article>
          )}
        </div>
      </section>

      {/* PRIORITY 4: Action Needed + Pending Store Payouts */}
      <section className={styles.actionStrip} aria-label="Action needed">
        <div className={styles.actionStripHead}>
          <h2 className={styles.actionStripTitle}>Action needed</h2>
          <span className={styles.liveTag}>
            {actionQueue.length === 0
              ? "All clear"
              : `${actionQueue.length} ${actionQueue.length === 1 ? "queue" : "queues"}`}
          </span>
        </div>

        {actionQueue.length === 0 ? (
          <p className={styles.allClearText}>
            All queues are clear right now — no pending product approvals, open
            refunds, or unsettled payouts.
          </p>
        ) : (
          <div className={styles.actionItems}>
            {actionQueue.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                className={styles.actionCard}
              >
                <span className={styles.actionLabel}>{item.label}</span>
                <strong className={styles.actionValue}>{item.value}</strong>
                <span className={styles.actionHint}>{item.hint}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {isRoot && (
        <section className={styles.panelCard}>
          <div className={styles.sectionHeaderRow}>
            <div>
              <h2 className={styles.sectionHeading}>
                Stores awaiting payout ({payoutsOverview.pendingGroups.length})
              </h2>
              <p className={styles.sectionSubtext}>
                {formatKobo(pendingPayoutTotalKobo)} pending ·{" "}
                {formatKobo(settledPayoutTotalKobo)} settled across{" "}
                {payoutsOverview.settledPayouts.length}{" "}
                {payoutsOverview.settledPayouts.length === 1
                  ? "batch"
                  : "batches"}{" "}
                · {openPersonalShopperCount + activePersonalShopperCount} active
                Personal Shopper{" "}
                {openPersonalShopperCount + activePersonalShopperCount === 1
                  ? "order"
                  : "orders"}
              </p>
            </div>
            <Link href="/admin/payouts" className={styles.inlineLink}>
              Open payouts →
            </Link>
          </div>

          {payoutsOverview.pendingGroups.length === 0 ? (
            <p className={styles.emptyNote}>
              Every store with completed Care Pass sales or Personal Shopper
              deliveries is settled.
            </p>
          ) : (
            <>
              <div className={styles.mobileRowList}>
                {payoutsOverview.pendingGroups.slice(0, 6).map((group) => (
                  <div key={group.storeId} className={styles.mobileRowCard}>
                    <div className={styles.mobileRowTop}>
                      <strong>{group.storeName}</strong>
                      <strong>{formatKobo(group.pendingTotalKobo)}</strong>
                    </div>
                    <span className={styles.statMeta}>
                      {group.pendingCount} sales · {group.pendingDeliveryCount}{" "}
                      deliveries · {group.bankName} ••••{group.bankLast4}
                    </span>
                  </div>
                ))}
              </div>

              <div className={styles.desktopTableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Partner store</th>
                      <th>Activity</th>
                      <th>Bank</th>
                      <th className={styles.numCell}>Amount due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payoutsOverview.pendingGroups.slice(0, 6).map((group) => (
                      <tr key={group.storeId}>
                        <td>
                          <strong>{group.storeName}</strong>
                        </td>
                        <td>
                          {group.pendingCount}{" "}
                          {group.pendingCount === 1 ? "sale" : "sales"}
                          {group.pendingDeliveryCount > 0
                            ? ` · ${group.pendingDeliveryCount} ${group.pendingDeliveryCount === 1 ? "delivery" : "deliveries"}`
                            : ""}
                        </td>
                        <td>
                          {group.bankName} ••••{group.bankLast4}
                        </td>
                        <td className={styles.numCell}>
                          <strong>{formatKobo(group.pendingTotalKobo)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
