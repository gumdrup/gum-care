import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import { listPackagingOptions } from "@/lib/packaging/service";
import { PackagingManager } from "./PackagingManager";
import styles from "./packaging.module.css";

export const dynamic = "force-dynamic";

export default async function AdminPackagingPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/packaging");
      }
      forbidden();
    }
    throw error;
  }

  const options = await listPackagingOptions();

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Packaging options</h1>
        <p className={styles.subtitle}>
          Create, edit, price, and preview the packaging types customers choose
          during checkout. Prices are in Naira (stored as integer kobo) and
          apply to new checkouts immediately without a redeploy.
        </p>
      </header>

      <PackagingManager initialOptions={options} />
    </div>
  );
}
