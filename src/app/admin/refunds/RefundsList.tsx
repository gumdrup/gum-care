"use client";

import { useState } from "react";
import type { AdminRefundDueDto } from "@/app/api/admin/refunds/handlers";
import type { RefundDueStatus } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import styles from "./refunds.module.css";

interface RefundsListProps {
  initialRefunds: AdminRefundDueDto[];
}

const KIND_LABELS: Record<AdminRefundDueDto["kind"], string> = {
  item_unavailable: "Item already taken",
  delivery_not_needed: "Delivery already covered",
  packaging_not_needed: "Packaging already covered",
  personal_shopper_already_covered: "Personal Shopper already covered",
  amount_mismatch: "Amount mismatch",
};

const STATUS_LABELS: Record<RefundDueStatus, string> = {
  due: "Refund due",
  refunded: "Refunded",
  rolled: "Rolled to next box",
};

function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function RefundsList({ initialRefunds }: RefundsListProps) {
  const [refunds, setRefunds] = useState<AdminRefundDueDto[]>(initialRefunds);
  const [filter, setFilter] = useState<"all" | RefundDueStatus>("due");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const visible =
    filter === "all" ? refunds : refunds.filter((item) => item.status === filter);

  const dueCount = refunds.filter((item) => item.status === "due").length;

  async function markRefunded(id: string) {
    setBusyId(id);
    setMessage(null);
    try {
      const note = notes[id]?.trim() || undefined;
      const response = await fetch("/api/admin/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: "refunded", note }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMessage(payload.error ?? "Could not update refund entry.");
        return;
      }

      const resolvedAt = new Date().toISOString();
      setRefunds((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, status: "refunded", note: note ?? null, resolvedAt }
            : item,
        ),
      );
      setMessage("Marked as refunded.");
    } catch {
      setMessage("Network error — please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.wrap}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Refunds due</h1>
          <p className={styles.subtitle}>
            Late payments where another giver took the item, duplicate delivery fees,
            or amount mismatches. {dueCount} open{" "}
            {dueCount === 1 ? "entry" : "entries"}.
          </p>
        </div>

        <div className={styles.filters} role="tablist" aria-label="Filter refunds">
          {(["due", "all", "refunded", "rolled"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={filter === tab}
              className={filter === tab ? styles.filterActive : styles.filterBtn}
              onClick={() => setFilter(tab)}
            >
              {tab === "all"
                ? `All (${refunds.length})`
                : `${STATUS_LABELS[tab]} (${refunds.filter((r) => r.status === tab).length})`}
            </button>
          ))}
        </div>
      </header>

      {message && (
        <p className={styles.banner} role="status">
          {message}
        </p>
      )}

      {visible.length === 0 ? (
        <section className={styles.emptyState}>
          <p>No refund entries in this view.</p>
        </section>
      ) : (
        <>
          <div className={styles.mobileCards}>
            {visible.map((item) => (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <span
                    className={
                      item.status === "due"
                        ? styles.statusDue
                        : styles.statusResolved
                    }
                  >
                    {STATUS_LABELS[item.status]}
                  </span>
                  <strong className={styles.amount}>
                    {formatKobo(item.amountKobo)}
                  </strong>
                </div>

                <div className={styles.cardTitle}>{item.productName}</div>
                <div className={styles.cardMeta}>
                  <span>{KIND_LABELS[item.kind]}</span>
                  <span>{item.giverEmail}</span>
                  <span className={styles.mono}>Ref: {item.reference}</span>
                  <span>{formatDateTime(item.createdAt)}</span>
                </div>

                {item.note && <p className={styles.noteText}>Note: {item.note}</p>}

                {item.status === "due" && (
                  <div className={styles.actionRow}>
                    <input
                      type="text"
                      aria-label={`Refund note for ${item.reference}`}
                      placeholder="Optional refund reference or note"
                      value={notes[item.id] ?? ""}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      className={styles.noteInput}
                    />
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={busyId === item.id}
                      onClick={() => markRefunded(item.id)}
                    >
                      {busyId === item.id ? "Saving…" : "Mark refunded"}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>

          <div className={styles.desktopTableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Item &amp; reason</th>
                  <th>Giver email</th>
                  <th>Reference</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className={styles.cellStrong}>{item.productName}</div>
                      <div className={styles.cellMuted}>
                        {KIND_LABELS[item.kind]} · {formatDateTime(item.createdAt)}
                      </div>
                    </td>
                    <td>{item.giverEmail}</td>
                    <td className={styles.mono}>{item.reference}</td>
                    <td className={styles.cellStrong}>
                      {formatKobo(item.amountKobo)}
                    </td>
                    <td>
                      <span
                        className={
                          item.status === "due"
                            ? styles.statusDue
                            : styles.statusResolved
                        }
                      >
                        {STATUS_LABELS[item.status]}
                      </span>
                      {item.note && (
                        <div className={styles.cellMuted}>{item.note}</div>
                      )}
                    </td>
                    <td>
                      {item.status === "due" ? (
                        <div className={styles.desktopAction}>
                          <input
                            type="text"
                            aria-label={`Refund note for ${item.reference}`}
                            placeholder="Optional note"
                            value={notes[item.id] ?? ""}
                            onChange={(e) =>
                              setNotes((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            className={styles.noteInput}
                          />
                          <button
                            type="button"
                            className={styles.primaryBtn}
                            disabled={busyId === item.id}
                            onClick={() => markRefunded(item.id)}
                          >
                            {busyId === item.id ? "Saving…" : "Mark refunded"}
                          </button>
                        </div>
                      ) : (
                        <span className={styles.cellMuted}>
                          {item.resolvedAt ? formatDateTime(item.resolvedAt) : "Done"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
