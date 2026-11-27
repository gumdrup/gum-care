import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { inspectCancelToken } from "@/lib/reminders/service";
import styles from "@/app/my-list/history/history.module.css";
import { CancelReminderClient } from "./CancelReminderClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cancel reminders · Gumdrup",
  robots: { index: false, follow: false },
};

/**
 * Safe confirmation page for cancelling email reminders.
 * GET validates the signed token and NEVER mutates state so email link scanners
 * cannot cancel reminders by accident.
 */
export default async function CancelReminderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const verified = rawToken ? inspectCancelToken(rawToken) : null;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link href="/" className={styles.brandLink} aria-label="Gumdrup">
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={92}
            height={40}
            priority
          />
        </Link>
        <ThemeToggle variant="surface" />
      </header>

      <main className={styles.container}>
        {!verified || !rawToken ? (
          <section className={styles.card}>
            <h1 className={styles.title}>Link invalid or expired</h1>
            <p className={styles.muted}>
              This cancellation link is no longer valid. If you still want to stop
              reminders, use the link from your latest Gumdrup email.
            </p>
            <Link href="/" className={styles.primaryLink}>
              Back to Gumdrup
            </Link>
          </section>
        ) : (
          <CancelReminderClient
            token={rawToken}
            kind={verified.kind}
            email={verified.email}
          />
        )}
      </main>
    </div>
  );
}
