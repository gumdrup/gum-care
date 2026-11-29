"use client";

import { useState, useTransition } from "react";
import type {
  AdminPendingStorePayoutGroupDto,
  StorePayoutBatchDto,
} from "@/lib/care-pass/payouts";
import { formatKobo } from "@/lib/money";
import type { AdminPendingRiderAdjustmentDto } from "@/lib/personal-shopper/service";
import {
  markStorePayoutPaidAction,
  reviewRiderAdjustmentAction,
} from "./actions";
import styles from "@/app/admin/stores/stores.module.css";

interface PayoutsClientProps {
  initialPendingGroups: AdminPendingStorePayoutGroupDto[];
  initialSettledPayouts: StorePayoutBatchDto[];
  initialPendingAdjustments?: AdminPendingRiderAdjustmentDto[];
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

type PayoutTab = "pending" | "history";

export function PayoutsClient({
  initialPendingGroups,
  initialSettledPayouts,
  initialPendingAdjustments = [],
}: PayoutsClientProps) {
  const [activeTab, setActiveTab] = useState<PayoutTab>("pending");
  const [pendingGroups, setPendingGroups] =
    useState<AdminPendingStorePayoutGroupDto[]>(initialPendingGroups);
  const [settledPayouts, setSettledPayouts] =
    useState<StorePayoutBatchDto[]>(initialSettledPayouts);
  const [pendingAdjustments, setPendingAdjustments] = useState<
    AdminPendingRiderAdjustmentDto[]
  >(initialPendingAdjustments);
  const [references, setReferences] = useState<Record<string, string>>({});
  const [revealedBanks, setRevealedBanks] = useState<Record<string, boolean>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const totalPendingKobo = pendingGroups.reduce(
    (sum, g) => sum + g.pendingTotalKobo,
    0,
  );
  const totalSettledKobo = settledPayouts.reduce(
    (sum, b) => sum + b.totalAmountKobo,
    0,
  );
  const pendingSalesCount = pendingGroups.reduce(
    (sum, g) => sum + g.pendingCount,
    0,
  );
  const pendingDeliveriesCount = pendingGroups.reduce(
    (sum, g) => sum + g.pendingDeliveryCount,
    0,
  );

  function handleMarkPaid(storeId: string) {
    setError(null);
    setSuccess(null);
    const ref = (references[storeId] ?? "").trim();
    if (ref.length < 3) {
      setError("Enter the bank transfer reference before marking paid.");
      return;
    }

    startTransition(async () => {
      const res = await markStorePayoutPaidAction({
        storeId,
        bankTransferReference: ref,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPendingGroups(res.pendingGroups);
      setSettledPayouts(res.settledPayouts);
      setPendingAdjustments(res.pendingAdjustments);
      setReferences((prev) => ({ ...prev, [storeId]: "" }));
      setSuccess(res.message);
    });
  }

  function handleReviewAdjustment(
    orderId: string,
    decision: "approved" | "rejected",
  ) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const res = await reviewRiderAdjustmentAction({ orderId, decision });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPendingGroups(res.pendingGroups);
      setSettledPayouts(res.settledPayouts);
      setPendingAdjustments(res.pendingAdjustments);
      setSuccess(res.message);
    });
  }

