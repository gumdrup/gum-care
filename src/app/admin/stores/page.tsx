import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listPartnerApplications } from "@/lib/inquiries/service";
import { getSettings } from "@/lib/settings/service";
import {
  listGroupedStoreRequests,
  listPartnerStores,
} from "@/lib/stores/service";
import { StoresManager } from "./StoresManager";
import styles from "./stores.module.css";

export const dynamic = "force-dynamic";

export default async function AdminStoresPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/stores");
      }
      forbidden();
    }
    throw error;
  }

  const [stores, requests, applications, settings] = await Promise.all([
    listPartnerStores(),
    listGroupedStoreRequests(),
    listPartnerApplications(),
    getSettings(),
  ]);

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Partner stores</h1>
        <p className={styles.subtitle}>
          Invite stores by name and email. Each store adds its own address and
          bank account; you activate it once its account name checks out. Only
          active stores with a verified subaccount can be picked or take payment.
        </p>
      </header>
      <StoresManager
        initialStores={stores}
        initialRequests={requests}
        initialApplications={applications}
        defaultSlotCap={settings.defaultStoreProductSlots}
        discoveryRadiusKm={settings.storeDiscoveryRadiusKm}
      />
    </div>
  );
}
