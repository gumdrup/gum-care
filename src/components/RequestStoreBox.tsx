"use client";

import { useEffect, useId, useState } from "react";
import styles from "./request-store-box.module.css";

interface RequestStoreBoxProps {
  defaultArea?: string;
  defaultCity?: string;
  lat?: number | null;
  lng?: number | null;
  hasNearbyStores?: boolean;
}

export function RequestStoreBox({
  defaultArea = "",
  defaultCity = "",
  lat = null,
  lng = null,
  hasNearbyStores = true,
}: RequestStoreBoxProps) {
  const storeInputId = useId();
  const areaInputId = useId();
  const panelId = useId();

  const [open, setOpen] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [area, setArea] = useState(defaultArea);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (defaultArea) {
      setArea(defaultArea);
    }
  }, [defaultArea]);

  async function handleSubmit() {
    setFeedback(null);
    const trimmedStore = storeName.trim();
    const trimmedArea = area.trim();

    if (trimmedStore.length < 2) {
      setFeedback({
        kind: "err",
        text: "Enter the name of the pharmacy or supermarket you'd like to shop at.",
      });
      return;
    }
    if (trimmedArea.length < 2) {
      setFeedback({
        kind: "err",
        text: "Enter the area or neighbourhood where the store is located.",
      });
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/stores/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeName: trimmedStore,
          area: trimmedArea,
          city: defaultCity.trim() || trimmedArea,
          ...(typeof lat === "number" && typeof lng === "number"
            ? { lat, lng }
            : {}),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFeedback({
          kind: "err",
          text: data.error ?? "Could not save your store request right now.",
        });
        return;
      }
      setStoreName("");
      setFeedback({
        kind: "ok",
        text: `Thanks! We've logged "${trimmedStore}" in ${trimmedArea} for our partnership team.`,
      });
    } catch {
      setFeedback({
        kind: "err",
        text: "Network error while sending your store request.",
      });
    } finally {
      setBusy(false);
    }
  }

  const toggleLabel = hasNearbyStores
    ? "Prefer another pharmacy or supermarket? Request a store"
    : "Don't see your favourite store nearby? Request a store";

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.toggleBtn}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={styles.toggleLead}>
          <svg
            className={styles.storeIcon}
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 9l1.5-5h15L21 9" />
            <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
            <path d="M5 12v8h14v-8" />
            <path d="M10 20v-5h4v5" />
          </svg>
          <span>{toggleLabel}</span>
        </span>
        <span className={styles.toggleChevron}>{open ? "Hide" : "Request"}</span>
      </button>

      {open && (
        <div
          id={panelId}
          className={styles.box}
          role="region"
          aria-label="Request a partner store"
        >
          <div className={styles.header}>
            <span className={styles.kicker}>Request a store</span>
            <h3 className={styles.title}>
              {hasNearbyStores
                ? "Tell us where else you'd rather shop"
                : "Tell us your go-to pharmacy or supermarket"}
            </h3>
            <p className={styles.desc}>
              {hasNearbyStores
                ? "Even with partner stores already nearby, your request helps us prioritise which stores to partner with next."
                : "Every request helps us decide which pharmacies and supermarkets to partner with first in your area."}
            </p>
          </div>

          <div className={styles.grid}>
            <div className={styles.field}>
              <label htmlFor={storeInputId} className={styles.label}>
                Store name
              </label>
              <input
                id={storeInputId}
                type="text"
                maxLength={100}
                className={styles.input}
                placeholder="e.g. H-Medix, Ebeano, HealthPlus..."
                value={storeName}
                disabled={busy}
                onChange={(e) => setStoreName(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor={areaInputId} className={styles.label}>
                Area / neighbourhood
              </label>
              <input
                id={areaInputId}
                type="text"
                maxLength={80}
                className={styles.input}
                placeholder="e.g. Gwarinpa, Wuse II, Lekki..."
                value={area}
                disabled={busy}
                onChange={(e) => setArea(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.submitBtn}
              disabled={busy}
              onClick={handleSubmit}
            >
              {busy ? "Sending request…" : "Send store request"}
            </button>
            <button
              type="button"
              className={styles.cancelBtn}
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </div>

          {feedback && (
            <p
              className={
                feedback.kind === "ok" ? styles.statusOk : styles.statusErr
              }
              role={feedback.kind === "ok" ? "status" : "alert"}
            >
              {feedback.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
