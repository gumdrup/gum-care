import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "@/app/status-page.module.css";

export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const errorCode = Array.isArray(params.error) ? params.error[0] : params.error;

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

      <section className={styles.card} aria-labelledby="auth-error-heading">
        <span className={styles.warningBadge}>Sign-in issue</span>
        <h1 id="auth-error-heading" className={styles.title}>
          We could not complete sign in
        </h1>
        <p className={styles.subtitle}>
          {errorCode === "AccessDenied"
            ? "Access was denied for this account. Make sure your email is verified."
            : "Something interrupted the sign-in flow. Please try again."}
        </p>
        <div className={styles.actions}>
          <Link href="/auth/signin" className={styles.primaryButton}>
            Back to sign in
          </Link>
          <Link href="/" className={styles.secondaryButton}>
            Return home
          </Link>
        </div>
      </section>
    </main>
  );
}
