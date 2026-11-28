"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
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
  refund_due: "Already taken — refund due",
  rolled: "Moved to her next package",
};

export function OrderStatusClient({ initialOrder }: OrderStatusClientProps) {
  const [order, setOrder] = useState<OrderView>(initialOrder);
  const [rollingId, setRollingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const rollableDues = order.refundDues.filter(
    (due) => due.status === "due" && due.kind === "item_unavailable" && due.productId,
  );
  const otherOpenDues = order.refundDues.filter(
    (due) => due.status === "due" && due.kind !== "item_unavailable",
  );

  async function handleRoll(refundDueId: string) {
    setRollingId(refundDueId);
    setFeedback(null);
    try {
      const response = await fetch(
        `/api/orders/${encodeURIComponent(order.reference)}/roll`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refundDueId }),
        },
      );
      const payload = await response.json();
      if (!response.ok) {
        setFeedback(
          payload.error ??
            "We could not move that item to her next package. It stays on our refund list.",
        );
        return;
      }
      if (payload.order) {
        setOrder(payload.order as OrderView);
      }
      setFeedback("Done — that item is now reserved for her next care package.");
    } catch {
      setFeedback("Network issue — please try again.");
    } finally {
      setRollingId(null);
    }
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
                  ? "Your Care Credits are safely set aside"
                  : `Thank you for showing up for ${order.ownerDisplayName}`}
              </h1>
              <p className={styles.copy}>
                {order.personalShopperIncluded && order.lines.length === 0
                  ? `Personal Shopper & Delivery has been booked${order.personalShopperStoreName ? ` with ${order.personalShopperStoreName}` : ""}. Their store concierge has been alerted and will confirm drop-off details shortly.`
                  : order.personalShopperIncluded
                    ? `100% of the item subtotal has been credited to ${order.payerType === "owner" ? "your" : `${order.ownerDisplayName}'s`} Care Credits, and Personal Shopper & Delivery has been alerted at ${order.personalShopperStoreName ?? "her partner store"}.`
                    : `100% of the item subtotal has been added to ${order.payerType === "owner" ? "your" : `${order.ownerDisplayName}'s`} Gumdrup Care Credits — ready to redeem with her Care Pass at any participating partner store.`}
              </p>
            </>
          )}

          {order.status === "pending" && (
            <>
              <span className={styles.pillWarning}>Waiting for confirmation</span>
              <h1 className={styles.heading}>We&apos;re confirming your payment</h1>
              <p className={styles.copy}>
                If you just finished paying, refresh this page in a few seconds. Your
                reference is <span className={styles.mono}>{order.reference}</span>.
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

          {rollableDues.length > 0 && (
            <div className={styles.rollBox}>
              <h2 className={styles.subHeading}>One or more items went fast</h2>
              <p className={styles.copy}>
                Your payment arrived after the hold timer ended and someone else had
                already gifted an item below. You can move it into{" "}
                {order.ownerDisplayName}&apos;s next care package, or leave it here
                and our team will refund you.
              </p>

              <ul className={styles.rollList}>
                {rollableDues.map((due) => (
                  <li key={due.id} className={styles.rollRow}>
                    <div>
                      <strong>{due.productName}</strong>
                      <div className={styles.mutedText}>
                        {formatKobo(due.amountKobo)} refundable
                      </div>
                    </div>
                    <button
                      type="button"
                      className={styles.primaryBtnInline}
                      disabled={rollingId === due.id}
                      onClick={() => handleRoll(due.id)}
                    >
                      {rollingId === due.id
                        ? "Moving…"
                        : "Roll to her next package"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {otherOpenDues.length > 0 && (
            <div className={styles.notice}>
              {otherOpenDues.map((due) => (
                <p key={due.id} className={styles.noticeLine}>
                  <strong>{due.productName}</strong> ({formatKobo(due.amountKobo)}) is
                  queued for refund by our team.
                </p>
              ))}
            </div>
          )}

          {feedback && (
            <p className={styles.feedbackBanner} role="status">
              {feedback}
            </p>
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
                          line.status === "gifted" || line.status === "rolled"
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
                <dt>Care Credits funded</dt>
                <dd>{formatKobo(order.itemsSubtotalKobo)}</dd>
              </div>
            )}
            {order.serviceFeeKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Service fee</dt>
                <dd>{formatKobo(order.serviceFeeKobo)}</dd>
              </div>
            )}
            {order.personalShopperIncluded &&
              order.personalShopperFeeKobo > 0 &&
              (order.personalShopperConciergeFeeKobo > 0 ||
              order.personalShopperDeliveryFeeKobo > 0 ? (
                <>
                  <div className={styles.totalRow}>
                    <dt>
                      Personal Shopper concierge
                      {order.personalShopperStoreName
                        ? ` (${order.personalShopperStoreName})`
                        : ""}
                    </dt>
                    <dd>{formatKobo(order.personalShopperConciergeFeeKobo)}</dd>
                  </div>
                  <div className={styles.totalRow}>
                    <dt>Doorstep delivery</dt>
                    <dd>{formatKobo(order.personalShopperDeliveryFeeKobo)}</dd>
                  </div>
                </>
              ) : (
                <div className={styles.totalRow}>
                  <dt>
                    Personal Shopper &amp; Delivery
                    {order.personalShopperStoreName
                      ? ` (${order.personalShopperStoreName})`
                      : ""}
                  </dt>
                  <dd>{formatKobo(order.personalShopperFeeKobo)}</dd>
                </div>
              ))}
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
