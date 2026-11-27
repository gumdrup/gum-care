import Link from "next/link";
import { forbidden } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 403) {
      forbidden();
    }
    throw error;
  }

  return (
    <div className={styles.overviewGrid}>
      <section className={styles.card} aria-labelledby="session-card-title">
        <h1 id="session-card-title" className={styles.cardTitle}>
          Your admin session
        </h1>
        <p className={styles.cardCopy}>
          Roles and location scope are checked on the server on every request.
        </p>

        <ul className={styles.metaList}>
          <li className={styles.metaRow}>
            <span className={styles.metaLabel}>Signed-in email</span>
            <span className={styles.metaValue}>{actor.email}</span>
          </li>
          <li className={styles.metaRow}>
            <span className={styles.metaLabel}>Role</span>
            <span className={styles.metaValue}>
              {actor.role === "root" ? "Root admin" : "Location admin"}
            </span>
          </li>
          <li className={styles.metaRow}>
            <span className={styles.metaLabel}>Assigned locations</span>
            <span className={styles.metaValue}>
              {actor.role === "root"
                ? "All open cities"
                : actor.assignedCities.length > 0
                  ? actor.assignedCities.join(", ")
                  : "None assigned yet"}
            </span>
          </li>
        </ul>
      </section>

      <section className={styles.card} aria-labelledby="fulfilment-card-title">
        <h2 id="fulfilment-card-title" className={styles.cardTitle}>
          Fulfilment workspace
        </h2>
        <p className={styles.cardCopy}>
          Claim open packages in your assigned cities, assign a vendor, send
          WhatsApp orders, and track delivery status and commission.
        </p>
        <Link href="/admin/packages" className={styles.primaryLink}>
          Open packages queue
        </Link>
      </section>

      <section className={styles.card} aria-labelledby="settings-card-title">
        <h2 id="settings-card-title" className={styles.cardTitle}>
          {actor.role === "root" ? "Root operations" : "Vendors & earnings"}
        </h2>
        {actor.role === "root" ? (
          <>
            <p className={styles.cardCopy}>
              Manage vendor payables with decrypted bank details, invite location
              admins, open or close cities, and tune global settings with no
              redeploy.
            </p>
            <Link href="/admin/payables" className={styles.primaryLink}>
              Open vendor payables
            </Link>
          </>
        ) : (
          <>
            <p className={styles.cardCopy}>
              Add your local vendors with encrypted bank details and check your
              earned and pending commission across delivered packages.
            </p>
            <Link href="/admin/earnings" className={styles.primaryLink}>
              View your earnings
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
