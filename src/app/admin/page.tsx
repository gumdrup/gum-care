import Link from "next/link";
import { forbidden } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listAllStorePayoutsForAdmin } from "@/lib/care-pass/payouts";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";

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
    activeStoresCount,
    openStoreRequestsCount,
    pendingProductsCount,
    openPersonalShopperCount,
    activePersonalShopperCount,
    openRefundsCount,
    completedRedemptionsCount,
    payoutsOverview,
  ] = await Promise.all([
    partnerStores.countDocuments({ active: true }),
    storeRequests.countDocuments({ status: "open" }),
    storeProducts.countDocuments({ active: true, approvalStatus: "pending" }),
    personalShopperOrders.countDocuments({ status: "open" }),
    personalShopperOrders.countDocuments({
      status: { $in: ["claimed", "shopping", "out_for_delivery"] },
    }),
    refundDues.countDocuments({ status: "due" }),
    carePassRedemptions.countDocuments({ status: "completed" }),
    actor.role === "root"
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
  if (actor.role === "root" && payoutsOverview.pendingGroups.length > 0) {
    actionQueue.push({
      key: "payouts",
      label: "Pending store payouts",
      value: formatKobo(pendingPayoutTotalKobo),
      hint: `Settle ${payoutsOverview.pendingGroups.length} ${payoutsOverview.pendingGroups.length === 1 ? "store" : "stores"} →`,
      href: "/admin/payouts",
    });
  }
  if (actor.role === "root" && openStoreRequestsCount > 0) {
    actionQueue.push({
      key: "requests",
      label: "Requested partner stores",
      value: String(openStoreRequestsCount),
      hint: "Review store demand →",
      href: "/admin/stores",
    });
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>
          {actor.role === "root"
            ? "Gumdrup Operations Overview"
            : "Support Overview"}
        </h1>
        <p className={styles.pageSubtitle}>
          Live Care Credits redemptions, Partner Store reviews, Personal Shopper
          deliveries, and store settlements.
        </p>
      </header>

      {/* Action Needed Strip */}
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
              <Link key={item.key} href={item.href} className={styles.actionCard}>
                <span className={styles.actionLabel}>{item.label}</span>
                <strong className={styles.actionValue}>{item.value}</strong>
                <span className={styles.actionHint}>{item.hint}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Primary KPI Grid */}
      <section className={styles.kpiGrid} aria-label="Operations metrics">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Active partner stores</span>
          <strong className={styles.kpiValue}>{activeStoresCount}</strong>
          <span className={styles.statMeta}>
            {openStoreRequestsCount} open store{" "}
            {openStoreRequestsCount === 1 ? "request" : "requests"}
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Verified Care Pass sales</span>
          <strong className={styles.kpiValue}>{completedRedemptionsCount}</strong>
          <span className={styles.statMeta}>
            PIN-verified in-store redemptions
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Personal Shopper orders</span>
          <strong className={styles.kpiValue}>
            {openPersonalShopperCount + activePersonalShopperCount}
          </strong>
          <span className={styles.statMeta}>
            {openPersonalShopperCount} unclaimed · {activePersonalShopperCount}{" "}
            in progress
          </span>
        </article>

        {actor.role === "root" ? (
          <article className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Pending store payouts</span>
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
            <span className={styles.kpiLabel}>Open support items</span>
            <strong className={styles.kpiValue}>
              {pendingProductsCount + openRefundsCount}
            </strong>
            <span className={styles.statMeta}>
              {pendingProductsCount} reviews · {openRefundsCount} refunds
            </span>
          </article>
        )}
      </section>

      {/* Structured Operations Split */}
      {actor.role === "root" ? (
        <div className={styles.overviewSplit}>
          {/* Pending Store Payouts Table */}
          <section className={styles.panelCard}>
            <div className={styles.sectionHeaderRow}>
              <div>
                <h2 className={styles.sectionHeading}>
                  Stores awaiting payout
                </h2>
                <p className={styles.sectionSubtext}>
                  100% till spend + Personal Shopper concierge &amp; delivery
                  allowances.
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
                        {group.pendingCount} sales ·{" "}
                        {group.pendingDeliveryCount} deliveries ·{" "}
                        {group.bankName} ••••{group.bankLast4}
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

          {/* Quick Actions Grid */}
          <section className={styles.panelCard}>
            <div>
              <h2 className={styles.sectionHeading}>Operations shortcuts</h2>
              <p className={styles.sectionSubtext}>
                Jump straight to partner management, reviews, and platform rules.
              </p>
            </div>
            <div className={styles.actionGrid}>
              <Link href="/admin/stores" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Partner Stores</span>
                  <span
                    className={
                      openStoreRequestsCount > 0
                        ? styles.countPillWarn
                        : styles.countPill
                    }
                  >
                    {activeStoresCount} live
                  </span>
                </div>
                <span className={styles.quickCardDesc}>
                  Onboard stores, staff logins &amp; location requests
                </span>
              </Link>

              <Link href="/admin/products-review" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Product Review</span>
                  <span
                    className={
                      pendingProductsCount > 0
                        ? styles.countPillWarn
                        : styles.countPill
                    }
                  >
                    {pendingProductsCount} pending
                  </span>
                </div>
                <span className={styles.quickCardDesc}>
                  Approve or reject store catalogue submissions
                </span>
              </Link>

              <Link href="/admin/payouts" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Store Payouts</span>
                  <span
                    className={
                      payoutsOverview.pendingGroups.length > 0
                        ? styles.countPillWarn
                        : styles.countPill
                    }
                  >
                    {payoutsOverview.pendingGroups.length} due
                  </span>
                </div>
                <span className={styles.quickCardDesc}>
                  Settle 100% till spend &amp; concierge allowances
                </span>
              </Link>

              <Link href="/admin/refunds" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Refunds</span>
                  <span
                    className={
                      openRefundsCount > 0
                        ? styles.countPillWarn
                        : styles.countPill
                    }
                  >
                    {openRefundsCount} open
                  </span>
                </div>
                <span className={styles.quickCardDesc}>
                  Process held-item or gateway refunds cleanly
                </span>
              </Link>

              <Link href="/admin/categories" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Care Categories</span>
                </div>
                <span className={styles.quickCardDesc}>
                  Curate Gumdrup&apos;s approved product taxonomy
                </span>
              </Link>

              <Link href="/admin/team" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Support Team</span>
                </div>
                <span className={styles.quickCardDesc}>
                  Invite or disable Gumdrup support staff
                </span>
              </Link>

              <Link href="/admin/settings" className={styles.quickCard}>
                <div className={styles.quickCardTop}>
                  <span className={styles.quickCardTitle}>Settings</span>
                </div>
                <span className={styles.quickCardDesc}>
                  Service charge %, Personal Shopper &amp; cycle rules
                </span>
              </Link>
            </div>
          </section>
        </div>
      ) : (
        <section className={styles.panelCard}>
          <h2 className={styles.sectionHeading}>Support shortcuts</h2>
          <div className={styles.actionGrid}>
            <Link href="/admin/products-review" className={styles.quickCard}>
              <div className={styles.quickCardTop}>
                <span className={styles.quickCardTitle}>Product Review</span>
                <span
                  className={
                    pendingProductsCount > 0
                      ? styles.countPillWarn
                      : styles.countPill
                  }
                >
                  {pendingProductsCount} pending
                </span>
              </div>
              <span className={styles.quickCardDesc}>
                Review and approve store product submissions
              </span>
            </Link>
            <Link href="/admin/refunds" className={styles.quickCard}>
              <div className={styles.quickCardTop}>
                <span className={styles.quickCardTitle}>Refunds</span>
                <span
                  className={
                    openRefundsCount > 0
                      ? styles.countPillWarn
                      : styles.countPill
                  }
                >
                  {openRefundsCount} open
                </span>
              </div>
              <span className={styles.quickCardDesc}>
                Handle open customer refund requests
              </span>
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
