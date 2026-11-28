import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/guard";
import { listAllStorePayoutsForAdmin } from "@/lib/care-pass/payouts";
import { PayoutsClient } from "./PayoutsClient";

export const dynamic = "force-dynamic";

export default async function AdminStorePayoutsPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch {
    redirect("/admin");
  }

  const { pendingGroups, settledPayouts } = await listAllStorePayoutsForAdmin();

  return (
    <>
      <h1
        style={{
          margin: "0 0 8px",
          fontSize: "1.65rem",
          fontWeight: 600,
        }}
      >
        Store Payouts
      </h1>
      <PayoutsClient
        initialPendingGroups={pendingGroups}
        initialSettledPayouts={settledPayouts}
      />
    </>
  );
}
