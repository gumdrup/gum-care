import { listPartnerDeliveriesForStore } from "@/lib/personal-shopper/service";
import { resolvePartnerPageStaff } from "../resolve-staff";
import { DeliveriesRouteClient } from "./DeliveriesRouteClient";

export const dynamic = "force-dynamic";

export default async function PartnerDeliveriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawStoreId = Array.isArray(params.storeId)
    ? params.storeId[0]
    : params.storeId;

  const staff = await resolvePartnerPageStaff({
    callbackPath: "/partner/deliveries",
    requestedStoreId: rawStoreId,
  });
  if (!staff) return null;

  const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);

  return (
    <DeliveriesRouteClient
      storeId={staff.activeStore.id}
      initialDeliveries={deliveries}
    />
  );
}
