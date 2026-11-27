import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { HOLD_COOKIE_NAME, isValidHoldToken } from "@/lib/gifting/hold-cookie";
import { getGiftPage, getGiftShareMeta } from "@/lib/gifting/service";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { getGiftPageSocialExtras } from "@/lib/records/service";
import { verifyReminderToken } from "@/lib/reminders/tokens";
import { GiftPageClient } from "./GiftPageClient";
import styles from "./gift-page.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const meta = await getGiftShareMeta(username);
  const title = meta ? `Gift for ${meta.displayName} · Gumdrup` : "Gumdrup";
  const description = meta
    ? `Pick something thoughtful from ${meta.displayName}'s care list on Gumdrup.`
    : "Send thoughtful care gifts on Gumdrup.";

  return {
    title,
    description,
    robots: {
      index: false,
      follow: false,
      googleBot: {
        index: false,
        follow: false,
      },
    },
    openGraph: {
      title,
      description,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function PublicGiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { username } = await params;
  const query = await searchParams;
  const rawFill = Array.isArray(query.fill) ? query.fill[0] : query.fill;
  const headerStore = await headers();
  const limit = publicLookupLimiter.check(`page:${getClientIp(headerStore)}`);

  if (!limit.allowed) {
    return (
      <main className={styles.page}>
        <section className={styles.limitBox} role="status">
          <h1 className={styles.limitHeading}>Please pause a moment</h1>
          <p className={styles.limitCopy}>
            Too many list lookups from this connection. Wait about{" "}
            {limit.retryAfterSeconds} seconds and refresh the page.
          </p>
          <Link href="/" className={styles.backHomeLink}>
            Back to Gumdrup
          </Link>
        </section>
      </main>
    );
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(HOLD_COOKIE_NAME)?.value ?? null;
  const token = isValidHoldToken(rawToken) ? rawToken : null;

  const result = await getGiftPage(username, token);

  if (result.kind === "redirect") {
    redirect(`/${result.targetUsername}`);
  }

  if (result.kind === "not_found") {
    notFound();
  }

  const verifiedFill = rawFill
    ? verifyReminderToken(rawFill, "fill_basket")
    : null;
  const matchingFill =
    verifiedFill &&
    verifiedFill.username.toLowerCase() === result.data.username.toLowerCase()
      ? verifiedFill
      : null;

  const extras = await getGiftPageSocialExtras(
    result.data.username,
    matchingFill?.giverEmail ?? null,
  );

  return (
    <GiftPageClient
      initialData={result.data}
      topCarerBadge={extras.topCarerBadge}
      giverStreakMessage={extras.giverStreakMessage}
      prefillEmail={matchingFill?.giverEmail ?? null}
      prefillProductIds={matchingFill?.productIds ?? []}
    />
  );
}
