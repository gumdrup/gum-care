"use client";

import Link from "next/link";
import { useState } from "react";
import type { RootVendorPayableGroupDto } from "@/lib/fulfilment/service";
import { formatKobo } from "@/lib/money";
import styles from "../fulfilment.module.css";

interface PayablesClientProps {
  initialGroups: RootVendorPayableGroupDto[];
}

export function PayablesClient({ initialGroups }: PayablesClientProps) {
  const [groups, setGroups] = useState(initialGroups);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleMarkPaid(payableId: string) {
    const paymentReference = (refs[payableId] ?? "").trim();
    if (paymentReference.length < 2) {
      setError("Enter the bank transfer reference before marking paid.");
      return;
    }

    setBusyId(payableId);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/payables", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payableId, paymentReference }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not mark payable as paid.");
        return;
      }

      const refreshed = await fetch("/api/admin/payables");
      if (refreshed.ok) {
        const data = await refreshed.json();
        setGroups(data.groups ?? []);
      }
      setMessage("Marked paid — location admin now sees Vendor paid.");
    } catch {
      setError("Network error while updating payable.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Vendor payables</h1>
        <p className={styles.subtitle}>
          Grouped by vendor with decrypted bank details for manual bank transfer.
          Marking a payable paid updates the package to Vendor paid.
        </p>
      </header>

      {message && (
        <p className={styles.bannerOk} role="status">
          {message}
        </p>
      )}
      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}

      {groups.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.muted}>No vendor payables created yet.</p>
        </section>
      ) : (
        <div className={styles.stack}>
          {groups.map((group) => (
            <section key={group.vendorId} className={styles.card}>
              <div className={styles.cardTop}>
                <div>
                  <h2 className={styles.sectionTitle}>{group.vendorName}</h2>
                  <p className={styles.muted}>
                    {group.city} · Managed by {group.ownerAdminEmail}
                  </p>
                </div>
                <span
                  className={
                    group.unpaidTotalKobo > 0 ? styles.badgeWarn : styles.badgeOk
                  }
                >
                  Unpaid: {formatKobo(group.unpaidTotalKobo)}
                </span>
              </div>

              <div className={styles.innerBox}>
                <strong className={styles.label}>Decrypted bank details (root only)</strong>
                {group.bankDetails ? (
                  <>
                    <p className={styles.muted}>
                      Bank: <strong>{group.bankDetails.bankName}</strong>
                    </p>
                    <p className={styles.muted}>
                      Account number:{" "}
                      <strong className={styles.mono}>
                        {group.bankDetails.accountNumber}
                      </strong>
                    </p>
                    <p className={styles.muted}>
                      Account name: <strong>{group.bankDetails.accountName}</strong>
                    </p>
                  </>
                ) : (
                  <p className={styles.muted}>
                    {group.bankName} ••••{group.bankLast4} (bank details could
                    not be decrypted — check server encryption key configuration)
                  </p>
                )}
              </div>

              <ul className={styles.rowList}>
                {group.payables.map((payable) => (
                  <li key={payable.id} className={styles.rowItem}>
                    <div className={styles.stack} style={{ gap: "8px", flex: 1 }}>
                      <div className={styles.cardTop}>
                        <Link
                          href={`/admin/packages/${payable.packageId}`}
                          className={styles.backLink}
                          style={{ minHeight: "auto" }}
                        >
                          Package #{payable.packageId.slice(-8)}
                        </Link>
                        <strong>{formatKobo(payable.totalCostKobo)}</strong>
                      </div>
                      <p className={styles.muted}>
                        {payable.lines
                          .map(
                            (l) =>
                              `${l.name} ×${l.quantity} (${formatKobo(l.lineTotalKobo)})`,
                          )
                          .join(" · ")}
                      </p>

                      {payable.status === "unpaid" ? (
                        <div className={styles.actionGroup}>
                          <input
                            type="text"
                            aria-label={`Transfer reference for package ${payable.packageId}`}
                            placeholder="Bank transfer reference"
                            value={refs[payable.id] ?? ""}
                            onChange={(e) =>
                              setRefs((prev) => ({
                                ...prev,
                                [payable.id]: e.target.value,
                              }))
                            }
                            className={styles.input}
                          />
                          <button
                            type="button"
                            className={styles.primaryBtn}
                            disabled={busyId === payable.id}
                            onClick={() => handleMarkPaid(payable.id)}
                          >
                            {busyId === payable.id ? "Saving…" : "Mark paid"}
                          </button>
                        </div>
                      ) : (
                        <p className={styles.muted}>
                          <span className={styles.badgeOk}>Paid</span> Ref:{" "}
                          <span className={styles.mono}>
                            {payable.paymentReference}
                          </span>
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
