import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth/config";
import { isAuthorizationError } from "@/lib/auth/guard";
import { listStorePayoutOverviewForStore } from "@/lib/care-pass/payouts";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";
import { listPartnerDeliveriesForStore } from "@/lib/personal-shopper/service";
import { getSettings } from "@/lib/settings/service";
import { listActiveCareCategories } from "@/lib/stores/categories";
import {
  effectiveStoreSlotLimit,
  listStoreProductsForStore,
} from "@/lib/stores/products";
import {
  PartnerPortalClient,
  type PartnerTabKey,
} from "./PartnerPortalClient";
import styles from "./partner.module.css";

export const dynamic = "force-dynamic";

export default async function PartnerPortalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const rawStoreId = Array.isArray(params.storeId)
    ? params.storeId[0]
    : params.storeId;
  const rawPass = Array.isArray(params.pass) ? params.pass[0] : params.pass;

  let staff;
  try {
    staff = await requirePartnerStoreStaff(rawStoreId);
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 401) {
      const callbackPath = rawPass
        ? `/partner?pass=${encodeURIComponent(rawPass)}`
        : "/partner";
      redirect(`/auth/signin?callbackUrl=${encodeURIComponent(callbackPath)}`);
    }
    return (
      <div className={styles.shell}>
        <main className={styles.main}>
          <section className={styles.card}>
            <span className={styles.kicker}>Partner Store Portal</span>
            <h1 className={styles.title}>Partner access required</h1>
            <p className={styles.subtitle}>
              This account is not listed as an authorised manager or staff email
              for an active Gumdrup partner store. Ask your store manager or
              Gumdrup Root Admin to add your email.
            </p>
            <div className={styles.actions}>
              <Link href="/" className={styles.secondaryBtn}>
                Back to Gumdrup
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  const [settings, categories, products, payoutOverview, initialDeliveries] =
    await Promise.all([
      getSettings(),
      listActiveCareCategories(),
      listStoreProductsForStore(staff.activeStore.id),
      staff.isManager
        ? listStorePayoutOverviewForStore(staff.activeStore.id)
        : Promise.resolve(null),
      listPartnerDeliveriesForStore(staff.activeStore.id),
    ]);

  const slotLimit = effectiveStoreSlotLimit(
    { maxProductSlotsOverride: staff.activeStore.maxProductSlotsOverride },
    settings,
  );

  const initialTab: PartnerTabKey =
    rawTab === "products" ||
    rawTab === "redeem" ||
    rawTab === "deliveries" ||
    (rawTab === "payouts" && staff.isManager)
      ? rawTab
      : "redeem";

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <PartnerPortalClient
      initialTab={initialTab}
      initialPassParam={rawPass ?? null}
      actorEmail={staff.actor.email}
      isRootAdmin={staff.actor.role === "root"}
      isManager={staff.isManager}
      stores={staff.stores}
      activeStore={staff.activeStore}
      slotLimit={slotLimit}
      categories={categories}
      initialProducts={products}
      initialPayoutOverview={payoutOverview}
      initialDeliveries={initialDeliveries}
      signOutAction={handleSignOut}
    />
  );
}
