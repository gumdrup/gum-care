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

  return (
    <div className={styles.dashboard}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>
          {actor.role === "root" ? "Gumdrup Operations Overview" : "Support Overview"}
        </h1>
        <p className={styles.pageSubtitle}>
          Live Care Credits, Partner Store reviews, Personal Shopper orders, and
          store payouts.
        </p>
      </header>

      <section className={styles.kpiGrid} aria-label="Operations metrics">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Pending product reviews</span>
          <strong className={styles.kpiValue}>{pendingProductsCount}</strong>
          <Link href="/admin/products-review" className={styles.inlineLink}>
            Review submissions →
          </Link>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Open refunds</span>
          <strong className={styles.kpiValue}>{openRefundsCount}</strong>
          <Link href="/admin/refunds" className={styles.inlineLink}>
            Manage refunds →
          </Link>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Personal Shopper orders</span>
          <strong className={styles.kpiValue}>
            {openPersonalShopperCount + activePersonalShopperCount}
          </strong>
          <span className={styles.sectionSubtext}>
            {openPersonalShopperCount} unclaimed · {activePersonalShopperCount}{" "}
            in progress
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Verified Care Pass redemptions</span>
          <strong className={styles.kpiValue}>{completedRedemptionsCount}</strong>
          <span className={styles.sectionSubtext}>
            Across {activeStoresCount} active partner{" "}
            {activeStoresCount === 1 ? "store" : "stores"}
          </span>
        </article>

        {actor.role === "root" && (
          <>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Pending store payouts</span>
              <strong className={styles.kpiValue}>
                {formatKobo(pendingPayoutTotalKobo)}
              </strong>
              <Link href="/admin/payouts" className={styles.inlineLink}>
                Settle {payoutsOverview.pendingGroups.length}{" "}
                {payoutsOverview.pendingGroups.length === 1 ? "store" : "stores"}{" "}
                →
              </Link>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Open store requests</span>
              <strong className={styles.kpiValue}>{openStoreRequestsCount}</strong>
              <Link href="/admin/stores" className={styles.inlineLink}>
                Onboard partner stores →
              </Link>
            </article>
          </>
        )}
      </section>

      {actor.role === "root" && (
        <section className={styles.panelCard}>
          <h2 className={styles.sectionHeading}>Quick actions</h2>
          <div className={styles.actionGrid}>
            <Link href="/admin/stores" className={styles.actionCard}>
              <strong>Partner Stores</strong>
              <span>Onboard stores, manage staff emails &amp; store requests</span>
            </Link>
            <Link href="/admin/categories" className={styles.actionCard}>
              <strong>Care Categories</strong>
              <span>Curate Gumdrup&apos;s category taxonomy</span>
            </Link>
            <Link href="/admin/products-review" className={styles.actionCard}>
              <strong>Product Review</strong>
              <span>Approve or reject partner store product submissions</span>
            </Link>
            <Link href="/admin/payouts" className={styles.actionCard}>
              <strong>Store Payouts</strong>
              <span>Pay 100% till spend + concierge &amp; delivery allowances</span>
            </Link>
            <Link href="/admin/team" className={styles.actionCard}>
              <strong>Support Team</strong>
              <span>Invite or disable Gumdrup support staff</span>
            </Link>
            <Link href="/admin/settings" className={styles.actionCard}>
              <strong>Settings</strong>
              <span>Service fee %, Personal Shopper fees &amp; cycle rules</span>
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
