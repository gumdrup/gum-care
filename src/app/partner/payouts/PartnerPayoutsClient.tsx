"use client";

import { useState } from "react";
import type { PartnerStorePayoutOverviewDto } from "@/lib/care-pass/payouts";
import { formatKobo } from "@/lib/money";
import styles from "../partner.module.css";

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

interface PartnerPayoutsClientProps {
  overview: PartnerStorePayoutOverviewDto;
}

export function PartnerPayoutsClient({ overview }: PartnerPayoutsClientProps) {
  const [subTab, setSubTab] = useState<"redemptions" | "deliveries" | "history">(
    "redemptions",
  );

  return (
    <div className={styles.stack}>
      <div className={styles.metricsGrid}>
        <div className={styles.metricCard}>
          <span className={styles.label}>Pending payout</span>
          <span className={styles.metricValue}>
            {formatKobo(overview.pendingTotalKobo)}
          </span>
          <span className={styles.storeMeta}>
            {overview.pendingRedemptions.length}{" "}
            {overview.pendingRedemptions.length === 1 ? "sale" : "sales"}
            {overview.pendingDeliveries.length > 0
              ? ` · ${overview.pendingDeliveries.length} ${overview.pendingDeliveries.length === 1 ? "delivery" : "deliveries"}`
              : ""}
          </span>
        </div>
        <div className={styles.metricCard}>
          <span className={styles.label}>Paid out to date</span>
          <span className={styles.metricValue}>
            {formatKobo(overview.settledTotalKobo)}
          </span>
          <span className={styles.storeMeta}>
            {overview.bankName} ••••{overview.bankLast4}
          </span>
        </div>
      </div>

      <div
        className={styles.subTabBar}
        role="tablist"
        aria-label="Store payout sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "redemptions"}
          className={
            subTab === "redemptions"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("redemptions")}
        >
          <span>Pending Redemptions</span>
          <span className={styles.badgeNeutral}>
            {overview.pendingRedemptions.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "deliveries"}
          className={
            subTab === "deliveries"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("deliveries")}
        >
          <span>Pending Deliveries</span>
          <span className={styles.badgeNeutral}>
            {overview.pendingDeliveries.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "history"}
          className={
            subTab === "history"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("history")}
        >
          <span>Payout History</span>
          <span className={styles.badgeNeutral}>
            {overview.payoutHistory.length}
          </span>
        </button>
      </div>

      {subTab === "redemptions" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Pending redemptions</h2>
          {overview.pendingRedemptions.length === 0 ? (
            <p className={styles.subtitle}>No unpaid redemptions queued.</p>
          ) : (
            <div className={styles.list}>
              {overview.pendingRedemptions.map((item) => (
                <div key={item.id} className={styles.listRow}>
                  <div>
                    <strong>{item.receiptCode}</strong> ·{" "}
                    {item.recipientFirstName}
                    <div className={styles.storeMeta}>
                      {formatDateTime(item.completedAt)}
                    </div>
                  </div>
                  <strong>{formatKobo(item.amountKobo)}</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {subTab === "deliveries" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Pending deliveries</h2>
          {overview.pendingDeliveries.length === 0 ? (
            <p className={styles.subtitle}>
              No unpaid deliveries queued yet.
            </p>
          ) : (
            <div className={styles.list}>
              {overview.pendingDeliveries.map((del) => (
                <div key={del.id} className={styles.listRow}>
                  <div>
                    <strong>{del.deliveryArea}</strong> ·{" "}
                    {del.distanceKm.toFixed(1)} km
                    <div className={styles.storeMeta}>
                      Concierge {formatKobo(del.conciergeFeeKobo)} + Delivery{" "}
                      {formatKobo(del.deliveryAllowanceKobo)}
                      {del.approvedRiderAdjustmentKobo > 0
                        ? ` + Rider adj. ${formatKobo(del.approvedRiderAdjustmentKobo)}`
                        : ""}{" "}
                      · {formatDateTime(del.deliveredAt)}
                    </div>
                  </div>
                  <strong>{formatKobo(del.totalKobo)}</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {subTab === "history" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Bank payout history</h2>
          {overview.payoutHistory.length === 0 ? (
            <p className={styles.subtitle}>No completed payouts yet.</p>
          ) : (
            <div className={styles.list}>
              {overview.payoutHistory.map((batch) => (
                <div key={batch.id} className={styles.listRow}>
                  <div>
                    <strong>{batch.bankTransferReference}</strong>{" "}
                    <span className={styles.badgeOk}>Paid</span>
                    <div className={styles.storeMeta}>
                      {batch.redemptionCount}{" "}
                      {batch.redemptionCount === 1
                        ? "redemption"
                        : "redemptions"}{" "}
                      · {formatDateTime(batch.paidAt)}
                    </div>
                  </div>
                  <strong>{formatKobo(batch.totalAmountKobo)}</strong>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
