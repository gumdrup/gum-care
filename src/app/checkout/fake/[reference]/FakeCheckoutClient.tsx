"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { OrderView } from "@/lib/gifting/service";
import { formatKobo } from "@/lib/money";
import styles from "@/app/order/[reference]/order.module.css";

interface FakeCheckoutClientProps {
  order: OrderView;
}

export function FakeCheckoutClient({ order }: FakeCheckoutClientProps) {
  const [busy, setBusy] = useState<"succeeded" | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function simulate(outcome: "succeeded" | "failed") {
    setBusy(outcome);
    setError(null);
    try {
      const response = await fetch("/api/checkout/fake/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: order.reference, outcome }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not complete test payment.");
        return;
      }
      window.location.assign(payload.redirectUrl ?? `/order/${order.reference}`);
    } catch {
      setError("Network error while simulating payment.");
    } finally {
      setBusy(null);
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
          <span className={styles.pillWarning}>Local test payment</span>
          <h1 className={styles.heading}>Gift for {order.ownerDisplayName}</h1>
          <p className={styles.copy}>
            Development mode uses the local payment simulator. Choosing an outcome
            below sends a real HMAC-signed webhook to Gumdrup so you can test the
            full payment flow end to end.
          </p>

          <dl className={styles.totals}>
            <div className={styles.totalRow}>
              <dt>Reference</dt>
              <dd className={styles.mono}>{order.reference}</dd>
            </div>
            <div className={styles.totalRow}>
              <dt>Items</dt>
              <dd>{formatKobo(order.itemsSubtotalKobo)}</dd>
            </div>
            {order.personalShopperConciergeFeeKobo + order.personalShopperDeliveryFeeKobo > 0 && (
              <div className={styles.totalRow}>
                <dt>Concierge + delivery</dt>
                <dd>
                  {formatKobo(order.personalShopperConciergeFeeKobo + order.personalShopperDeliveryFeeKobo)}
                </dd>
              </div>
            )}
            <div className={styles.totalRow}>
              <dt>Service fee (VAT incl.)</dt>
              <dd>{formatKobo(order.serviceFeeKobo)}</dd>
            </div>
            <div className={styles.totalRow}>
              <dt>Split to {order.storeName}</dt>
              <dd>{formatKobo(order.storeShareKobo)}</dd>
            </div>
            <div className={`${styles.totalRow} ${styles.grandTotalRow}`}>
              <dt>Total to pay</dt>
              <dd>{formatKobo(order.totalKobo)}</dd>
            </div>
          </dl>

          {error && (
            <p className={styles.notice} role="alert">
              {error}
            </p>
          )}

          <div className={styles.actionStack}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={busy !== null}
              onClick={() => simulate("succeeded")}
            >
              {busy === "succeeded"
                ? "Confirming payment…"
                : `Simulate successful payment (${formatKobo(order.totalKobo)})`}
            </button>

            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={busy !== null}
              onClick={() => simulate("failed")}
            >
              {busy === "failed"
                ? "Cancelling…"
                : "Simulate failed / cancelled payment"}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
