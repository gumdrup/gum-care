import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getSelfBuyCheckoutView } from "@/lib/records/service";
import { verifyReminderToken } from "@/lib/reminders/tokens";
import styles from "@/app/my-list/history/history.module.css";
import { SelfBuyClient } from "./SelfBuyClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Fill your care pack · Gumdrup",
  robots: { index: false, follow: false },
};

export default async function SelfBuyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;

  let ownerUserId: string | null = null;
  let ownerEmail: string | null = null;
  let validToken: string | null = null;

  if (rawToken) {
    const verified = verifyReminderToken(rawToken, "self_buy");
    if (verified) {
      ownerUserId = verified.ownerUserId;
      ownerEmail = verified.ownerEmail;
      validToken = rawToken;
    }
  }

  if (!ownerUserId || !ownerEmail) {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      if (rawToken) {
        return (
          <div className={styles.page}>
            <main className={styles.container}>
              <section className={styles.card} style={{ marginTop: "32px" }}>
                <h1 className={styles.title}>This link has expired</h1>
                <p className={styles.muted}>
                  Sign in to your Gumdrup account to review any unpaid items on
                  your care list.
                </p>
                <Link href="/auth/signin?callbackUrl=/self-buy" className={styles.primaryLink}>
                  Sign in to Gumdrup
                </Link>
              </section>
            </main>
          </div>
        );
      }
      redirect("/auth/signin?callbackUrl=/self-buy");
    }
    ownerUserId = actor.userId;
    ownerEmail = actor.email;
  }

  const view = await getSelfBuyCheckoutView({ ownerUserId, ownerEmail });

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link href="/my-list" className={styles.brandLink} aria-label="Gumdrup">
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
        {!view ? (
          <section className={styles.card}>
            <h1 className={styles.title}>Finish setting up your list first</h1>
            <p className={styles.muted}>
              Add your delivery address, cycle dates, and items on your list
              before checking out.
            </p>
            <Link href="/my-list" className={styles.primaryLink}>
              Go to my list
            </Link>
          </section>
        ) : (
          <SelfBuyClient view={view} signedToken={validToken} />
        )}
      </main>
    </div>
  );
}
