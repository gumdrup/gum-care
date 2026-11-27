"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { PackagingSelector } from "@/components/PackagingSelector";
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
  const [selectedPackagingId, setSelectedPackagingId] = useState<string | null>(
    () => view.packagingOptions[0]?.id ?? null,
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

  const activePackagingOption = useMemo(() => {
    if (view.packagingCovered || view.packagingOptions.length === 0) return null;
    return (
      view.packagingOptions.find((o) => o.id === selectedPackagingId) ??
      view.packagingOptions[0] ??
      null
    );
  }, [selectedPackagingId, view.packagingCovered, view.packagingOptions]);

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
      packagingFeeKobo: activePackagingOption?.priceKobo ?? 0,
      packagingCovered: view.packagingCovered || activePackagingOption === null,
    });
  }, [activePackagingOption, selectedIds, view]);

  const isFirstContributor =
    selectedIds.length > 0 &&
    (totals.deliveryIncluded || totals.packagingIncluded);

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
          packagingOptionId: activePackagingOption?.id,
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

          {!view.packagingCovered && view.packagingOptions.length > 0 && (
            <PackagingSelector
              options={view.packagingOptions}
              selectedId={activePackagingOption?.id ?? null}
              onSelect={setSelectedPackagingId}
              title="Choose your packaging"
            />
          )}

          {view.packagingCovered && view.selectedPackaging && (
            <p className={styles.bannerOk}>
              Packaging ({view.selectedPackaging.name}) and delivery are already
              covered for this basket.
            </p>
          )}

          <dl className={styles.totals}>
            <div className={styles.totalRow}>
              <dt>Products</dt>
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
                It covers sourcing, quality checks, and running Gumdrup so your
                care basket arrives on time.
              </div>
            )}
            {totals.packagingIncluded && activePackagingOption && (
              <div className={styles.totalRow}>
                <dt>Packaging ({activePackagingOption.name})</dt>
                <dd>{formatKobo(totals.packagingFeeKobo)}</dd>
              </div>
            )}
            {totals.deliveryIncluded && (
              <div className={styles.totalRow}>
                <dt>Delivery</dt>
                <dd>{formatKobo(totals.deliveryFeeKobo)}</dd>
              </div>
            )}
            <div className={`${styles.totalRow} ${styles.grandTotal}`}>
              <dt>Total</dt>
              <dd>{formatKobo(totals.totalKobo)}</dd>
            </div>
          </dl>

          {isFirstContributor && (
            <p className={styles.firstContributorNote} role="note">
              You&apos;re the first to contribute! Your checkout also covers the
              packaging and delivery of this care basket, so it can be sent even
              if nobody else contributes. Future contributors will only pay for
              the items they choose.
            </p>
          )}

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
