import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listRootVendorPayables } from "@/lib/fulfilment/service";
import { PayablesClient } from "./PayablesClient";

export const dynamic = "force-dynamic";

export default async function AdminPayablesPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/payables");
  }
  if (actor.role !== "root") {
    forbidden();
  }

  const groups = await listRootVendorPayables(actor);
  return <PayablesClient initialGroups={groups} />;
}
