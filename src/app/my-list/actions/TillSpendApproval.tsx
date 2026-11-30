"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatKobo } from "@/lib/money";
import type { TillSpendDto } from "@/lib/personal-shopper/till-spend";
import styles from "../my-list.module.css";

interface TillSpendApprovalProps {
  orderId: string;
  storeName: string;
  spend: TillSpendDto;
  setError: (message: string | null) => void;
  setSuccess: (message: string | null) => void;
}

/**
 * The store's till total and receipt for her Personal Shopper delivery. She
 * approves it here (no PIN, no time limit), or tells Gumdrup something's wrong.
 */
export function TillSpendApproval({ orderId, storeName, spend, setError, setSuccess }: TillSpendApprovalProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  async function send(body: Record<string, unknown>) {
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await fetch("/api/me/personal-shopper/till-spend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, submittedAt: spend.submittedAt, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not save your answer right now.");
        // A newer amount from the store, or already answered: show the latest.
        if (res.status === 409) router.refresh();
        return;
      }
      setSuccess(data.message ?? "Saved.");
      setDeclining(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const amount = formatKobo(spend.amountKobo);

  if (spend.status === "approved") {
    return (
      <div role="status" className={styles.bannerSuccess}>
        You approved {amount} at {storeName}
        {spend.receiptCode ? ` (receipt ${spend.receiptCode})` : ""}.
      </div>
    );
  }

  if (spend.status === "declined") {
    return (
      <div role="status" className={styles.tillSpendCard}>
        <strong>You said something&apos;s wrong with {amount}.</strong>
        <span className={styles.hint}>
          Nothing was taken from your credit. Gumdrup and {storeName} are checking the receipt; you&apos;ll be asked
          again if the store sends a corrected amount.
        </span>
      </div>
    );
  }

  return (
    <div className={styles.tillSpendCard} role="group" aria-label={`Approve ${amount} at ${storeName}`}>
      <div className={styles.tillSpendHead}>
        <a
          href={spend.receiptPhotoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.tillSpendReceiptLink}
          aria-label="Open the till receipt photo"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={spend.receiptPhotoUrl} alt="Till receipt" className={styles.tillSpendReceipt} />
        </a>
        <div className={styles.tillSpendText}>
          <strong>
            {storeName} used {amount} of your credit
          </strong>
          <span className={styles.hint}>
            Check the till receipt (tap to enlarge). Approving takes {amount} from your credit at {storeName}, just
            like paying at the till.
          </span>
        </div>
      </div>

      {declining ? (
        <div className={styles.form}>
          <label className={styles.field}>
            <span className={styles.label}>What&apos;s wrong?</span>
            <input
              type="text"
              className={styles.input}
              maxLength={300}
              placeholder="e.g. I only got 2 of the 3 items"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className={styles.rowActions}>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={busy || reason.trim().length < 3}
              onClick={() => void send({ decision: "decline", reason: reason.trim() })}
            >
              {busy ? "Sending…" : "Send to Gumdrup"}
            </button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setDeclining(false)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.rowActions}>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy}
            onClick={() => void send({ decision: "approve" })}
          >
            {busy ? "Approving…" : `Approve ${amount}`}
          </button>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setDeclining(true)}>
            Something&apos;s wrong
          </button>
        </div>
      )}
    </div>
  );
}
