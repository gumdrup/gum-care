"use client";

import { useState, useTransition } from "react";
import type {
  AdminPendingStorePayoutGroupDto,
  StorePayoutBatchDto,
} from "@/lib/care-pass/payouts";
import { formatKobo } from "@/lib/money";
import { markStorePayoutPaidAction } from "./actions";
import styles from "@/app/admin/stores/stores.module.css";

interface PayoutsClientProps {
  initialPendingGroups: AdminPendingStorePayoutGroupDto[];
  initialSettledPayouts: StorePayoutBatchDto[];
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

export function PayoutsClient({
  initialPendingGroups,
  initialSettledPayouts,
}: PayoutsClientProps) {
  const [pendingGroups, setPendingGroups] =
    useState<AdminPendingStorePayoutGroupDto[]>(initialPendingGroups);
  const [settledPayouts, setSettledPayouts] =
    useState<StorePayoutBatchDto[]>(initialSettledPayouts);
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
      setReferences((prev) => ({ ...prev, [storeId]: "" }));
      setSuccess(res.message);
    });
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <p className={styles.subtitle}>
          Partner stores receive <strong>100% of redeemed retail spend</strong>{" "}
          (0% commission). Pending across {pendingGroups.length}{" "}
          {pendingGroups.length === 1 ? "store" : "stores"}:{" "}
          <strong>{formatKobo(totalPendingKobo)}</strong>
        </p>
      </div>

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

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          Pending store payouts ({pendingGroups.length})
        </h2>

        {pendingGroups.length === 0 ? (
          <p className={styles.subtitle}>
            All completed Care Pass redemptions have been paid out.
          </p>
        ) : (
          <div className={styles.grid}>
            {pendingGroups.map((group) => {
              const revealed = Boolean(revealedBanks[group.storeId]);
              return (
                <article key={group.storeId} className={styles.itemCard}>
                  <div className={styles.cardTop}>
                    <h3 className={styles.cardTitle}>{group.storeName}</h3>
                    <span className={styles.badgeWarn}>
                      {formatKobo(group.pendingTotalKobo)}
                    </span>
                  </div>

                  <div className={styles.metaList}>
                    <span>
                      {group.pendingCount} verified{" "}
                      {group.pendingCount === 1 ? "redemption" : "redemptions"}
                      {group.pendingDeliveryCount > 0
                        ? ` · ${group.pendingDeliveryCount} Personal Shopper ${group.pendingDeliveryCount === 1 ? "delivery" : "deliveries"} (${formatKobo(group.pendingConciergeAllowanceKobo)})`
                        : ""}
                    </span>
                    <span>
                      Bank: {group.bankName} ••••{group.bankLast4}
                    </span>
                    {group.bankDetails && (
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
                          {revealed ? "Hide bank account" : "Reveal bank account"}
                        </button>
                        {revealed && (
                          <div
                            className={styles.metaList}
                            style={{ marginTop: "8px" }}
                          >
                            <span>
                              <strong>{group.bankDetails.bankName}</strong>
                            </span>
                            <span>
                              Account: {group.bankDetails.accountNumber}
                            </span>
                            <span>Name: {group.bankDetails.accountName}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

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
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          Settled payout history ({settledPayouts.length})
        </h2>
        {settledPayouts.length === 0 ? (
          <p className={styles.subtitle}>No store payouts recorded yet.</p>
        ) : (
          settledPayouts.map((batch) => (
            <div key={batch.id} className={styles.requestRow}>
              <div>
                <strong>{batch.storeName}</strong> ·{" "}
                <span className={styles.badgeOk}>
                  {formatKobo(batch.totalAmountKobo)}
                </span>
                <div className={styles.metaList}>
                  <span>
                    Ref: {batch.bankTransferReference} · {batch.redemptionCount}{" "}
                    {batch.redemptionCount === 1 ? "sale" : "sales"}
                    {batch.deliveryCount > 0
                      ? ` · ${batch.deliveryCount} ${batch.deliveryCount === 1 ? "delivery" : "deliveries"}`
                      : ""}{" "}
                    · {formatDateTime(batch.paidAt)}
                  </span>
                </div>
              </div>
              <span className={styles.badgeNeutral}>
                {batch.bankName} ••••{batch.bankLast4}
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
