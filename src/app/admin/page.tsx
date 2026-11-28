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

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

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

      {/* PRIORITY 3: Per-Checkout Financial Ledger Table (Root Admin) */}
      {isRoot && (
        <section className={styles.panelCard}>
          <div className={styles.sectionHeaderRow}>
            <div>
              <h2 className={styles.sectionHeading}>
                Recent checkout financial ledger
              </h2>
              <p className={styles.sectionSubtext}>
                Exact fee, Bachs paid amount, processor charge, and product cost
                snapshotted on each order — unaffected by future setting edits.
              </p>
            </div>
            <span className={styles.countPill}>
              Last {overview.recentLedgerRows.length} paid checkouts
            </span>
          </div>

          {overview.recentLedgerRows.length === 0 ? (
            <p className={styles.emptyNote}>
              No paid checkouts recorded yet. Financial breakdowns appear here
              automatically on settlement.
            </p>
          ) : (
            <>
              <div className={styles.mobileRowList}>
                {overview.recentLedgerRows.map((row) => (
                  <div key={row.reference} className={styles.mobileRowCard}>
                    <div className={styles.mobileRowTop}>
                      <strong>{row.recipientName}</strong>
                      <span
                        className={
                          row.netProfitKobo >= 0
                            ? styles.profitPositive
                            : styles.profitAttention
                        }
                      >
                        {formatSignedKobo(row.netProfitKobo)} profit
                      </span>
                    </div>
                    <span className={styles.monoRef}>
                      {row.reference} · {formatShortDate(row.paidAt)}
                    </span>
                    <span className={styles.statMeta}>
                      Paid: {formatKobo(row.paidAmountKobo)} · Product cost:{" "}
                      {formatKobo(row.actualProductCostKobo)} · Fee:{" "}
                      {formatKobo(row.serviceFeeKobo)}
                      {row.serviceFeePercentSnapshot !== null
                        ? ` (${row.serviceFeePercentSnapshot}%)`
                        : ""}{" "}
                      · Processor: {formatKobo(row.processorChargeKobo)}
                    </span>
                  </div>
                ))}
              </div>

              <div className={styles.desktopTableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Checkout</th>
                      <th>Date</th>
                      <th className={styles.numCell}>Paid (Bachs)</th>
                      <th className={styles.numCell}>Product cost</th>
                      <th className={styles.numCell}>Checkout fee</th>
                      <th className={styles.numCell}>Processor fee</th>
                      <th className={styles.numCell}>Net profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentLedgerRows.map((row) => (
                      <tr key={row.reference}>
                        <td>
                          <strong>{row.recipientName}</strong>
                          <div className={styles.monoRef}>
                            {row.reference} ·{" "}
                            {row.payerType === "owner" ? "Self-buy" : "Gift"}
                          </div>
                        </td>
                        <td>{formatShortDate(row.paidAt)}</td>
                        <td className={styles.numCell}>
                          <strong>{formatKobo(row.paidAmountKobo)}</strong>
                        </td>
                        <td className={styles.numCell}>
                          {formatKobo(row.actualProductCostKobo)}
                        </td>
                        <td className={styles.numCell}>
                          {formatKobo(row.serviceFeeKobo)}
                          {row.serviceFeePercentSnapshot !== null && (
                            <span className={styles.feeTag}>
                              {row.serviceFeePercentSnapshot}%
                            </span>
                          )}
                        </td>
                        <td className={styles.numCell}>
                          {formatKobo(row.processorChargeKobo)}
                        </td>
                        <td className={styles.numCell}>
                          <span
                            className={
                              row.netProfitKobo >= 0
                                ? styles.profitPositive
                                : styles.profitAttention
                            }
                          >
                            {formatSignedKobo(row.netProfitKobo)}
                          </span>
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
