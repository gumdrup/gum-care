"use client";

import { useState, type FormEvent } from "react";
import styles from "./my-list.module.css";

export interface OwnerBrandOption {
  id: string;
  name: string;
}

export interface OwnerCatalogueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  brands?: OwnerBrandOption[];
  storeId?: string | null;
  storeName?: string | null;
  categoryName?: string | null;
  priceKobo?: number;
}

function formatKoboLabel(priceKobo: number): string {
  const naira = Math.round(priceKobo / 100);
  return `₦${naira.toLocaleString("en-NG")}`;
}

interface BasketItemGridProps {
  items: OwnerCatalogueItem[];
  cityName: string;
  /** Map of selected productId -> chosen brandId (or null for unbranded items). */
  selectedMap: Record<string, string | null>;
  /** Product IDs paid by actual cash in the current cycle (locked until next cycle). */
  lockedPaidIds?: string[];
  /** Product IDs dynamically covered by rollover credits (editable/unlocked). */
  rolloverCoveredIds?: string[];
  maxItems: number;
  onChange: (nextMap: Record<string, string | null>) => void;
  onLimitError: (message: string) => void;
}

export function BasketItemGrid({
  items,
  cityName,
  selectedMap,
  lockedPaidIds = [],
  rolloverCoveredIds = [],
  maxItems,
  onChange,
  onLimitError,
}: BasketItemGridProps) {
  const lockedSet = new Set(lockedPaidIds);
  const rolloverSet = new Set(rolloverCoveredIds);
  const [suggestingForId, setSuggestingForId] = useState<string | null>(null);
  const [suggestDraft, setSuggestDraft] = useState("");
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestFeedback, setSuggestFeedback] = useState<
    Record<string, { kind: "ok" | "err"; text: string }>
  >({});

  const selectedCount = Object.keys(selectedMap).length;

  function toggleUnbranded(productId: string) {
    if (productId in selectedMap) {
      if (lockedSet.has(productId)) {
        onLimitError(
          "This item is already paid for in your current cycle and unlocks next cycle.",
        );
        return;
      }
      const next = { ...selectedMap };
      delete next[productId];
      onChange(next);
      return;
    }
    if (selectedCount >= maxItems) {
      onLimitError(`You can pick up to ${maxItems} items.`);
      return;
    }
    onChange({ ...selectedMap, [productId]: null });
  }

  function selectBrand(productId: string, brandId: string) {
    const alreadySelected = productId in selectedMap;
    if (alreadySelected && selectedMap[productId] === brandId) {
      if (lockedSet.has(productId)) {
        onLimitError(
          "This item is already paid for in your current cycle and unlocks next cycle.",
        );
        return;
      }
      const next = { ...selectedMap };
      delete next[productId];
      onChange(next);
      return;
    }
    if (!alreadySelected && selectedCount >= maxItems) {
      onLimitError(`You can pick up to ${maxItems} items.`);
      return;
    }
    onChange({ ...selectedMap, [productId]: brandId });
  }

  function removeItem(productId: string) {
    if (!(productId in selectedMap)) return;
    if (lockedSet.has(productId)) {
      onLimitError(
        "This item is already paid for in your current cycle and unlocks next cycle.",
      );
      return;
    }
    const next = { ...selectedMap };
    delete next[productId];
    onChange(next);
  }

  async function handleSuggestSubmit(
    event: FormEvent,
    item: OwnerCatalogueItem,
  ) {
    event.preventDefault();
    const cleaned = suggestDraft.trim();
    if (cleaned.length < 2) {
      setSuggestFeedback((prev) => ({
        ...prev,
        [item.id]: {
          kind: "err",
          text: "Enter a brand name (at least 2 characters).",
        },
      }));
      return;
    }

    setSuggestBusy(true);
    try {
      const res = await fetch("/api/public/brand-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: item.id,
          productName: item.name,
          cityName,
          suggestedBrand: cleaned,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setSuggestFeedback((prev) => ({
          ...prev,
          [item.id]: {
            kind: "err",
            text: data.error ?? "Could not save suggestion right now.",
          },
        }));
        return;
      }
      setSuggestFeedback((prev) => ({
        ...prev,
        [item.id]: {
          kind: "ok",
          text: `Thanks! We've noted "${cleaned}" to review for stocking. For now, pick an available brand above or skip this item.`,
        },
      }));
      setSuggestDraft("");
      setSuggestingForId(null);
    } catch {
      setSuggestFeedback((prev) => ({
        ...prev,
        [item.id]: {
          kind: "err",
          text: "Network error submitting suggestion.",
        },
      }));
    } finally {
      setSuggestBusy(false);
    }
  }

  return (
    <div className={styles.catalogueGrid}>
      {items.map((item) => {
        const brands = item.brands ?? [];
        const isSelected = item.id in selectedMap;
        const isLockedPaid = lockedSet.has(item.id);
        const isRolloverCovered = !isLockedPaid && rolloverSet.has(item.id);
        const selectedBrandId = isSelected ? selectedMap[item.id] : null;
        const selectedBrand = brands.find((b) => b.id === selectedBrandId);
        const feedback = suggestFeedback[item.id];

        if (brands.length === 0) {
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => toggleUnbranded(item.id)}
              className={`${styles.productCard} ${isSelected ? styles.productCardSelected : ""}`}
              aria-pressed={isSelected}
            >
              <div className={styles.productRow}>
                {item.photoUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={item.photoUrl}
                    alt={item.name}
                    className={styles.productThumb}
                  />
                )}
                <div className={styles.productBody}>
                  <div className={styles.productTop}>
                    <strong className={styles.productName}>{item.name}</strong>
                    {typeof item.priceKobo === "number" && item.priceKobo > 0 && (
                      <span className={styles.productPrice}>
                        {formatKoboLabel(item.priceKobo)}
                      </span>
                    )}
                  </div>
                  {(item.storeName || item.categoryName || isLockedPaid || isRolloverCovered) && (
                    <div className={styles.productMetaRow}>
                      {item.storeName && (
                        <span className={styles.productStorePill}>
                          {item.storeName}
                        </span>
                      )}
                      {item.categoryName && (
                        <span className={styles.productCategoryPill}>
                          {item.categoryName}
                        </span>
                      )}
                      {isLockedPaid && (
                        <span className={styles.lockedPill}>
                          Paid · Locked this cycle
                        </span>
                      )}
                      {isRolloverCovered && (
                        <span className={styles.rolloverPill}>
                          Covered from last cycle
                        </span>
                      )}
                    </div>
                  )}
                  {item.description && (
                    <p className={styles.productDesc}>{item.description}</p>
                  )}
                  <span className={styles.productState}>
                    {isLockedPaid
                      ? "Locked until next cycle"
                      : isRolloverCovered
                        ? "In your basket · Tap to swap"
                        : isSelected
                          ? "In your basket"
                          : "Tap to add"}
                  </span>
                </div>
              </div>
            </button>
          );
        }

        return (
          <div
            key={item.id}
            className={`${styles.productCard} ${styles.productCardStatic} ${isSelected ? styles.productCardSelected : ""}`}
          >
            <div className={styles.productRow}>
              {item.photoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.photoUrl}
                  alt={item.name}
                  className={styles.productThumb}
                />
              )}
              <div className={styles.productBody}>
                <div className={styles.productTop}>
                  <strong className={styles.productName}>{item.name}</strong>
                  {isSelected && !isLockedPaid && (
                    <button
                      type="button"
                      className={styles.removeBrandBtn}
                      onClick={() => removeItem(item.id)}
                    >
                      Remove
                    </button>
                  )}
                  {isLockedPaid && (
                    <span className={styles.lockedPill}>
                      Paid · Locked this cycle
                    </span>
                  )}
                </div>
                {isRolloverCovered && (
                  <div className={styles.productMetaRow}>
                    <span className={styles.rolloverPill}>
                      Covered from last cycle
                    </span>
                  </div>
                )}
                {item.description && (
                  <p className={styles.productDesc}>{item.description}</p>
                )}
                <span className={styles.productState}>
                  {selectedBrand
                    ? `Selected · ${selectedBrand.name}`
                    : "Choose a brand to add"}
                </span>
              </div>
            </div>

            <div
              className={styles.brandChipRow}
              role="group"
              aria-label={`Brands for ${item.name}`}
            >
              {brands.map((brand) => {
                const active = selectedBrandId === brand.id;
                return (
                  <button
                    key={brand.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectBrand(item.id, brand.id)}
                    className={`${styles.brandChip} ${active ? styles.brandChipActive : ""}`}
                  >
                    {brand.name}
                  </button>
                );
              })}
            </div>

            {suggestingForId === item.id ? (
              <form
                className={styles.suggestForm}
                onSubmit={(e) => handleSuggestSubmit(e, item)}
              >
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Which brand do you use?"
                  maxLength={60}
                  value={suggestDraft}
                  disabled={suggestBusy}
                  onChange={(e) => setSuggestDraft(e.target.value)}
                />
                <div className={styles.suggestActions}>
                  <button
                    type="submit"
                    className={styles.suggestSubmitBtn}
                    disabled={suggestBusy}
                  >
                    {suggestBusy ? "Sending…" : "Send suggestion"}
                  </button>
                  <button
                    type="button"
                    className={styles.suggestCancelBtn}
                    disabled={suggestBusy}
                    onClick={() => {
                      setSuggestingForId(null);
                      setSuggestDraft("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className={styles.suggestLink}
                onClick={() => {
                  setSuggestingForId(item.id);
                  setSuggestDraft("");
                }}
              >
                Don&apos;t see your brand? Suggest one
              </button>
            )}

            {feedback && (
              <p
                className={
                  feedback.kind === "ok"
                    ? styles.suggestFeedbackOk
                    : styles.suggestFeedbackErr
                }
                role={feedback.kind === "ok" ? "status" : "alert"}
              >
                {feedback.text}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
