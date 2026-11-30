import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/guard";
import { listPendingRiderAdjustmentsForAdmin } from "@/lib/personal-shopper/service";
import { listStoreReconciliation } from "@/lib/reconciliation/service";
import { PayoutsClient } from "./PayoutsClient";
import styles from "@/app/admin/stores/stores.module.css";

export const dynamic = "force-dynamic";

/** Read-only reconciliation. There are no payouts to create or approve: stores are paid at payment. */
export default async function AdminReconciliationPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch {
    redirect("/admin");
  }

  const [stores, pendingAdjustments] = await Promise.all([
    listStoreReconciliation(),
    listPendingRiderAdjustmentsForAdmin(),
  ]);

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Reconciliation</h1>
        <p className={styles.subtitle}>
          Every store share is split to the store&apos;s subaccount when a friend pays, so there
          is nothing to pay out. Per store: gifts settled, credit redeemed, and credit still owed
          to customers, with provider references.
        </p>
      </header>
      <PayoutsClient stores={stores} initialPendingAdjustments={pendingAdjustments} />
    </div>
  );
}
