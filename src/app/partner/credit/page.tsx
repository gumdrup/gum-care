import { redirect } from "next/navigation";
import { getPartnerStoreLedger } from "@/lib/reconciliation/service";
import { resolvePartnerPageStaff } from "../resolve-staff";
import { PartnerCreditClient } from "./PartnerCreditClient";

export const dynamic = "force-dynamic";

export default async function PartnerCreditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawStoreId = Array.isArray(params.storeId) ? params.storeId[0] : params.storeId;
  const staff = await resolvePartnerPageStaff({ callbackPath: "/partner/credit", requestedStoreId: rawStoreId });
  if (!staff) return null;
  if (!staff.isManager) redirect("/partner/redeem");

  const ledger = await getPartnerStoreLedger(staff.activeStore.id);
  if (!ledger) redirect("/partner/redeem");
  return <PartnerCreditClient ledger={ledger} />;
}
