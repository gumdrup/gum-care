import type { ReactNode } from "react";
import Link from "next/link";
import { signOut } from "@/lib/auth/config";
import { getPartnerDeliveryAlerts } from "@/lib/personal-shopper/service";
import { PartnerShell } from "./PartnerShell";
import { resolvePartnerPageStaff } from "./resolve-staff";
import styles from "./partner.module.css";

export const dynamic = "force-dynamic";

export default async function PartnerLayout({
  children,
}: {
  children: ReactNode;
}) {
  const staff = await resolvePartnerPageStaff({ callbackPath: "/partner" });

  if (!staff) {
    return (
      <div className={styles.shell}>
        <main className={styles.main}>
          <section className={styles.card}>
            <span className={styles.kicker}>Partner Store Portal</span>
            <h1 className={styles.title}>Partner access required</h1>
            <p className={styles.subtitle}>
              This account isn&apos;t linked to an active Gumdrup partner store.
              Ask your store manager or Gumdrup Admin to add your email.
            </p>
            <div className={styles.actions}>
              <Link href="/" className={styles.secondaryBtn}>
                Back to Gumdrup
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  const alerts = await getPartnerDeliveryAlerts(staff.activeStore.id).catch(
    () => ({ unclaimedCount: 0 }),
  );

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <PartnerShell
      actorEmail={staff.actor.email}
      isRootAdmin={staff.actor.role === "root"}
      isManager={staff.isManager}
      stores={staff.stores}
      activeStore={staff.activeStore}
      initialUnclaimedCount={alerts.unclaimedCount}
      signOutAction={handleSignOut}
    >
      {children}
    </PartnerShell>
  );
}
