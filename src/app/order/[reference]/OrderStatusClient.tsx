"use client";

import Image from "next/image";
import Link from "next/link";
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

export function OrderStatusClient({ initialOrder }: OrderStatusClientProps) {
  const order = initialOrder;
  const whose = order.payerType === "owner" ? "your" : `${order.ownerDisplayName}'s`;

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
