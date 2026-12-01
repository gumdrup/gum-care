"use client";

import Link from "next/link";
import { useState } from "react";
import styles from "@/app/my-list/history/history.module.css";

interface CancelReminderClientProps {
  token: string;
  kind: "giver" | "owner";
  email: string;
}

export function CancelReminderClient({
  token,
  kind,
  email,
}: CancelReminderClientProps) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/reminders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not cancel reminders.");
        return;
      }
      setDone(true);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.card}>
      {done ? (
        <>
          <h1 className={styles.title}>Reminders cancelled</h1>
          <p className={styles.muted}>
            {kind === "giver"
              ? `We've deleted your reminder contact details (${email}) and every pending reminder for this list.`
              : `We've turned off your "Set aside for myself" email reminders for ${email}.`}
          </p>
          <Link href="/" className={styles.primaryLink}>
            Back to Gumdrup
          </Link>
        </>
      ) : (
        <>
          <h1 className={styles.title}>Cancel email reminders?</h1>
          <p className={styles.muted}>
            {kind === "giver"
              ? `Pressing confirm below will stop all future Gumdrup reminders to ${email} for this list and delete your reminder contact details.`
              : `Pressing confirm below will stop all future "Set aside for myself" reminder emails to ${email}.`}
          </p>

          {error && (
            <p className={styles.bannerWarn} role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busy}
            onClick={handleConfirm}
          >
            {busy ? "Cancelling…" : "Confirm cancel reminders"}
          </button>
        </>
      )}
    </section>
  );
}
