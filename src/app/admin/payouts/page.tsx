import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/guard";
import { listAllStorePayoutsForAdmin } from "@/lib/care-pass/payouts";
import { PayoutsClient } from "./PayoutsClient";
import styles from "@/app/admin/stores/stores.module.css";

export const dynamic = "force-dynamic";

export default async function AdminStorePayoutsPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch {
    redirect("/admin");
  }

  const { pendingGroups, settledPayouts } = await listAllStorePayoutsForAdmin();

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Store Payouts</h1>
        <p className={styles.subtitle}>
          Partner stores keep 100% of verified Care Pass till spend (0%
          commission) plus Personal Shopper concierge and distance-tiered
          delivery allowances.
        </p>
      </header>
      <PayoutsClient
        initialPendingGroups={pendingGroups}
        initialSettledPayouts={settledPayouts}
      />
    </div>
  );
}
