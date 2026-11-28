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
  title: "Set aside for myself · Gumdrup",
  robots: { index: false, follow: false },
};

export default async function SelfBuyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;

  const actor = await getAuthenticatedActor().catch(() => null);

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

  // Signed-in owner without a foreign token goes straight to the instant tab inside /my-list.
  if (actor && (!ownerUserId || actor.userId === ownerUserId)) {
    redirect("/my-list?tab=self-buy");
  }

  if (!ownerUserId || !ownerEmail) {
    if (rawToken) {
      return (
        <div className={styles.page}>
          <main className={styles.container}>
            <section className={styles.card} style={{ marginTop: "32px" }}>
              <h1 className={styles.title}>This link has expired</h1>
              <p className={styles.muted}>
                Sign in to your Gumdrup account to review any uncovered items in
                your care basket.
              </p>
              <Link
                href="/auth/signin?callbackUrl=/my-list?tab=self-buy"
                className={styles.primaryLink}
              >
                Sign in to Gumdrup
              </Link>
            </section>
          </main>
        </div>
      );
    }
    redirect("/auth/signin?callbackUrl=/my-list?tab=self-buy");
  }

  const view = await getSelfBuyCheckoutView({ ownerUserId, ownerEmail });

  // Signed-out visitor arriving directly via an email reminder token.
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
            <h1 className={styles.title}>Finish setting up your basket first</h1>
            <p className={styles.muted}>
              Add your location, cycle dates, and items in your basket before
              setting aside Care Credits.
            </p>
            <Link href="/my-list" className={styles.primaryLink}>
              Go to My Basket
            </Link>
          </section>
        ) : (
          <SelfBuyClient view={view} signedToken={validToken} />
        )}
      </main>
    </div>
  );
}
