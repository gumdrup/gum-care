"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatKobo } from "@/lib/money";
import { computeCheckoutTotals } from "@/lib/pricing/fees";
import type { SelfBuyCheckoutView } from "@/lib/records/service";
import styles from "@/app/my-list/history/history.module.css";

interface SelfBuyClientProps {
  view: SelfBuyCheckoutView;
  signedToken: string | null;
}

export function SelfBuyClient({ view, signedToken }: SelfBuyClientProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    view.unpaidItems.map((item) => item.productId),
  );
  const [showWhy, setShowWhy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleItem(productId: string) {
    setSelectedIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId],
    );
  }

  const totals = useMemo(() => {
    const selected = view.unpaidItems
      .filter((item) => selectedIds.includes(item.productId))
      .map((item) => ({
        productId: item.productId,
        name: item.name,
        priceKobo: item.priceKobo,
      }));
    return computeCheckoutTotals({
      items: selected,
      tiers: view.serviceFeeTiers,
      deliveryFeeKobo: view.deliveryFeeKobo,
      deliveryCovered: view.deliveryCovered,
    });
  }, [selectedIds, view]);

  async function handlePay() {
    if (selectedIds.length === 0) {
      setError("Tick at least one item to pay for.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/me/self-buy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: signedToken ?? undefined,
          productIds: selectedIds,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not start payment. Please try again.");
        return;
      }
      if (typeof payload.checkoutUrl === "string") {
        window.location.assign(payload.checkoutUrl);
      }
    } catch {
      setError("Network error starting payment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Fill the gaps in your care pack</h1>
        <p className={styles.subtitle}>
          Ships around <strong>{view.shipDate}</strong> ({view.city} ·{" "}
          {view.zone}). Nothing is ever charged automatically — untick anything
          you&apos;d rather skip.
        </p>
      </header>

      {view.nextPackageNotice && (
        <p className={styles.bannerWarn}>
          Gifting for this round has closed — any items you pay for now will
          ship in your next care package.
        </p>
      )}

      {view.unpaidItems.length === 0 ? (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Your care pack is all set</h2>
          <p className={styles.muted}>
            Every item on your list for this package has already been paid for or
            is currently being gifted.
          </p>
          <Link href="/my-list/history" className={styles.primaryLink}>
            View your history
          </Link>
        </section>
      ) : (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Unpaid items on your list</h2>
          <div className={styles.stack} style={{ gap: "10px" }}>
            {view.unpaidItems.map((item) => {
              const checked = selectedIds.includes(item.productId);
              return (
                <label key={item.productId} className={styles.selectItemRow}>
                  <span className={styles.selectItemLeft}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(item.productId)}
                    />
                    <span>
                      <strong>{item.name}</strong>
                    </span>
                  </span>
                  <strong>{formatKobo(item.priceKobo)}</strong>
                </label>
              );
            })}
          </div>

          <dl className={styles.totals}>
            <div className={styles.totalRow}>
              <dt>Items</dt>
              <dd>{formatKobo(totals.itemsSubtotalKobo)}</dd>
            </div>
            <div className={styles.totalRow}>
              <dt>
                Service fee
                <button
                  type="button"
                  className={styles.whyBtn}
                  aria-expanded={showWhy}
                  onClick={() => setShowWhy((prev) => !prev)}
                >
                  Why?
                </button>
              </dt>
              <dd>{formatKobo(totals.serviceFeeKobo)}</dd>
            </div>
            {showWhy && (
              <div className={styles.whyBox}>
                It covers packaging and the running of Gumdrup so your package
                arrives on time.
              </div>
            )}
            <div className={styles.totalRow}>
              <dt>Delivery</dt>
              <dd>
                {totals.deliveryIncluded
                  ? formatKobo(totals.deliveryFeeKobo)
                  : "Delivery already covered"}
              </dd>
            </div>
            <div className={`${styles.totalRow} ${styles.grandTotal}`}>
              <dt>Total</dt>
              <dd>{formatKobo(totals.totalKobo)}</dd>
            </div>
          </dl>

          {error && (
            <p className={styles.bannerWarn} role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busy || selectedIds.length === 0}
            onClick={handlePay}
          >
            {busy ? "Starting payment…" : `Pay ${formatKobo(totals.totalKobo)}`}
          </button>
        </section>
      )}
    </div>
  );
}
