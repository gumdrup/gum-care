"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import styles from "./admin.module.css";

export interface ShortcutModalItem {
  href: string;
  title: string;
  description: string;
  badgeText?: string;
  badgeWarn?: boolean;
}

interface OverviewShortcutsModalProps {
  items: ShortcutModalItem[];
  attentionCount: number;
}

export function OverviewShortcutsModal({
  items,
  attentionCount,
}: OverviewShortcutsModalProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className={styles.shortcutTrigger}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open operations shortcuts"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
        <span>Shortcuts</span>
        {attentionCount > 0 && (
          <span className={styles.countPillWarn}>{attentionCount}</span>
        )}
      </button>

      {open && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="shortcuts-modal-title" className={styles.sectionHeading}>
                  Operations shortcuts
                </h2>
                <p className={styles.sectionSubtext}>
                  Jump directly to any Gumdrup admin workspace.
                </p>
              </div>
              <button
                type="button"
                className={styles.modalCloseBtn}
                aria-label="Close shortcuts"
                onClick={() => setOpen(false)}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6l-12 12" />
                </svg>
              </button>
            </div>

            <div className={styles.actionGrid}>
              {items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={styles.quickCard}
                  onClick={() => setOpen(false)}
                >
                  <div className={styles.quickCardTop}>
                    <span className={styles.quickCardTitle}>{item.title}</span>
                    {item.badgeText && (
                      <span
                        className={
                          item.badgeWarn
                            ? styles.countPillWarn
                            : styles.countPill
                        }
                      >
                        {item.badgeText}
                      </span>
                    )}
                  </div>
                  <span className={styles.quickCardDesc}>
                    {item.description}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
