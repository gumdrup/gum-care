import { forbidden, notFound, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getFulfilmentPackageDetail } from "@/lib/fulfilment/service";
import { FulfilmentError, listVendorsForActor } from "@/lib/fulfilment/vendors";
import { PackageDetailClient } from "./PackageDetailClient";

export const dynamic = "force-dynamic";

export default async function AdminPackageDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect(`/auth/signin?callbackUrl=/admin/packages/${encodeURIComponent(id)}`);
  }
  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  let detail;
  try {
    detail = await getFulfilmentPackageDetail(actor, id);
  } catch (error) {
    if (error instanceof FulfilmentError) {
      if (error.status === 404) notFound();
      if (error.status === 403) forbidden();
    }
    throw error;
  }

  const allVendors = await listVendorsForActor(actor);
  const matchingVendors = allVendors.filter(
    (v) => v.active && v.citySlug === detail.citySlug,
  );

  return (
    <PackageDetailClient
      initialPackage={detail}
      vendors={matchingVendors}
      actorRole={actor.role}
    />
  );
}
