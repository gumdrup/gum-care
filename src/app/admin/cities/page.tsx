import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listCitiesWithWaitlistCounts } from "@/lib/fulfilment/cities-admin";
import { CitiesClient } from "./CitiesClient";

export const dynamic = "force-dynamic";

export default async function AdminCitiesPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/cities");
  }
  if (actor.role !== "root") {
    forbidden();
  }

  const cities = await listCitiesWithWaitlistCounts();
  return <CitiesClient initialCities={cities} />;
}
