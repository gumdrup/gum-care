"use client";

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
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [savingPref, setSavingPref] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showDeleteBox, setShowDeleteBox] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  function togglePackage(packageId: string) {
    setExpandedIds((prev) => ({ ...prev, [packageId]: !prev[packageId] }));
  }

  async function updatePref(patch: { showTopCarerPublicly?: boolean }) {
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

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Past &amp; current baskets</h2>
        {history.packages.length === 0 ? (
          <div className={styles.card}>
            <p className={styles.muted}>
              No funded baskets yet. Once items from your basket are covered by
              loved ones or set aside by you, they&apos;ll appear here along
              with any kind notes.
            </p>
          </div>
        ) : (
          history.packages.map((pkg) => {
            const isOpen = Boolean(expandedIds[pkg.packageId]);
            const panelId = `basket-panel-${pkg.packageId}`;
            const countLabel =
              pkg.items.length > 0
                ? `${pkg.items.length} ${pkg.items.length === 1 ? "item" : "items"} purchased`
                : "Rollover Care Credits carried in";

            return (
              <article key={pkg.packageId} className={styles.card}>
                <button
                  type="button"
                  className={styles.pkgToggleBtn}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => togglePackage(pkg.packageId)}
                >
                  <div className={styles.pkgHeaderInfo}>
                    <h3 className={styles.pkgTitle}>
                      Cycle {formatDate(pkg.cycleStartDate)}
                    </h3>
                    <span className={styles.pkgSummaryMeta}>{countLabel}</span>
                  </div>
                  <div className={styles.pkgHeaderRight}>
                    {pkg.hasRolledInCredits && (
                      <span className={styles.badge}>Rolled-in Credits</span>
                    )}
                    <span className={styles.badge}>
                      {pkg.creditStatusLabel ?? pkg.status.replace(/_/g, " ")}
                    </span>
                    <span className={styles.pkgChevron}>
                      {isOpen ? "Hide" : "View"}
                    </span>
                  </div>
                </button>

                {isOpen && (
                  <div id={panelId} className={styles.pkgBody}>
                    {pkg.items.length > 0 ? (
                      <ul className={styles.itemList}>
                        {pkg.items.map((item, idx) => (
                          <li
                            key={`${item.productId}-${idx}`}
                            className={styles.itemRow}
                          >
                            <div className={styles.itemLeft}>
                              {item.photoUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={item.photoUrl}
                                  alt={item.name}
                                  className={styles.itemThumb}
                                />
                              ) : (
                                <div
                                  className={styles.itemThumbFallback}
                                  aria-hidden="true"
                                >
                                  {item.name.slice(0, 1).toUpperCase()}
                                </div>
                              )}
                              <div className={styles.itemDetails}>
                                <strong className={styles.itemName}>
                                  {item.name}
                                </strong>
                                <span className={styles.giverTag}>
                                  {item.giverLabel}
                                </span>
                                {item.note && (
                                  <p className={styles.noteBubble}>
                                    &ldquo;{item.note}&rdquo;
                                  </p>
                                )}
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={styles.muted}>
                        Rollover Care Credits carried into this cycle — ready to
                        use on your basket.
                      </p>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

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
