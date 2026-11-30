"use client";

import { useState, type FormEvent } from "react";
import type { AdminRefundDueDto } from "@/app/api/admin/refunds/handlers";
import type { RefundDueStatus } from "@/lib/db/collections";
import { formatKobo, nairaToKobo } from "@/lib/money";
import styles from "./refunds.module.css";

interface RefundsListProps {
  initialRefunds: AdminRefundDueDto[];
}

const KIND_LABELS: Record<AdminRefundDueDto["kind"], string> = {
  amount_mismatch: "Amount mismatch",
  split_not_applied: "Store split not confirmed",
};

const STATUS_LABELS: Record<RefundDueStatus, string> = {
  due: "Needs review",
  refunded: "Resolved",
};

/**
 * Root-only manual refund. The store returns the money under the store agreement; this
 * records the matching negative adjustment on her credit at that store, with a note.
 */
function ManualRefundForm() {
  const [orderReference, setOrderReference] = useState("");
  const [kind, setKind] = useState<"goods" | "delivery">("goods");
  const [amountNaira, setAmountNaira] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const naira = Number(amountNaira);
    if (!Number.isFinite(naira) || naira <= 0) {
      setMessage("Enter an amount above zero.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/admin/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderReference: orderReference.trim(), kind, amountKobo: nairaToKobo(naira), note }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMessage(payload.error ?? "Could not record the refund.");
        return;
      }
      setMessage(`Recorded. Her ${kind} credit at ${payload.storeName} is now ${formatKobo(payload.balanceAfterKobo)}.`);
      setOrderReference("");
      setAmountNaira("");
      setNote("");
    } catch {
      setMessage("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Record a manual refund</h2>
      <p className={styles.cardMeta}>
        Refunds are never automatic. Once the store has returned the money, record it here so her
        credit at that store goes down by the same amount. The note goes into the audit log.
      </p>
      <form onSubmit={submit}>
        <input
          className={styles.noteInput}
          placeholder="Order reference"
          value={orderReference}
          onChange={(e) => setOrderReference(e.target.value)}
          required
        />
        <select className={styles.noteInput} value={kind} onChange={(e) => setKind(e.target.value === "delivery" ? "delivery" : "goods")}>
          <option value="goods">Goods credit</option>
          <option value="delivery">Delivery credit</option>
        </select>
        <input
          className={styles.noteInput}
          type="number"
          min="1"
          step="1"
          placeholder="Amount (₦)"
          value={amountNaira}
          onChange={(e) => setAmountNaira(e.target.value)}
          required
        />
        <input
          className={styles.noteInput}
          placeholder="Note (why, and how the store refunded)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required
        />
        <div className={styles.actionRow}>
          <button type="submit" className={styles.primaryBtn} disabled={busy}>
            {busy ? "Saving…" : "Record refund"}
          </button>
        </div>
      </form>
      {message && <p className={styles.banner}>{message}</p>}
    </section>
  );
}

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
          <h1 className={styles.title}>Refunds</h1>
          <p className={styles.subtitle}>
            Manual refunds, and payments whose amount did not match the order.{" "}
            {dueCount} open {dueCount === 1 ? "mismatch" : "mismatches"}.
          </p>
        </div>

        <div className={styles.filters} role="tablist" aria-label="Filter refunds">
          {(["due", "all", "refunded"] as const).map((tab) => (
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

      <ManualRefundForm />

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
