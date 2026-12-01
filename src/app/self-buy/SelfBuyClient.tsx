"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatKobo } from "@/lib/money";
import { computePaymentBreakdown } from "@/lib/pricing/fees";
import type { SelfBuyCheckoutView } from "@/lib/records/service";
import styles from "@/app/my-list/history/history.module.css";

interface SelfBuyClientProps {
  view: SelfBuyCheckoutView;
  signedToken: string | null;
  hideHeader?: boolean;
  initialSelfBuyOptedIn?: boolean;
  initialSelfBuyWhatsappOptedIn?: boolean;
  onGoToHistory?: () => void;
}

export function SelfBuyClient({
  view,
  signedToken,
  hideHeader = false,
  initialSelfBuyOptedIn,
  initialSelfBuyWhatsappOptedIn,
  onGoToHistory,
}: SelfBuyClientProps) {
  // One basket per checkout: she pays for one basket at a time.
  const [basketId, setBasketId] = useState<string | null>(view.baskets[0]?.basketId ?? null);
  const basketItems = view.unpaidItems.filter((item) => item.basketId === basketId);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    view.unpaidItems.filter((item) => item.basketId === (view.baskets[0]?.basketId ?? null)).map((item) => item.productId),
  );
  const [showWhy, setShowWhy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reminderOptedIn, setReminderOptedIn] = useState(
    Boolean(initialSelfBuyOptedIn),
  );
  const [whatsappOptedIn, setWhatsappOptedIn] = useState(
    initialSelfBuyWhatsappOptedIn ?? Boolean(initialSelfBuyOptedIn),
  );
  const [savingReminder, setSavingReminder] = useState(false);
  const [reminderMessage, setReminderMessage] = useState<string | null>(null);

  async function handleToggleReminder(
    nextChecked: boolean,
    nextWhatsapp?: boolean,
  ) {
    setSavingReminder(true);
    setReminderMessage(null);
    setError(null);
    const resolvedWhatsapp =
      nextChecked ? (nextWhatsapp ?? whatsappOptedIn) : false;
    try {
      const response = await fetch("/api/me/history", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selfBuyOptedIn: nextChecked,
          selfBuyWhatsappOptedIn: resolvedWhatsapp,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not update reminder setting.");
        return;
      }
      setReminderOptedIn(nextChecked);
      setWhatsappOptedIn(resolvedWhatsapp);
      setReminderMessage(
        nextChecked
          ? resolvedWhatsapp
            ? "Reminders turned on — we'll nudge you by email & WhatsApp before your restock day if anything is uncovered."
            : "Email reminder turned on (WhatsApp alerts paused)."
          : "Restock reminders turned off.",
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

  const totals = useMemo(() => {
    // Display only: the server recomputes every amount from the store's current prices.
    const goodsKobo = view.unpaidItems
      .filter((item) => selectedIds.includes(item.productId))
      .reduce((sum, item) => sum + item.priceKobo, 0);
    const b = computePaymentBreakdown({
      goodsKobo,
      rule: {
        serviceFeePercent: view.serviceFeePercent,
        serviceFeeMinKobo: view.serviceFeeMinKobo,
        serviceFeeMaxKobo: view.serviceFeeMaxKobo,
        vatPercent: view.vatPercent,
      },
    });
    return { itemsSubtotalKobo: b.goodsKobo, serviceFeeKobo: b.serviceChargeKobo, totalKobo: b.totalKobo };
  }, [selectedIds, view]);

  async function handlePay() {
    if (selectedIds.length === 0) {
      setError("Tick at least one item to set aside.");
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
      {!hideHeader && (
        <header className={styles.header}>
          <h1 className={styles.title}>Set aside for myself</h1>
          <p className={styles.subtitle}>
            Got extra cash? Pre-fund Care Credits at your store ahead of your
            restock day ({view.city} · {view.zone}) so everything is ready when
            you refill. Nothing is ever charged automatically — untick anything
            you&apos;d rather skip.
          </p>
        </header>
      )}

      {view.nextPackageNotice && (
        <p className={styles.bannerWarn}>
          Gifting for this restock has closed — anything you set aside now
          becomes Care Credits for your next restock at your store.
        </p>
      )}

      {view.unpaidItems.length === 0 ? (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Your basket is all covered</h2>
          <p className={styles.muted}>
            Every item in your basket for this restock is already covered by
            friends or by you.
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
            <Link href="/my-list/history" className={styles.primaryLink}>
              View your care history
            </Link>
          )}
        </section>
      ) : (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>
            Uncovered items in your basket
          </h2>
          {view.baskets.length > 1 && (
            <div className={styles.stack} style={{ gap: "6px" }}>
              <label className={styles.label} htmlFor="self-buy-basket">
                You pay for one basket at a time
              </label>
              <select
                id="self-buy-basket"
                className={styles.input}
                value={basketId ?? ""}
                onChange={(e) => {
                  const next = e.target.value;
                  setBasketId(next);
                  setSelectedIds(view.unpaidItems.filter((i) => i.basketId === next).map((i) => i.productId));
                }}
              >
                {view.baskets.map((b) => (
                  <option key={b.basketId} value={b.basketId}>
                    {b.name}
                    {b.storeName ? ` · ${b.storeName}` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className={styles.stack} style={{ gap: "10px" }}>
            {basketItems.map((item) => {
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
                      <strong>
                        {item.quantity > 1 ? `${item.quantity}× ` : ""}
                        {item.name}
                      </strong>
                      {item.quantity > 1 && (
                        <span
                          className={styles.muted}
                          style={{ display: "block", fontSize: "0.82rem" }}
                        >
                          {item.quantity} × {formatKobo(item.unitPriceKobo)}
                        </span>
                      )}
                    </span>
                  </span>
                  <strong>{formatKobo(item.priceKobo)}</strong>
                </label>
              );
            })}
          </div>

          <dl className={styles.totals}>
            <div className={styles.totalRow}>
              <dt>Credit at your store</dt>
              <dd>{formatKobo(totals.itemsSubtotalKobo)}</dd>
            </div>
            <div className={styles.totalRow}>
              <dt>
                Service fee (VAT incl.)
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
                100% of the item price goes to your store as your Care Credits
                there. This small service fee covers payment processing and
                running Gumdrup, and includes {view.vatPercent}% VAT.
              </div>
            )}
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
            {busy
              ? "Starting payment…"
              : `Set aside ${formatKobo(totals.totalKobo)}`}
          </button>
        </section>
      )}

      {initialSelfBuyOptedIn !== undefined && !signedToken && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.sectionTitle}>Restock reminder</h2>
            <span className={styles.badge}>
              {reminderOptedIn ? "Reminder on" : "Off by default"}
            </span>
          </div>
          <p className={styles.muted}>
            One gentle nudge before your gifting cutoff if items remain
            uncovered. Never auto-charged.
          </p>

          <label className={styles.toggleRow}>
            <input
              type="checkbox"
              checked={reminderOptedIn}
              disabled={savingReminder}
              onChange={(e) =>
                handleToggleReminder(
                  e.target.checked,
                  e.target.checked ? true : false,
                )
              }
            />
            <span>Remind me before my restock day</span>
          </label>

          {reminderOptedIn && (
            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                checked={whatsappOptedIn}
                disabled={savingReminder}
                onChange={(e) =>
                  handleToggleReminder(true, e.target.checked)
                }
              />
              <span>Also send on WhatsApp</span>
            </label>
          )}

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
