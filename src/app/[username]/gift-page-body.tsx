import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { HOLD_COOKIE_NAME, isValidHoldToken } from "@/lib/gifting/hold-cookie";
import { getGiftPage } from "@/lib/gifting/service";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { getGiftPageSocialExtras } from "@/lib/records/service";
import { verifyReminderToken } from "@/lib/reminders/tokens";
import { GiftPageClient } from "./GiftPageClient";
import styles from "./gift-page.module.css";


/** Shared by /[username] and /[username]/[basketSlug]. */
export async function GiftPageBody({
  username,
  basketSlug,
  query,
}: {
  username: string;
  basketSlug: string | null;
  query: Record<string, string | string[] | undefined>;
}) {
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

  const result = await getGiftPage(username, token, {}, { basketSlug });

  if (result.kind === "redirect") {
    redirect(basketSlug ? `/${result.targetUsername}/${basketSlug}` : `/${result.targetUsername}`);
  }

  if (result.kind === "not_found") {
    notFound();
  }

  if (result.kind === "paused") {
    return (
      <main className={styles.page}>
        <section className={styles.limitBox} role="status">
          <h1 className={styles.limitHeading}>
            {result.closed
              ? "This basket is no longer active"
              : "This basket is currently paused"}
          </h1>
          <p className={styles.limitCopy}>
            {result.closed
              ? "This Gumdrup basket is no longer accepting gifts."
              : "No new gifts are being accepted on this basket right now. Please check back later."}
          </p>
          <Link href="/" className={styles.backHomeLink}>
            Back to Gumdrup
          </Link>
        </section>
      </main>
    );
  }

  // An unknown basket link falls back to her main page, never a 404.
  if (basketSlug && !result.data.basketLinked) {
    redirect(`/${result.data.username}`);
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
