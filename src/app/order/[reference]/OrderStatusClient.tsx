"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { OrderView } from "@/lib/gifting/service";
import { formatKobo } from "@/lib/money";
import styles from "./order.module.css";

interface OrderStatusClientProps {
  initialOrder: OrderView;
}

const LINE_STATUS_LABELS: Record<OrderView["lines"][number]["status"], string> = {
  pending: "Confirming",
  gifted: "Gifted",
  credited: "Added as credit",
};

/** How long the spinner shows while we wait for the payment webhook. */
const SPINNER_MS = 5_000;
const FAST_POLL_MS = 1_000;
/** After the spinner, keep checking quietly so the page updates on its own. */
const SLOW_POLL_MS = 5_000;
const GIVE_UP_MS = 120_000;

/**
 * The payer usually lands here a moment before the provider's webhook marks the order
 * paid. While it is still pending, re-render the server page (router.refresh) every
 * second and show a spinner for up to 5 seconds, then fall back to the "waiting" state
 * and keep checking more slowly for two minutes.
 */
function usePendingOrderPolling(status: OrderView["status"]): boolean {
  const router = useRouter();
  const [startedAt] = useState(() => Date.now());
  const [spinnerDone, setSpinnerDone] = useState(false);
  const pending = status === "pending";

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSpinnerDone(true), Math.max(0, SPINNER_MS - (Date.now() - startedAt)));
    return () => window.clearTimeout(timer);
  }, [pending, startedAt]);

  useEffect(() => {
    if (!pending) return;
    let timer: number | undefined;
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= GIVE_UP_MS) return;
      router.refresh();
      timer = window.setTimeout(tick, elapsed < SPINNER_MS ? FAST_POLL_MS : SLOW_POLL_MS);
    };
    timer = window.setTimeout(tick, FAST_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [pending, router, startedAt]);

  return pending && !spinnerDone;
}

export function OrderStatusClient({ initialOrder }: OrderStatusClientProps) {
  const order = initialOrder;
  const whose = order.payerType === "owner" ? "your" : `${order.ownerDisplayName}'s`;
  const confirming = usePendingOrderPolling(order.status);

  if (confirming) {
    return (
      <div className={styles.page}>
        <header className={styles.topbar}>
          <Link href="/" className={styles.brandLink} aria-label="Gumdrup">
            <Image src="/brand/logo-mark-sm.png" alt="Gumdrup" width={92} height={40} priority />
          </Link>
          <ThemeToggle variant="surface" />
        </header>
        <main className={styles.container}>
          <section className={`${styles.card} ${styles.confirmingCard}`} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            <h1 className={styles.heading}>Confirming your payment</h1>
            <p className={styles.copy}>This only takes a moment.</p>
          </section>
        </main>
      </div>
    );
  }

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
        <section className={styles.card}>
          {order.status === "paid" && (
            <>
              <span className={styles.pillSuccess}>Payment received</span>
              <h1 className={styles.heading}>
                {order.payerType === "owner"
                  ? `Your credit at ${order.storeName} is set aside`
                  : `Thank you for showing up for ${order.ownerDisplayName}`}
              </h1>
              <p className={styles.copy}>
                {order.kind === "delivery_shortfall"
                  ? `Your delivery is paid and ${order.storeName} has been alerted.`
                  : order.kind === "rider_topup"
                    ? `The rider fare top-up is paid to ${order.storeName}.`
                    : order.personalShopperIncluded
                      ? `The full item and delivery amounts went straight to ${order.storeName} and are now ${whose} credit there, ready for her Personal Shopper.`
                      : `The full item amount went straight to ${order.storeName} and is now ${whose} credit there, ready to redeem with her Care Pass.`}
              </p>
            </>
          )}

          {order.status === "pending" && (
            <>
              <span className={styles.pillWarning}>Waiting for confirmation</span>
              <h1 className={styles.heading}>We&apos;re confirming your payment</h1>
              <p className={styles.copy}>
                This can take a minute. This page updates on its own, so you can keep
                it open. Your reference is{" "}
                <span className={styles.mono}>{order.reference}</span>.
              </p>
            </>
          )}

          {order.status === "failed" && (
            <>
              <span className={styles.pillWarning}>Payment not completed</span>
              <h1 className={styles.heading}>No payment was taken</h1>
              <p className={styles.copy}>
                Your items were released back to {order.ownerDisplayName}&apos;s list.
                You can head back and try again anytime.
              </p>
            </>
          )}

          {order.status === "needs_review" && (
            <>
              <span className={styles.pillWarning}>Under review</span>
              <h1 className={styles.heading}>We&apos;re checking your payment</h1>
              <p className={styles.copy}>
                The amount received did not match the checkout total, so our team has
                flagged reference{" "}
                <span className={styles.mono}>{order.reference}</span> for review and
                refund.
              </p>
            </>
          )}

          {order.status === "paid" && order.creditedInsteadOfItems && (
            <div className={styles.notice}>
              <p className={styles.noticeLine}>
                Someone else gifted one of these items just before you. Your gift
                is not lost: its full amount is {whose} credit at {order.storeName},
                and she can spend it on anything there.
              </p>
            </div>
          )}

          {order.lines.length > 0 && (
            <div className={styles.section}>
              <h2 className={styles.subHeading}>Gift summary</h2>
              <ul className={styles.lineList}>
                {order.lines.map((line) => (
                  <li key={line.productId} className={styles.lineRow}>
                    <div className={styles.lineMain}>
                      <span className={styles.lineName}>{line.name}</span>
                      <span
                        className={
                          line.status !== "pending"
                            ? styles.statusOk
                            : styles.statusPending
                        }
                      >
                        {LINE_STATUS_LABELS[line.status]}
                      </span>
                    </div>
                    <span className={styles.linePrice}>
                      {formatKobo(line.priceKobo)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <dl className={styles.totals}>
            <div className={styles.totalRow}>
              <dt>Reference</dt>
              <dd className={styles.mono}>{order.reference}</dd>
            </div>
            {order.itemsSubtotalKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Items (credit at {order.storeName})</dt>
                <dd>{formatKobo(order.itemsSubtotalKobo)}</dd>
              </div>
            )}
            {order.personalShopperConciergeFeeKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Personal Shopper concierge</dt>
                <dd>{formatKobo(order.personalShopperConciergeFeeKobo)}</dd>
              </div>
            )}
            {order.personalShopperDeliveryFeeKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Delivery</dt>
                <dd>{formatKobo(order.personalShopperDeliveryFeeKobo)}</dd>
              </div>
            )}
            {order.serviceFeeKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Service fee (VAT incl.)</dt>
                <dd>{formatKobo(order.serviceFeeKobo)}</dd>
              </div>
            )}
            <div className={`${styles.totalRow} ${styles.grandTotalRow}`}>
              <dt>Total</dt>
              <dd>{formatKobo(order.totalKobo)}</dd>
            </div>
          </dl>

          <div className={styles.footerActions}>
            {order.ownerUsername && (
              <Link
                href={`/${order.ownerUsername}`}
                className={styles.secondaryLink}
              >
                Back to {order.ownerDisplayName}&apos;s list
              </Link>
            )}
            <Link href="/" className={styles.textLink}>
              Visit Gumdrup
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
