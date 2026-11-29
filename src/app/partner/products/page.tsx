import { getSettings } from "@/lib/settings/service";
import { listActiveCareCategories } from "@/lib/stores/categories";
import {
  effectiveStoreSlotLimit,
  listStoreProductsForStore,
} from "@/lib/stores/products";
import { resolvePartnerPageStaff } from "../resolve-staff";
import { PartnerProductsClient } from "./PartnerProductsClient";

export const dynamic = "force-dynamic";

export default async function PartnerProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawStoreId = Array.isArray(params.storeId)
    ? params.storeId[0]
    : params.storeId;

  const staff = await resolvePartnerPageStaff({
    callbackPath: "/partner/products",
    requestedStoreId: rawStoreId,
  });
  if (!staff) return null;

  const [settings, categories, products] = await Promise.all([
    getSettings(),
    listActiveCareCategories(),
    listStoreProductsForStore(staff.activeStore.id),
  ]);

  const slotLimit = effectiveStoreSlotLimit(
    { maxProductSlotsOverride: staff.activeStore.maxProductSlotsOverride },
    settings,
  );

  return (
    <PartnerProductsClient
      storeId={staff.activeStore.id}
      isManager={staff.isManager}
      slotLimit={slotLimit}
      categories={categories}
      initialProducts={products}
    />
  );
}
