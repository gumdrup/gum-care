"use client";

import { useState, useTransition } from "react";
import { formatKobo } from "@/lib/money";
import type { AdminPendingRiderAdjustmentDto } from "@/lib/personal-shopper/service";
import type { StoreReconciliationDto } from "@/lib/reconciliation/service";
import { reviewRiderAdjustmentAction } from "./actions";
import styles from "@/app/admin/stores/stores.module.css";

interface PayoutsClientProps {
  stores: StoreReconciliationDto[];
  initialPendingAdjustments: AdminPendingRiderAdjustmentDto[];
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);
}

export function PayoutsClient({ stores, initialPendingAdjustments }: PayoutsClientProps) {
  const [pendingAdjustments, setPendingAdjustments] = useState(initialPendingAdjustments);
  const [openStoreId, setOpenStoreId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const totals = stores.reduce(
    (acc, s) => ({
      settled: acc.settled + s.giftsSettledKobo,
      redeemed: acc.redeemed + s.creditRedeemedKobo,
      outstanding: acc.outstanding + s.outstandingCreditKobo,
      revenue: acc.revenue + s.gumdrupRevenueKobo,
    }),
    { settled: 0, redeemed: 0, outstanding: 0, revenue: 0 },
  );

  function review(orderId: string, decision: "approved" | "rejected") {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await reviewRiderAdjustmentAction({ orderId, decision });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPendingAdjustments(result.pendingAdjustments);
      setSuccess(result.message);
    });
  }

  return (
    <div className={styles.wrapper}>
      <section className={styles.kpiStrip} aria-label="Network totals">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Settled to stores</span>
          <strong className={styles.kpiValue}>{formatKobo(totals.settled)}</strong>
          <span className={styles.kpiMeta}>Split at payment</span>
        </article>
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Credit redeemed</span>
          <strong className={styles.kpiValue}>{formatKobo(totals.redeemed)}</strong>
          <span className={styles.kpiMeta}>At tills and deliveries</span>
        </article>
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Credit stores owe customers</span>
          <strong className={styles.kpiValue}>{formatKobo(totals.outstanding)}</strong>
          <span className={styles.kpiMeta}>Gumdrup revenue: {formatKobo(totals.revenue)}</span>
        </article>
      </section>

      {error && <p className={styles.bannerWarn} role="alert">{error}</p>}
      {success && <p className={styles.bannerOk} role="status">{success}</p>}

      {pendingAdjustments.length > 0 && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>Rider fare top-ups to review ({pendingAdjustments.length})</h2>
          </div>
          <p className={styles.hint}>
            Approved amounts come from her delivery credit at the store first, then she pays the rest. All of it belongs to the store.
          </p>
          {pendingAdjustments.map((item) => (
            <article key={item.orderId} className={styles.requestRow}>
              <strong>
                {item.storeName} · {item.deliveryArea} ({item.distanceKm.toFixed(1)} km)
              </strong>
              <div className={styles.metaList}>
                <span>
                  Delivery cost {formatKobo(item.deliveryCostKobo)} · Actual fare {formatKobo(item.adjustment.actualFareKobo)} ·
                  Requested +{formatKobo(item.adjustment.requestedTopUpKobo)}
                </span>
                {item.adjustment.note && <span>Note: {item.adjustment.note}</span>}
                <span>
                  {item.adjustment.requestedByEmail} ·{" "}
                  <a href={item.adjustment.receiptPhotoUrl} target="_blank" rel="noopener noreferrer">
                    View receipt
                  </a>
                </span>
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.primaryBtn} disabled={isPending} onClick={() => review(item.orderId, "approved")}>
                  Approve +{formatKobo(item.adjustment.requestedTopUpKobo)}
                </button>
                <button type="button" className={styles.secondaryBtn} disabled={isPending} onClick={() => review(item.orderId, "rejected")}>
                  Decline
                </button>
              </div>
            </article>
          ))}
        </section>
      )}

      {stores.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.subtitle}>No stores have taken payment yet.</p>
        </section>
      ) : (
        <div className={styles.grid}>
          {stores.map((store) => (
            <article key={store.storeId} className={styles.card}>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>{store.storeName}</h2>
                <span className={styles.badgeNeutral}>{formatKobo(store.outstandingCreditKobo)} owed</span>
              </div>
              <div className={styles.breakdownGrid}>
                <div className={styles.breakdownCell}>
                  <span className={styles.label}>Gifts settled</span>
                  <strong>{formatKobo(store.giftsSettledKobo)}</strong>
                  <span className={styles.subText}>{store.settledPaymentCount} payments</span>
                </div>
                <div className={styles.breakdownCell}>
                  <span className={styles.label}>Credit redeemed</span>
                  <strong>{formatKobo(store.creditRedeemedKobo)}</strong>
                </div>
                <div className={styles.breakdownCell}>
                  <span className={styles.label}>Adjustments</span>
                  <strong>{formatKobo(store.creditAdjustedKobo)}</strong>
                </div>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setOpenStoreId((prev) => (prev === store.storeId ? null : store.storeId))}
                >
                  {openStoreId === store.storeId ? "Hide payments" : "Recent payments"}
                </button>
              </div>
              {openStoreId === store.storeId && (
                <div className={styles.metaList}>
                  {store.recentPayments.length === 0 && <span>No payments yet.</span>}
                  {store.recentPayments.map((p) => (
                    <span key={p.reference}>
                      {formatDate(p.paidAt)} · {formatKobo(p.storeShareKobo)} to store · {formatKobo(p.gumdrupShareKobo)} Gumdrup · ref{" "}
                      {p.providerReference ?? "pending"}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
