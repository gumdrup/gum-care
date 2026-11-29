"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import styles from "./install-app.module.css";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type PlatformTab = "ios" | "android" | "desktop";

interface InstallAppButtonProps {
  context: "my-list" | "partner";
  variant?: "sidebar" | "compact";
  onOpen?: () => void;
}

function detectPlatform(): PlatformTab {
  if (typeof navigator === "undefined") return "ios";
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  // iPadOS Safari reports Macintosh with touch points
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "ios";
  return "desktop";
}

function isRunningStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone = window.matchMedia?.(
    "(display-mode: standalone)",
  ).matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone,
  );
  return Boolean(mediaStandalone || iosStandalone);
}

function DownloadIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </svg>
  );
}

export function InstallAppButton({
  context,
  variant = "sidebar",
  onOpen,
}: InstallAppButtonProps) {
  const [open, setOpen] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [platform, setPlatform] = useState<PlatformTab>("ios");
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installDone, setInstallDone] = useState(false);

  useEffect(() => {
    setStandalone(isRunningStandalone());
    setPlatform(detectPlatform());

    function handleBeforeInstallPrompt(event: Event) {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    }

    function handleAppInstalled() {
      setDeferredPrompt(null);
      setInstallDone(true);
      setStandalone(true);
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (standalone && !open) {
    return null;
  }

  async function handleNativeInstall() {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallDone(true);
      }
      setDeferredPrompt(null);
    } finally {
      setInstalling(false);
    }
  }

  function handleTriggerClick() {
    onOpen?.();
    setOpen(true);
  }

  const title =
    context === "partner" ? "Save Gumdrup Partner" : "Save Gumdrup to your phone";
  const subtitle =
    context === "partner"
      ? "Open the Partner Portal in one tap for faster counter checkouts and delivery alerts."
      : "Open your basket and Care Pass in one tap straight from your home screen.";

  return (
    <>
      {variant === "compact" ? (
        <button
          type="button"
          className={styles.compactTrigger}
          aria-label="Save app to home screen"
          title="Save app to home screen"
          onClick={handleTriggerClick}
        >
          <DownloadIcon size={19} />
        </button>
      ) : (
        <button
          type="button"
          className={styles.sidebarTrigger}
          onClick={handleTriggerClick}
        >
          <DownloadIcon size={17} />
          <span>Save to home screen</span>
        </button>
      )}

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.overlay}
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpen(false);
            }}
          >
            <div
              className={styles.modal}
              role="dialog"
              aria-modal="true"
              aria-labelledby="install-app-modal-title"
            >
              <div className={styles.modalHeader}>
                <div className={styles.modalBrandRow}>
                  <Image
                    src="/brand/icon-192.png"
                    alt="Gumdrup app icon"
                    width={44}
                    height={44}
                    className={styles.appIcon}
                  />
                  <div>
                    <h2
                      id="install-app-modal-title"
                      className={styles.modalTitle}
                    >
                      {title}
                    </h2>
                    <p className={styles.modalSubtitle}>{subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.closeBtn}
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                >
                  ×
                </button>
              </div>

              {installDone && (
                <p className={styles.statusNote} role="status">
                  Gumdrup has been added to your home screen!
                </p>
              )}

              {deferredPrompt && !installDone && (
                <div className={styles.nativeInstallBox}>
                  <p className={styles.nativeInstallText}>
                    Your browser supports one-tap install:
                  </p>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={installing}
                    onClick={handleNativeInstall}
                  >
                    <DownloadIcon size={17} />
                    <span>
                      {installing ? "Installing…" : "Install Gumdrup now"}
                    </span>
                  </button>
                </div>
              )}

              <div
                className={styles.tabBar}
                role="tablist"
                aria-label="Choose your device"
              >
                {(
                  [
                    { id: "ios", label: "iPhone / iPad" },
                    { id: "android", label: "Android" },
                    { id: "desktop", label: "Desktop" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={platform === tab.id}
                    className={
                      platform === tab.id
                        ? `${styles.tabBtn} ${styles.tabBtnActive}`
                        : styles.tabBtn
                    }
                    onClick={() => setPlatform(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {platform === "ios" && (
                <ol className={styles.stepsList}>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>1</span>
                    <span>
                      Open this page in <strong>Safari</strong>. If you opened a
                      link inside WhatsApp or Instagram, tap{" "}
                      <span className={styles.inlineChip}>Open in Safari</span>{" "}
                      first.
                    </span>
                  </li>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>2</span>
                    <span>
                      Tap the{" "}
                      <span className={styles.inlineChip}>Share ↑</span> button
                      at the bottom of Safari.
                    </span>
                  </li>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>3</span>
                    <span>
                      Scroll down and tap{" "}
                      <span className={styles.inlineChip}>
                        Add to Home Screen
                      </span>
                      , then tap <strong>Add</strong>.
                    </span>
                  </li>
                </ol>
              )}

              {platform === "android" && (
                <ol className={styles.stepsList}>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>1</span>
                    <span>
                      Open this page in <strong>Chrome</strong>.
                    </span>
                  </li>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>2</span>
                    <span>
                      Tap the <span className={styles.inlineChip}>⋮ Menu</span>{" "}
                      button in the top-right corner.
                    </span>
                  </li>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>3</span>
                    <span>
                      Tap{" "}
                      <span className={styles.inlineChip}>
                        Add to Home screen
                      </span>{" "}
                      or <span className={styles.inlineChip}>Install app</span>,
                      then confirm <strong>Install</strong>.
                    </span>
                  </li>
                </ol>
              )}

              {platform === "desktop" && (
                <ol className={styles.stepsList}>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>1</span>
                    <span>
                      <strong>Chrome / Edge:</strong> Click the install icon in
                      the right side of the address bar, or open{" "}
                      <span className={styles.inlineChip}>⋮ Menu</span> →{" "}
                      <strong>Install Gumdrup</strong>.
                    </span>
                  </li>
                  <li className={styles.stepItem}>
                    <span className={styles.stepNum}>2</span>
                    <span>
                      <strong>Mac Safari:</strong> Click{" "}
                      <span className={styles.inlineChip}>File</span> →{" "}
                      <strong>Add to Dock</strong>.
                    </span>
                  </li>
                </ol>
              )}

              <button
                type="button"
                className={styles.doneBtn}
                onClick={() => setOpen(false)}
              >
                Got it
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
