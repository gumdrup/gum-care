import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listFulfilmentPackages } from "@/lib/fulfilment/service";
import { PackagesQueueClient } from "./PackagesQueueClient";

export const dynamic = "force-dynamic";

export default async function AdminPackagesPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/packages");
  }
  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  const packages = await listFulfilmentPackages(actor);
  return <PackagesQueueClient initialPackages={packages} actorRole={actor.role} />;
}
