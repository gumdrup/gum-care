"use client";

import { useId, useState } from "react";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { ResolvedPlace } from "@/lib/location/places";
import styles from "./request-store-box.module.css";

interface RequestStoreBoxProps {
  defaultArea?: string;
  defaultCity?: string;
  lat?: number | null;
  lng?: number | null;
  hasNearbyStores?: boolean;
  defaultOpen?: boolean;
  hideToggle?: boolean;
  onClose?: () => void;
}

export function RequestStoreBox({
  defaultArea = "",
  defaultCity = "",
  lat = null,
  lng = null,
  hasNearbyStores = true,
  defaultOpen = false,
  hideToggle = false,
  onClose,
}: RequestStoreBoxProps) {
  const panelId = useId();

  const [open, setOpen] = useState(defaultOpen || hideToggle);
  const [selectedStore, setSelectedStore] = useState<ResolvedPlace | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleSubmit() {
    setFeedback(null);

    if (!selectedStore) {
      setFeedback({
        kind: "err",
        text: "Search and select the beauty store from the suggestions first.",
      });
      return;
    }

    const storeName = selectedStore.name?.trim() || selectedStore.area;
    const storeArea = selectedStore.area || defaultArea.trim() || selectedStore.city;
    const storeCity = selectedStore.city || defaultCity.trim() || storeArea;

    setBusy(true);
    try {
      const res = await fetch("/api/stores/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          placeId: selectedStore.placeId,
          storeName,
          formattedAddress: selectedStore.formattedAddress,
          area: storeArea,
          city: storeCity,
          lat: selectedStore.lat,
          lng: selectedStore.lng,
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
      setSelectedStore(null);
      setFeedback({
        kind: "ok",
        text: `Thanks! We've logged "${storeName}" (${storeArea}) for our partnership team.`,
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
    ? "Prefer another beauty store? Request a store"
    : "Don't see your favourite beauty store nearby? Request a store";

  return (
    <div className={styles.wrap}>
      {!hideToggle && (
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
      )}

      {(open || hideToggle) && (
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
                : "Tell us your go-to beauty store"}
            </h3>
            <p className={styles.desc}>
              {hasNearbyStores
                ? "Search and pick the exact beauty store branch so we can tally requests accurately and prioritise partnering with them."
                : "Search and pick your go-to beauty store branch. Every request helps us decide which beauty stores to partner with first."}
            </p>
          </div>

          <LocationAutocomplete
            mode="store"
            biasLat={lat}
            biasLng={lng}
            label="Search beauty store"
            placeholder="Search a beauty store and area..."
            value={selectedStore}
            onSelect={(place) => {
              setSelectedStore(place);
              if (place) setFeedback(null);
            }}
          />

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.submitBtn}
              disabled={busy || !selectedStore}
              onClick={handleSubmit}
            >
              {busy ? "Sending request…" : "Send store request"}
            </button>
            <button
              type="button"
              className={styles.cancelBtn}
              disabled={busy}
              onClick={() => {
                if (onClose) onClose();
                else setOpen(false);
              }}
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
