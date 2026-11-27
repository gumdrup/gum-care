"use client";

import Link from "next/link";
import { useState } from "react";
import type { OwnerHistoryView } from "@/lib/records/service";
import styles from "./history.module.css";

interface HistoryClientProps {
  initialHistory: OwnerHistoryView;
}

function formatDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

export function HistoryClient({ initialHistory }: HistoryClientProps) {
  const [history, setHistory] = useState(initialHistory);
  const [savingPref, setSavingPref] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showDeleteBox, setShowDeleteBox] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  async function updatePref(patch: {
    showTopCarerPublicly?: boolean;
    selfBuyOptedIn?: boolean;
  }) {
    setSavingPref(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/me/history", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not save your preference.");
        return;
      }
      setHistory(payload as OwnerHistoryView);
      setMessage("Preference saved.");
    } catch {
      setError("Network error while saving preference.");
    } finally {
      setSavingPref(false);
    }
  }

  async function handleDeleteAccount() {
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch("/api/me/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: deleteConfirm.trim() }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not delete your account.");
        return;
      }
      window.location.assign("/?deleted=1");
    } catch {
      setError("Network error while deleting your data.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Your care history</h1>
        <p className={styles.subtitle}>
          Past care packages newest first — who showed up for you, your Top Carer,
          and your privacy controls.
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

      <section className={styles.card}>
        <div className={styles.cardTop}>
          <h2 className={styles.sectionTitle}>Top Carer</h2>
          <span className={styles.badge}>
            {history.showTopCarerPublicly ? "Public badge on" : "Private to you"}
          </span>
        </div>

        {history.topCarer ? (
          <div className={styles.highlightBox}>
            <p className={styles.highlightName}>{history.topCarer.displayName}</p>
            <p className={styles.muted}>
              Showed up in {history.topCarer.cyclesCount}{" "}
              {history.topCarer.cyclesCount === 1 ? "cycle" : "cycles"} over your
              last 6 cycles.
            </p>
          </div>
        ) : (
          <p className={styles.muted}>
            Your most consistent named giver over your last 6 cycles will appear
            here once gifts arrive. Counts cycles, never amounts.
          </p>
        )}

        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            checked={history.showTopCarerPublicly}
            disabled={savingPref}
            onChange={(e) =>
              updatePref({ showTopCarerPublicly: e.target.checked })
            }
          />
          <span>Show my Top Carer badge publicly on my Gumdrup care list</span>
        </label>
      </section>

      <section className={styles.card}>
        <div className={styles.cardTop}>
          <h2 className={styles.sectionTitle}>Buy it for myself</h2>
          <span className={styles.badge}>
            {history.selfBuyOptedIn ? "Reminder on" : "Off by default"}
          </span>
        </div>
        <p className={styles.muted}>
          Opt in to receive one gentle email about 10 days before your ship date
          with a link to fill any unpaid items yourself. No card is stored and
          nothing is ever charged automatically.
        </p>

        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            checked={history.selfBuyOptedIn}
            disabled={savingPref}
            onChange={(e) => updatePref({ selfBuyOptedIn: e.target.checked })}
          />
          <span>
            Email me before each ship date if my pack still has unpaid items so I
            can fill the gaps myself
          </span>
        </label>

        {history.username && (
          <Link href="/self-buy" className={styles.primaryLink}>
            Review unpaid items &amp; fill gaps now
          </Link>
        )}
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Past &amp; current packages</h2>
        {history.packages.length === 0 ? (
          <div className={styles.card}>
            <p className={styles.muted}>
              No gifted packages yet. Once items from your list are paid for,
              they&apos;ll appear here.
            </p>
          </div>
        ) : (
          history.packages.map((pkg) => (
            <article key={pkg.packageId} className={styles.card}>
              <div className={styles.cardTop}>
                <h3 className={styles.pkgTitle}>
                  Ships {formatDate(pkg.shipDate)}
                </h3>
                <span className={styles.badge}>
                  {pkg.status.replace(/_/g, " ")}
                </span>
              </div>

              <ul className={styles.itemList}>
                {pkg.items.map((item, idx) => (
                  <li
                    key={`${item.productId}-${idx}`}
                    className={styles.itemRow}
                  >
                    <div>
                      <strong>{item.name}</strong>
                      {item.note && (
                        <p className={styles.note}>&ldquo;{item.note}&rdquo;</p>
                      )}
                    </div>
                    <span className={styles.giverTag}>{item.giverLabel}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>Delete my list and data</h2>
        <p className={styles.muted}>
          Permanently removes your care list, private address, phone number, cycle
          dates, and profile details. Past payment totals stay anonymised only as
          required for accounting.
        </p>

        {!showDeleteBox ? (
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setShowDeleteBox(true)}
          >
            Delete my list and personal data
          </button>
        ) : (
          <div className={styles.deleteBox}>
            <label htmlFor="delete-confirm" className={styles.label}>
              Type <strong>DELETE</strong> to confirm
            </label>
            <input
              id="delete-confirm"
              type="text"
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="DELETE"
              className={styles.input}
            />
            <div className={styles.actionRow}>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={deleting || deleteConfirm.trim() !== "DELETE"}
                onClick={handleDeleteAccount}
              >
                {deleting ? "Deleting…" : "Confirm permanent deletion"}
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setShowDeleteBox(false);
                  setDeleteConfirm("");
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
