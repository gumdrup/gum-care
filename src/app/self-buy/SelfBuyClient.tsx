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
  hideHeader?: boolean;
  initialSelfBuyOptedIn?: boolean;
  onGoToHistory?: () => void;
}

export function SelfBuyClient({
  view,
  signedToken,
  hideHeader = false,
  initialSelfBuyOptedIn,
  onGoToHistory,
}: SelfBuyClientProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    view.unpaidItems.map((item) => item.productId),
  );
  const [selectedPackagingId, setSelectedPackagingId] = useState<string | null>(
    () => view.packagingOptions[0]?.id ?? null,
  );
  const [showWhy, setShowWhy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reminderOptedIn, setReminderOptedIn] = useState(
    Boolean(initialSelfBuyOptedIn),
  );
  const [savingReminder, setSavingReminder] = useState(false);
  const [reminderMessage, setReminderMessage] = useState<string | null>(null);

  async function handleToggleReminder(nextChecked: boolean) {
    setSavingReminder(true);
    setReminderMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/me/history", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selfBuyOptedIn: nextChecked }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not update reminder setting.");
        return;
      }
      setReminderOptedIn(nextChecked);
      setReminderMessage(
        nextChecked
          ? "Reminder turned on — we'll send one gentle email before your cycle if anything is uncovered."
          : "Reminder turned off.",
      );
    } catch {
      setError("Network error while updating reminder setting.");
    } finally {
      setSavingReminder(false);
    }
  }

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
      {!hideHeader && (
        <header className={styles.header}>
          <h1 className={styles.title}>Set aside for myself</h1>
          <p className={styles.subtitle}>
            Got extra cash or a stipend? Pre-fund items into your Care Credits
            ahead of your cycle ({view.city} · {view.zone}) so they&apos;re safely
            waiting when you head to the store. Nothing is ever charged
            automatically — untick anything you&apos;d rather skip.
          </p>
        </header>
      )}

      {view.nextPackageNotice && (
        <p className={styles.bannerWarn}>
          This cycle&apos;s gifting window has closed — anything you set aside
          now will go straight into your next cycle&apos;s Care Credits.
        </p>
      )}

      {view.unpaidItems.length === 0 ? (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Your care basket is all covered</h2>
          <p className={styles.muted}>
            Every item in your basket for this cycle is already covered by loved
            ones, your own Care Credits, or rollover from last cycle.
          </p>
          {onGoToHistory ? (
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={onGoToHistory}
            >
              View your care history
            </button>
          ) : (
            <Link href="/my-list?tab=history" className={styles.primaryLink}>
              View your care history
            </Link>
          )}
        </section>
      ) : (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>
            Uncovered items in your basket
          </h2>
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
            {busy
              ? "Starting payment…"
              : `Set aside ${formatKobo(totals.totalKobo)}`}
          </button>
        </section>
      )}

      {initialSelfBuyOptedIn !== undefined && !signedToken && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.sectionTitle}>Cycle reminder</h2>
            <span className={styles.badge}>
              {reminderOptedIn ? "Reminder on" : "Off by default"}
            </span>
          </div>
          <p className={styles.muted}>
            Opt in for one gentle email before your cycle gifting window closes
            if your basket still has uncovered items. No card is stored and
            nothing is ever charged automatically.
          </p>

          <label className={styles.toggleRow}>
            <input
              type="checkbox"
              checked={reminderOptedIn}
              disabled={savingReminder}
              onChange={(e) => handleToggleReminder(e.target.checked)}
            />
            <span>
              Email me before my cycle if my basket still has uncovered items so
              I can set aside Care Credits myself
            </span>
          </label>

          {reminderMessage && (
            <p className={styles.bannerOk} role="status">
              {reminderMessage}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
