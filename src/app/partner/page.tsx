import { redirect } from "next/navigation";
import { CashierRedeemClient } from "./CashierRedeemClient";
import { resolvePartnerPageStaff } from "./resolve-staff";

export const dynamic = "force-dynamic";

const LEGACY_TAB_ROUTES: Record<string, string> = {
  deliveries: "/partner/deliveries",
  products: "/partner/products",
  payouts: "/partner/credit",
  credit: "/partner/credit",
};

export default async function PartnerPortalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const rawStoreId = Array.isArray(params.storeId)
    ? params.storeId[0]
    : params.storeId;
  const rawPass = Array.isArray(params.pass) ? params.pass[0] : params.pass;

  if (rawTab && LEGACY_TAB_ROUTES[rawTab]) {
    const suffix = rawStoreId
      ? `?storeId=${encodeURIComponent(rawStoreId)}`
      : "";
    redirect(`${LEGACY_TAB_ROUTES[rawTab]}${suffix}`);
  }

  const callbackPath = rawPass
    ? `/partner?pass=${encodeURIComponent(rawPass)}`
    : "/partner/redeem";
  const staff = await resolvePartnerPageStaff({
    callbackPath,
    requestedStoreId: rawStoreId,
  });
  if (!staff) return null;

  return (
    <CashierRedeemClient
      storeId={staff.activeStore.id}
      initialPassParam={rawPass ?? null}
    />
  );
}
