"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import styles from "./ConfirmDialog.module.css";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "warning" for destructive/irreversible actions (warm amber tonal); "primary" for high-impact updates. */
  tone?: "warning" | "primary";
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface PendingRequest {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const fn = useContext(ConfirmContext);
  if (!fn) {
    throw new Error("useConfirm must be used inside <ConfirmProvider>.");
  }
  return fn;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const settle = useCallback((result: boolean) => {
    setPending((current) => {
      if (current) current.resolve(result);
      return null;
    });
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending((prev) => {
        if (prev) prev.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  useEffect(() => {
    if (!pending) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const raf = window.requestAnimationFrame(() => cancelBtnRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        settle(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pending, settle]);

  const tone = pending?.options.tone ?? "warning";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.overlay}
            onClick={(e) => {
              if (e.target === e.currentTarget) settle(false);
            }}
          >
            <div
              className={styles.dialog}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={titleId}
              aria-describedby={pending.options.description ? descId : undefined}
            >
              {tone === "warning" && (
                <span className={styles.badge}>Please confirm</span>
              )}
              <h2 id={titleId} className={styles.title}>
                {pending.options.title}
              </h2>
              {pending.options.description && (
                <p id={descId} className={styles.description}>
                  {pending.options.description}
                </p>
              )}
              <div className={styles.actions}>
                <button
                  ref={cancelBtnRef}
                  type="button"
                  className={styles.cancelBtn}
                  onClick={() => settle(false)}
                >
                  {pending.options.cancelLabel ?? "Cancel"}
                </button>
                <button
                  type="button"
                  className={
                    tone === "primary" ? styles.primaryBtn : styles.warningBtn
                  }
                  onClick={() => settle(true)}
                >
                  {pending.options.confirmLabel ?? "Confirm"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </ConfirmContext.Provider>
  );
}
