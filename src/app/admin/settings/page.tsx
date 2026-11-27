import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  getRecentSettingsAuditLogs,
  getSettings,
} from "@/lib/settings/service";
import { SettingsEditor } from "./SettingsEditor";
import styles from "./settings.module.css";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (isAuthorizationError(error)) {
      if (error.status === 401) {
        redirect("/auth/signin?callbackUrl=/admin/settings");
      }
      forbidden();
    }
    throw error;
  }

  const [settings, auditLogs] = await Promise.all([
    getSettings(),
    getRecentSettingsAuditLogs(25),
  ]);

  const serializedLogs = auditLogs.map((entry) => ({
    id: entry.id,
    settingKey: entry.settingKey,
    actorEmail: entry.actorEmail,
    changedAt: entry.changedAt.toISOString(),
    oldValue: entry.oldValue,
    newValue: entry.newValue,
  }));

  return (
    <div className={styles.wrapper}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Configurable settings</h1>
        <p className={styles.pageSubtitle}>
          Changes take effect across the app within about 60 seconds without a
          redeploy. Every change is validated on the server and written to the
          audit log. To manage customer packaging types, images, and per-option
          prices, open{" "}
          <Link href="/admin/packaging">Packaging management</Link>.
        </p>
      </header>

      <SettingsEditor
        initialSettings={settings}
        initialAuditLogs={serializedLogs}
      />
    </div>
  );
}
