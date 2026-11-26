import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./status-page.module.css";

export default function ForbiddenPage() {
  return (
    <main className={styles.page}>
      <div className={styles.topRow}>
        <div className={styles.brandLockup}>
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup logo"
            width={48}
            height={28}
            className={styles.brandLogo}
          />
          <span className={styles.brand}>Gumdrup</span>
        </div>
        <ThemeToggle variant="surface" />
      </div>

      <section className={styles.card} aria-labelledby="forbidden-heading">
        <span className={styles.warningBadge}>403 · Access restricted</span>
        <h1 id="forbidden-heading" className={styles.title}>
          You do not have access to this page
        </h1>
        <p className={styles.subtitle}>
          Admin pages are restricted on the server. Root and location admins
          must sign in with an authorised Google account.
        </p>
        <div className={styles.actions}>
          <Link href="/" className={styles.primaryButton}>
            Return home
          </Link>
          <Link href="/auth/signin" className={styles.secondaryButton}>
            Switch account
          </Link>
        </div>
      </section>
    </main>
  );
}
