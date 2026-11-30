import { redirect } from "next/navigation";
import { isAuthorizationError } from "@/lib/auth/guard";
import { requirePartnerStoreSetupAccess } from "@/lib/partner/auth";
import { getPaymentProvider, type BankOption } from "@/lib/payments";
import { SetupClient } from "./SetupClient";

export const dynamic = "force-dynamic";

export default async function PartnerSetupPage() {
  let setup;
  try {
    setup = await requirePartnerStoreSetupAccess();
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 401) {
      redirect(`/auth/signin?callbackUrl=${encodeURIComponent("/partner/setup")}`);
    }
    return null;
  }
  const { store } = setup;

  let banks: BankOption[] = [];
  try {
    banks = await getPaymentProvider().listBanks();
  } catch {
    banks = [];
  }

  const coords = store.location?.coordinates ?? null;
  return (
    <SetupClient
      storeId={store._id!.toHexString()}
      storeName={store.name}
      status={store.status}
      banks={banks}
      current={{
        formattedAddress: store.formattedAddress,
        placeId: store.placeId ?? null,
        area: store.area,
        city: store.city,
        lat: coords ? coords[1] : null,
        lng: coords ? coords[0] : null,
        phone: store.phone,
        whatsappPhone: store.whatsappPhone,
        bankName: store.bankName,
        bankLast4: store.bankLast4,
        resolvedAccountName: store.resolvedAccountName ?? null,
      }}
      pendingBankChange={
        store.pendingBankChange
          ? { bankName: store.pendingBankChange.bankName, bankLast4: store.pendingBankChange.bankLast4 }
          : null
      }
    />
  );
}
