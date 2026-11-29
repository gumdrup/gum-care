import { redirect } from "next/navigation";
import { listStorePayoutOverviewForStore } from "@/lib/care-pass/payouts";
import { resolvePartnerPageStaff } from "../resolve-staff";
import { PartnerPayoutsClient } from "./PartnerPayoutsClient";

export const dynamic = "force-dynamic";

export default async function PartnerPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawStoreId = Array.isArray(params.storeId)
    ? params.storeId[0]
    : params.storeId;

  const staff = await resolvePartnerPageStaff({
    callbackPath: "/partner/payouts",
    requestedStoreId: rawStoreId,
  });
  if (!staff) return null;

  if (!staff.isManager) {
    redirect("/partner");
  }

  const overview = await listStorePayoutOverviewForStore(staff.activeStore.id);
  return <PartnerPayoutsClient overview={overview} />;
}
