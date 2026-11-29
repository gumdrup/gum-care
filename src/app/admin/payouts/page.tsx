import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/guard";
import { listAllStorePayoutsForAdmin } from "@/lib/care-pass/payouts";
import { listPendingRiderAdjustmentsForAdmin } from "@/lib/personal-shopper/service";
import { PayoutsClient } from "./PayoutsClient";
import styles from "@/app/admin/stores/stores.module.css";

export const dynamic = "force-dynamic";

export default async function AdminStorePayoutsPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch {
    redirect("/admin");
  }

  const [{ pendingGroups, settledPayouts }, pendingAdjustments] =
    await Promise.all([
      listAllStorePayoutsForAdmin(),
      listPendingRiderAdjustmentsForAdmin(),
    ]);

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Store Payouts</h1>
        <p className={styles.subtitle}>
          100% of verified Care Pass till spend plus store concierge, delivery
          allowances, and approved rider fare adjustments.
        </p>
      </header>
      <PayoutsClient
        initialPendingGroups={pendingGroups}
        initialSettledPayouts={settledPayouts}
        initialPendingAdjustments={pendingAdjustments}
      />
    </div>
  );
}
