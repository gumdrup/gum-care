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

const DEFAULT_MAX_QUANTITY = 10;

interface BasketItemGridProps {
  items: OwnerCatalogueItem[];
  cityName: string;
  /** Map of selected productId -> chosen brandId (or null for unbranded items). */
  selectedMap: Record<string, string | null>;
  /** Map of selected productId -> desired quantity (1..maxQuantity). */
  quantityMap?: Record<string, number>;
  /** Max units allowed per item (defaults to 10). */
  maxQuantity?: number;
  /** Product IDs paid by actual cash in the current cycle (locked until next cycle). */
  lockedPaidIds?: string[];
  /** Product IDs dynamically covered by rollover credits (editable/unlocked). */
  rolloverCoveredIds?: string[];
  maxItems: number;
  /** Hide the per-card store badge when browsing inside a single store's catalogue. */
  hideStorePill?: boolean;
  onChange: (nextMap: Record<string, string | null>) => void;
  onQuantityChange?: (productId: string, nextQuantity: number) => void;
  onLimitError: (message: string) => void;
}

export function BasketItemGrid({
  items,
  cityName,
  selectedMap,
  quantityMap = {},
  maxQuantity = DEFAULT_MAX_QUANTITY,
  lockedPaidIds = [],
  rolloverCoveredIds = [],
  maxItems,
  hideStorePill = false,
  onChange,
  onQuantityChange,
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
          "This item is already covered for this restock and unlocks on your next restock.",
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
          "This item is already covered for this restock and unlocks on your next restock.",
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
        "This item is already covered for this restock and unlocks on your next restock.",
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

  function adjustQuantity(productId: string, delta: number) {
    if (!onQuantityChange || !(productId in selectedMap)) return;
    if (lockedSet.has(productId)) {
      onLimitError(
        "This item is already covered for this restock and its quantity unlocks on your next restock.",
      );
      return;
    }
    const current = Math.max(1, Math.min(maxQuantity, Math.floor(quantityMap[productId] ?? 1)));
    const next = Math.max(1, Math.min(maxQuantity, current + delta));
    if (next !== current) {
      onQuantityChange(productId, next);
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
        const qty = isSelected
          ? Math.max(1, Math.min(maxQuantity, Math.floor(quantityMap[item.id] ?? 1)))
          : 1;
        const unitPrice = typeof item.priceKobo === "number" && item.priceKobo > 0 ? item.priceKobo : null;

        if (brands.length === 0) {
          return (
            <div
              key={item.id}
              className={`${styles.productCard} ${styles.productCardStatic} ${styles.productCardTappable} ${isSelected ? styles.productCardSelected : ""}`}
            >
              <button
                type="button"
                onClick={() => toggleUnbranded(item.id)}
                className={styles.productCardToggle}
                aria-pressed={isSelected}
              >
                <div className={styles.productRow}>
                  {item.photoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={item.photoUrl}
                      alt={item.name}
                      className={styles.productThumb}
                    />
                  ) : (
                    <span className={`${styles.productThumb} ${styles.productThumbPlaceholder}`} aria-hidden="true">
                      G
                    </span>
                  )}
                  <div className={styles.productBody}>
                    <div className={styles.productTop}>
                      <strong className={styles.productName}>
                        {isSelected && qty > 1 ? `${qty}× ` : ""}
                        {item.name}
                      </strong>
                      {unitPrice !== null && (
                        <span className={styles.productPrice}>
                          {formatKoboLabel(unitPrice * qty)}
                        </span>
                      )}
                    </div>
                    {((!hideStorePill && item.storeName) ||
                      item.categoryName ||
                      isLockedPaid ||
                      isRolloverCovered) && (
                      <div className={styles.productMetaRow}>
                        {!hideStorePill && item.storeName && (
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
                            Covered · Locked until next restock
                          </span>
                        )}
                        {isRolloverCovered && (
                          <span className={styles.rolloverPill}>
                            Covered from last restock
                          </span>
                        )}
                      </div>
                    )}
                    {item.description && (
                      <p className={styles.productDesc}>{item.description}</p>
                    )}
                    <span className={styles.productState}>
                      {isLockedPaid
                        ? "Locked until next restock"
                        : isRolloverCovered
                          ? "In your basket · Tap to swap"
                          : isSelected
                            ? "In your basket · Tap to remove"
                            : "Tap to add"}
                    </span>
                  </div>
                </div>
              </button>

              {isSelected && onQuantityChange && (
                <div className={styles.qtyRow}>
                  <span className={styles.qtyLabel}>
                    Quantity
                    {unitPrice !== null && qty > 1
                      ? ` (${qty} × ${formatKoboLabel(unitPrice)})`
                      : ""}
                  </span>
                  {isLockedPaid ? (
                    <span className={styles.qtyLockedValue}>
                      {qty}× · Locked
                    </span>
                  ) : (
                    <div
                      className={styles.qtyStepper}
                      role="group"
                      aria-label={`Quantity for ${item.name}`}
                    >
                      <button
                        type="button"
                        className={styles.qtyBtn}
                        aria-label={`Decrease quantity of ${item.name}`}
                        disabled={qty <= 1}
                        onClick={() => adjustQuantity(item.id, -1)}
                      >
                        −
                      </button>
                      <span className={styles.qtyValue} aria-live="polite">
                        {qty}
                      </span>
                      <button
                        type="button"
                        className={styles.qtyBtn}
                        aria-label={`Increase quantity of ${item.name}`}
                        disabled={qty >= maxQuantity}
                        onClick={() => adjustQuantity(item.id, 1)}
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }

        return (
          <div
            key={item.id}
            className={`${styles.productCard} ${styles.productCardStatic} ${isSelected ? styles.productCardSelected : ""}`}
          >
            <div className={styles.productRow}>
              {item.photoUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.photoUrl}
                  alt={item.name}
                  className={styles.productThumb}
                />
              ) : (
                <span className={`${styles.productThumb} ${styles.productThumbPlaceholder}`} aria-hidden="true">
                  G
                </span>
              )}
              <div className={styles.productBody}>
                <div className={styles.productTop}>
                  <strong className={styles.productName}>
                    {isSelected && qty > 1 ? `${qty}× ` : ""}
                    {item.name}
                  </strong>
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
                      Covered · Locked until next restock
                    </span>
                  )}
                </div>
                {isRolloverCovered && (
                  <div className={styles.productMetaRow}>
                    <span className={styles.rolloverPill}>
                      Covered from last restock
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

            {isSelected && onQuantityChange && (
              <div className={styles.qtyRow}>
                <span className={styles.qtyLabel}>Quantity</span>
                {isLockedPaid ? (
                  <span className={styles.qtyLockedValue}>
                    {qty}× · Locked
                  </span>
                ) : (
                  <div
                    className={styles.qtyStepper}
                    role="group"
                    aria-label={`Quantity for ${item.name}`}
                  >
                    <button
                      type="button"
                      className={styles.qtyBtn}
                      aria-label={`Decrease quantity of ${item.name}`}
                      disabled={qty <= 1}
                      onClick={() => adjustQuantity(item.id, -1)}
                    >
                      −
                    </button>
                    <span className={styles.qtyValue} aria-live="polite">
                      {qty}
                    </span>
                    <button
                      type="button"
                      className={styles.qtyBtn}
                      aria-label={`Increase quantity of ${item.name}`}
                      disabled={qty >= maxQuantity}
                      onClick={() => adjustQuantity(item.id, 1)}
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
            )}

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