  return (
    <div className={styles.wrapper}>
      {/* Summary KPI Strip */}
      <section className={styles.kpiStrip} aria-label="Payout totals">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Pending settlement</span>
          <strong className={styles.kpiValue}>
            {formatKobo(totalPendingKobo)}
          </strong>
          <span className={styles.kpiMeta}>
            {pendingSalesCount} {pendingSalesCount === 1 ? "sale" : "sales"} ·{" "}
            {pendingDeliveriesCount}{" "}
            {pendingDeliveriesCount === 1 ? "delivery" : "deliveries"}
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Stores awaiting payout</span>
          <strong className={styles.kpiValue}>{pendingGroups.length}</strong>
          <span className={styles.kpiMeta}>
            Grouped per store for single bank transfer
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Settled to date</span>
          <strong className={styles.kpiValue}>
            {formatKobo(totalSettledKobo)}
          </strong>
          <span className={styles.kpiMeta}>
            {settledPayouts.length} recorded{" "}
            {settledPayouts.length === 1 ? "batch" : "batches"}
          </span>
        </article>
      </section>

      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      {/* Segmented Tab Bar */}
      <div className={styles.tabBar} role="tablist" aria-label="Payout views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "pending"}
          className={
            activeTab === "pending" ? styles.tabBtnActive : styles.tabBtn
          }
          onClick={() => setActiveTab("pending")}
        >
          Pending Settlement ({pendingGroups.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          className={
            activeTab === "history" ? styles.tabBtnActive : styles.tabBtn
          }
          onClick={() => setActiveTab("history")}
        >
          Settled History ({settledPayouts.length})
        </button>
      </div>

      {activeTab === "pending" ? (
        <div className={styles.wrapper}>
          {pendingAdjustments.length > 0 && (
            <section className={styles.card}>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>
                  Pending rider fare adjustments ({pendingAdjustments.length})
                </h2>
                <span className={styles.badgeWarn}>Review before payout</span>
              </div>
              <div className={styles.form} style={{ gap: "10px" }}>
                {pendingAdjustments.map((item) => (
                  <article key={item.orderId} className={styles.requestRow}>
                    <div className={styles.cardTop}>
                      <div>
                        <strong>{item.storeName}</strong> · {item.deliveryArea} (
                        {item.distanceKm.toFixed(1)} km)
                        <div className={styles.metaList}>
                          <span>
                            Allowance: {formatKobo(item.deliveryAllowanceKobo)}{" "}
                            · Actual fare:{" "}
                            {formatKobo(item.adjustment.actualFareKobo)} ·
                            Requested top-up:{" "}
                            <strong>
                              +{formatKobo(item.adjustment.requestedTopUpKobo)}
                            </strong>
                          </span>
                          {item.adjustment.note && (
                            <span>Note: {item.adjustment.note}</span>
                          )}
                          <span>
                            Submitted by {item.adjustment.requestedByEmail} ·{" "}
                            <a
                              href={item.adjustment.receiptPhotoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              View Bolt/inDrive receipt ↗
                            </a>
                          </span>
                        </div>
                      </div>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={isPending}
                          onClick={() =>
                            handleReviewAdjustment(item.orderId, "approved")
                          }
                        >
                          Approve +{formatKobo(item.adjustment.requestedTopUpKobo)}
                        </button>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={isPending}
                          onClick={() =>
                            handleReviewAdjustment(item.orderId, "rejected")
                          }
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {pendingGroups.length === 0 ? (
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>All stores are settled</h2>
              <p className={styles.subtitle}>
                Every completed Care Pass redemption and Personal Shopper
                delivery has been paid out.
              </p>
            </section>
          ) : (
            <div className={styles.twoCol}>
            {pendingGroups.map((group) => {
              const revealed = Boolean(revealedBanks[group.storeId]);
              const tillSpendKobo =
                group.pendingTotalKobo - group.pendingConciergeAllowanceKobo;
              return (
                <article key={group.storeId} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div>
                      <h2 className={styles.cardTitle}>{group.storeName}</h2>
                      <span className={styles.hint}>
                        {group.bankName} ••••{group.bankLast4}
                      </span>
                    </div>
                    <span className={styles.badgeWarn}>
                      {formatKobo(group.pendingTotalKobo)} due
                    </span>
                  </div>

                  <div className={styles.breakdownGrid}>
                    <div className={styles.breakdownCell}>
                      <span className={styles.kpiLabel}>Till spend (100%)</span>
                      <strong>{formatKobo(tillSpendKobo)}</strong>
                      <span className={styles.hint}>
                        {group.pendingCount}{" "}
                        {group.pendingCount === 1
                          ? "redemption"
                          : "redemptions"}
                      </span>
                    </div>
                    <div className={styles.breakdownCell}>
                      <span className={styles.kpiLabel}>
                        Concierge &amp; delivery
                      </span>
                      <strong>
                        {formatKobo(group.pendingConciergeAllowanceKobo)}
                      </strong>
                      <span className={styles.hint}>
                        {group.pendingDeliveryCount}{" "}
                        {group.pendingDeliveryCount === 1
                          ? "delivery"
                          : "deliveries"}
                      </span>
                    </div>
                  </div>

                  {group.bankDetails && (
                    <div className={styles.form} style={{ gap: "10px" }}>
                      <div>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() =>
                            setRevealedBanks((prev) => ({
                              ...prev,
                              [group.storeId]: !prev[group.storeId],
                            }))
                          }
                        >
                          {revealed ? "Hide bank account" : "Reveal bank details"}
                        </button>
                      </div>
                      {revealed && (
                        <div className={styles.bankRevealBox}>
                          <strong>{group.bankDetails.bankName}</strong>
                          <span>Account: {group.bankDetails.accountNumber}</span>
                          <span>Name: {group.bankDetails.accountName}</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className={styles.field}>
                    <label
                      htmlFor={`ref-${group.storeId}`}
                      className={styles.label}
                    >
                      Bank transfer reference
                    </label>
                    <input
                      id={`ref-${group.storeId}`}
                      type="text"
                      className={styles.input}
                      placeholder="e.g. NIP-20261128-0041"
                      value={references[group.storeId] ?? ""}
                      onChange={(e) =>
                        setReferences((prev) => ({
                          ...prev,
                          [group.storeId]: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={isPending}
                      onClick={() => handleMarkPaid(group.storeId)}
                    >
                      {isPending
                        ? "Saving…"
                        : `Mark ${formatKobo(group.pendingTotalKobo)} paid`}
                    </button>
                  </div>
                </article>
              );
            })}
            </div>
          )}
        </div>
      ) : (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>
              Settled payout batches ({settledPayouts.length})
            </h2>
          </div>

          {settledPayouts.length === 0 ? (
            <p className={styles.subtitle}>No store payouts recorded yet.</p>
          ) : (
            <>
              <div className={styles.mobileCards}>
                {settledPayouts.map((batch) => (
                  <article key={batch.id} className={styles.requestRow}>
                    <div>
                      <strong>{batch.storeName}</strong> ·{" "}
                      <span className={styles.badgeOk}>
                        {formatKobo(batch.totalAmountKobo)}
                      </span>
                      <div className={styles.metaList}>
                        <span>
                          Ref: {batch.bankTransferReference} ·{" "}
                          {batch.redemptionCount}{" "}
                          {batch.redemptionCount === 1 ? "sale" : "sales"}
                          {batch.deliveryCount > 0
                            ? ` · ${batch.deliveryCount} ${batch.deliveryCount === 1 ? "delivery" : "deliveries"}`
                            : ""}
                        </span>
                        <span>
                          {batch.bankName} ••••{batch.bankLast4} ·{" "}
                          {formatDateTime(batch.paidAt)}
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Partner store</th>
                      <th>Activity</th>
                      <th>Bank account</th>
                      <th>Transfer reference</th>
                      <th>Settled at</th>
                      <th className={styles.numCell}>Amount paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settledPayouts.map((batch) => (
                      <tr key={batch.id}>
                        <td>
                          <strong>{batch.storeName}</strong>
                        </td>
                        <td>
                          {batch.redemptionCount}{" "}
                          {batch.redemptionCount === 1 ? "sale" : "sales"}
                          {batch.deliveryCount > 0
                            ? ` · ${batch.deliveryCount} ${batch.deliveryCount === 1 ? "delivery" : "deliveries"}`
                            : ""}
                        </td>
                        <td>
                          {batch.bankName} ••••{batch.bankLast4}
                        </td>
                        <td>{batch.bankTransferReference}</td>
                        <td>{formatDateTime(batch.paidAt)}</td>
                        <td className={styles.numCell}>
                          <span className={styles.badgeOk}>
                            {formatKobo(batch.totalAmountKobo)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
