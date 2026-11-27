import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listCatalogueProducts } from "@/lib/catalogue/service";
import { listVendorsForActor } from "@/lib/fulfilment/vendors";
import { listOpenCities, slugifyCityName } from "@/lib/location/cities";
import { VendorsClient } from "./VendorsClient";

export const dynamic = "force-dynamic";

export default async function AdminVendorsPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/vendors");
  }
  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  const [vendors, catalogue, openCities] = await Promise.all([
    listVendorsForActor(actor),
    listCatalogueProducts(),
    listOpenCities(),
  ]);

  const allowedCities =
    actor.role === "root"
      ? openCities.map((c) => ({ name: c.name, slug: c.slug }))
      : openCities
          .filter((c) =>
            actor.assignedCities
              .map((a) => slugifyCityName(a))
              .includes(c.slug),
          )
          .map((c) => ({ name: c.name, slug: c.slug }));

  return (
    <VendorsClient
      initialVendors={vendors}
      catalogue={catalogue.filter((p) => p.active)}
      allowedCities={allowedCities}
    />
  );
}
