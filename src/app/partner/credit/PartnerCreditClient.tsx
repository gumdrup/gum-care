"use client";

import { useState } from "react";
import { formatKobo } from "@/lib/money";
import type { PartnerStoreLedgerDto } from "@/lib/reconciliation/service";
import styles from "../partner.module.css";

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);
}

const KIND_LABEL = { gift: "Gift", delivery_shortfall: "Delivery", rider_topup: "Rider top-up" } as const;

export function PartnerCreditClient({ ledger }: { ledger: PartnerStoreLedgerDto }) {
  const [subTab, setSubTab] = useState<"redemptions" | "payments">("redemptions");
  const r = ledger.reconciliation;

  return (
    <div className={styles.stack}>
      <p className={styles.bannerInfo}>
        Gumdrup never holds your money. Each gift is paid straight to your bank account when a
        friend pays. Customers then spend that credit at your till.
      </p>

      <div className={styles.metricsGrid}>
        <div className={styles.metricCard}>
          <span className={styles.label}>Credit you owe customers</span>
          <span className={styles.metricValue}>{formatKobo(r.outstandingCreditKobo)}</span>
          <span className={styles.storeMeta}>Goods and delivery credit not yet spent</span>
        </div>
        <div className={styles.metricCard}>
          <span className={styles.label}>Paid to your account</span>
          <span className={styles.metricValue}>{formatKobo(r.giftsSettledKobo)}</span>
          <span className={styles.storeMeta}>
            {r.settledPaymentCount} {r.settledPaymentCount === 1 ? "payment" : "payments"}
          </span>
        </div>
        <div className={styles.metricCard}>
          <span className={styles.label}>Redeemed at your till</span>
          <span className={styles.metricValue}>{formatKobo(r.creditRedeemedKobo)}</span>
          <span className={styles.storeMeta}>Including Personal Shopper deliveries</span>
        </div>
      </div>

      <div className={styles.subTabBar} role="tablist" aria-label="Credit sections">
        {(
          [
            ["redemptions", "Redemptions", ledger.redemptions.length],
            ["payments", "Payments received", r.recentPayments.length],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={subTab === key}
            className={subTab === key ? `${styles.subTabBtn} ${styles.subTabBtnActive}` : styles.subTabBtn}
            onClick={() => setSubTab(key)}
          >
            <span>{label}</span>
            <span className={styles.badgeNeutral}>{count}</span>
          </button>
        ))}
      </div>

      {subTab === "redemptions" ? (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Redemptions</h2>
          {ledger.redemptions.length === 0 ? (
            <p className={styles.subtitle}>No redemptions yet.</p>
          ) : (
            <div className={styles.list}>
              {ledger.redemptions.map((item) => (
                <div key={item.id} className={styles.listRow}>
                  <div>
                    <strong>{item.receiptCode ?? "Receipt"}</strong> · {item.recipientFirstName}
                    <div className={styles.storeMeta}>
                      {formatDateTime(item.completedAt)} · Till {formatKobo(item.tillAmountKobo)}
                      {item.counterShortfallKobo > 0 ? ` · ${formatKobo(item.counterShortfallKobo)} paid at counter` : ""}
                    </div>
                  </div>
                  <strong>{formatKobo(item.redeemedKobo)}</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Payments received</h2>
          {r.recentPayments.length === 0 ? (
            <p className={styles.subtitle}>No payments yet.</p>
          ) : (
            <div className={styles.list}>
              {r.recentPayments.map((p) => (
                <div key={p.reference} className={styles.listRow}>
                  <div>
                    <strong>{KIND_LABEL[p.kind]}</strong>
                    <div className={styles.storeMeta}>
                      {formatDateTime(p.paidAt)} · Ref {p.providerReference ?? p.reference}
                    </div>
                  </div>
                  <strong>{formatKobo(p.storeShareKobo)}</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
