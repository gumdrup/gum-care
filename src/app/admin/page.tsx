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

      <section className={styles.card} aria-labelledby="settings-card-title">
        <h2 id="settings-card-title" className={styles.cardTitle}>
          Configurable settings
        </h2>
        {actor.role === "root" ? (
          <>
            <p className={styles.cardCopy}>
              Edit service fee tiers, delivery fees, basket caps, hold windows,
              lead times, commission defaults, and open cities with no redeploy.
              Every change is validated and recorded in the audit log.
            </p>
            <Link href="/admin/settings" className={styles.primaryLink}>
              Manage settings
            </Link>
          </>
        ) : (
          <p className={styles.cardCopy}>
            Only root admins can view or edit global settings. Fulfilment queues
            and vendor management arrive in Phase 4.
          </p>
        )}
      </section>
    </div>
  );
}
