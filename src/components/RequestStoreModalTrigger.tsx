"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { RequestStoreBox } from "@/components/RequestStoreBox";
import styles from "./request-store-box.module.css";

interface RequestStoreModalTriggerProps {
  label?: string;
  className?: string;
}

export function RequestStoreModalTrigger({
  label = "Request a beauty store →",
  className,
}: RequestStoreModalTriggerProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        className={
          className ? `${styles.inlineTrigger} ${className}` : styles.inlineTrigger
        }
        onClick={() => setOpen(true)}
      >
        {label}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.modalBackdrop}
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) setOpen(false);
            }}
          >
            <div
              className={styles.modalDialog}
              role="dialog"
              aria-modal="true"
              aria-label="Request a beauty store"
            >
              <button
                type="button"
                className={styles.modalCloseBtn}
                aria-label="Close modal"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
              <RequestStoreBox
                defaultOpen
                hideToggle
                hasNearbyStores={false}
                onClose={() => setOpen(false)}
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
