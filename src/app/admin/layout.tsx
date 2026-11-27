import Image from "next/image";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const actor = await getAuthenticatedActor();

  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin");
  }

  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.brandRow}>
            <Link href="/admin" className={styles.brandLink}>
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={88}
                height={38}
                priority
                className={styles.brandLogo}
              />
              <span>Admin</span>
            </Link>
            <span className={styles.rolePill}>
              {actor.role === "root" ? "Root admin" : "Location admin"}
            </span>
          </div>

          <nav className={styles.nav} aria-label="Admin navigation">
            <Link href="/admin" className={styles.navLink}>
              Overview
            </Link>
            <Link href="/admin/packages" className={styles.navLink}>
              Packages
            </Link>
            <Link href="/admin/vendors" className={styles.navLink}>
              Vendors
            </Link>
            <Link href="/admin/earnings" className={styles.navLink}>
              Earnings
            </Link>
            {actor.role === "root" && (
              <>
                <Link href="/admin/payables" className={styles.navLink}>
                  Payables
                </Link>
                <Link href="/admin/team" className={styles.navLink}>
                  Team
                </Link>
                <Link href="/admin/cities" className={styles.navLink}>
                  Cities
                </Link>
                <Link href="/admin/catalogue" className={styles.navLink}>
                  Catalogue
                </Link>
                <Link href="/admin/refunds" className={styles.navLink}>
                  Refunds
                </Link>
                <Link href="/admin/settings" className={styles.navLink}>
                  Settings
                </Link>
              </>
            )}
            <ThemeToggle variant="bg" />
            <form action={handleSignOut} className={styles.signOutForm}>
              <button type="submit" className={styles.signOutButton}>
                Sign out
              </button>
            </form>
          </nav>
        </div>
      </header>

      <main className={styles.main}>{children}</main>
    </div>
  );
}
