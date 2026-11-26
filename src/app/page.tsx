import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const actor = await getAuthenticatedActor().catch(() => null);

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.topRow}>
          <div className={styles.brandLockup}>
            <Image
              src="/brand/logo-mark-md.png"
              alt="Gumdrup logo"
              width={58}
              height={34}
              priority
              className={styles.brandLogo}
            />
            <span className={styles.brand}>gumdrup</span>
          </div>
          <ThemeToggle variant="surface" />
        </div>
        <h1 className={styles.heroTitle}>
          Warm period care, gifted in under two minutes.
        </h1>
        <p className={styles.heroCopy}>
          Phase 1 foundations are live: authentication, server-side roles, and
          configurable settings with audit logging.
        </p>
      </header>

      <section className={styles.card} aria-labelledby="account-heading">
        {actor ? (
          <>
            <span className={styles.successBadge}>
              Signed in · {actor.role.replace("_", " ")}
            </span>
            <h2 id="account-heading" className={styles.title}>
              Welcome{actor.name ? `, ${actor.name}` : ""}
            </h2>
            <p className={styles.subtitle}>
              Account: <strong>{actor.email}</strong> (via{" "}
              {actor.authProvider === "google" ? "Google" : "email code"})
            </p>
            <div className={styles.actions}>
              {(actor.role === "root" || actor.role === "location_admin") && (
                <Link href="/admin" className={styles.primaryButton}>
                  Open admin area
                </Link>
              )}
              {actor.role === "root" && (
                <Link href="/admin/settings" className={styles.secondaryButton}>
                  Configurable settings
                </Link>
              )}
              <form action={handleSignOut}>
                <button type="submit" className={styles.secondaryButton}>
                  Sign out
                </button>
              </form>
            </div>
          </>
        ) : (
          <>
            <h2 id="account-heading" className={styles.title}>
              Sign in to Gumdrup
            </h2>
            <p className={styles.subtitle}>
              Use Google sign-in or a 6-digit one-time code sent to your email.
              Root and location admins sign in with Google.
            </p>
            <div className={styles.actions}>
              <Link href="/auth/signin" className={styles.primaryButton}>
                Sign in
              </Link>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
