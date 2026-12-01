"use client";

import type { StoreFulfilmentStatus } from "@/lib/db/collections";
import { splitSelectionIntoBaskets } from "@/lib/stores/basket";
import type { OwnerCatalogueItem } from "./BasketItemGrid";
import styles from "./my-list.module.css";

const DEFAULT_MAX_QUANTITY = 10;

/** What the store said about a paid item (advisory; never changes her credit). */
const STORE_STATUS_LABELS: Record<Exclude<StoreFulfilmentStatus, "unmarked">, string> = {
  ready: "Store: set aside for you",
  sourcing: "Store: ordering it in",
  cannot_source: "Store can't get this. Swap it for something else; your credit is safe.",
};

function formatKoboLabel(priceKobo: number): string {
  return `₦${Math.round(priceKobo / 100).toLocaleString("en-NG")}`;
}

interface SelectedItemsListProps {
  /** Her picks, in pick order. */
  items: OwnerCatalogueItem[];
  /** productId -> chosen brandId (null for unbranded). */
  selectedMap: Record<string, string | null>;
  quantityMap: Record<string, number>;
  /**
   * Onboarding: group picks by the basket each store becomes, using the same limit
   * the basket split uses. Omit inside one basket (signed-in My List).
   */
  maxBaskets?: number;
  maxQuantity?: number;
  /** Paid for in the current cycle: shown, but can't be removed or re-counted. */
  lockedIds?: ReadonlyArray<string>;
  /** Closed basket: rows only, no controls. */
  readOnly?: boolean;
  /** The store's status for paid items (productId -> status). */
  storeStatuses?: Readonly<Record<string, StoreFulfilmentStatus>>;
  onRemove: (productId: string) => void;
  onQuantityChange: (productId: string, quantity: number) => void;
}

/**
 * Her picks as compact rows inside a fixed-height scroll area. In onboarding
 * they're grouped by the basket each will land in; on My List it's one basket.
 */
export function SelectedItemsList({
  items,
  selectedMap,
  quantityMap,
  maxBaskets,
  maxQuantity = DEFAULT_MAX_QUANTITY,
  lockedIds = [],
  readOnly = false,
  storeStatuses = {},
  onRemove,
  onQuantityChange,
}: SelectedItemsListProps) {
  const locked = new Set(lockedIds);
  type Group = {
    key: string;
    storeName: string | null;
    items: OwnerCatalogueItem[];
  };
  let groups: Group[];
  if (maxBaskets === undefined) {
    groups = [{ key: "basket", storeName: null, items }];
  } else {
    const { baskets } = splitSelectionIntoBaskets(items, maxBaskets);
    // City-catalogue items (no partner store) can't be split; they form one group.
    const withoutStore = items.filter((item) => !item.storeId);
    groups = [
      ...baskets.map((b) => ({
        key: b.storeId,
        storeName: b.storeName,
        items: b.items,
      })),
      ...(withoutStore.length > 0
        ? [{ key: "no-store", storeName: null, items: withoutStore }]
        : []),
    ];
  }
  const multiple = groups.length > 1;

  return (
    <div
      className={styles.selectedList}
      tabIndex={0}
      role="region"
      aria-label={`${items.length} ${items.length === 1 ? "item" : "items"} in your ${multiple ? "baskets" : "basket"}`}
    >
      {groups.map((group, index) => (
        <section
          key={group.key}
          className={styles.selectedGroup}
          aria-label={group.storeName ?? "Your basket"}
        >
          {(group.storeName || multiple) && (
            <h3 className={styles.selectedGroupHead}>
              {multiple ? `Basket ${index + 1}` : "Your basket"}
              {group.storeName ? ` · ${group.storeName}` : ""}
              <span className={styles.selectedGroupCount}>
                {group.items.length}{" "}
                {group.items.length === 1 ? "item" : "items"}
              </span>
            </h3>
          )}
          <ul className={styles.selectedRows}>
            {group.items.map((item) => {
              const qty = Math.max(
                1,
                Math.min(maxQuantity, Math.floor(quantityMap[item.id] ?? 1)),
              );
              const brand = item.brands?.find(
                (b) => b.id === selectedMap[item.id],
              );
              const unit =
                typeof item.priceKobo === "number" && item.priceKobo > 0
                  ? item.priceKobo
                  : null;
              const isLocked = locked.has(item.id);
              // Without a stepper, the quantity has to be in the text.
              const showsStepper = !isLocked && !readOnly;
              const meta = [
                unit !== null ? formatKoboLabel(unit * qty) : null,
                !showsStepper
                  ? `Qty ${qty}`
                  : unit !== null && qty > 1
                    ? `${qty} × ${formatKoboLabel(unit)}`
                    : null,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={item.id} className={styles.selectedRow}>
                  {item.photoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={item.photoUrl}
                      alt=""
                      className={styles.selectedThumb}
                    />
                  ) : (
                    <span className={styles.selectedThumb} aria-hidden="true" />
                  )}
                  <div className={styles.selectedInfo}>
                    <span className={styles.selectedName}>
                      {item.name}
                      {brand ? ` · ${brand.name}` : ""}
                    </span>
                    {meta && (
                      <span className={styles.selectedMeta}>{meta}</span>
                    )}
                    {isLocked && (
                      <span
                        className={`${styles.lockedPill} ${styles.selectedPill}`}
                      >
                        Covered · Locked until next restock
                      </span>
                    )}
                    {storeStatuses[item.id] && storeStatuses[item.id] !== "unmarked" && (
                      <span className={styles.selectedMeta} role="note">
                        {STORE_STATUS_LABELS[storeStatuses[item.id] as Exclude<StoreFulfilmentStatus, "unmarked">]}
                      </span>
                    )}
                  </div>
                  {showsStepper && (
                    <div className={styles.selectedActions}>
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
                          onClick={() => onQuantityChange(item.id, qty - 1)}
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
                          onClick={() => onQuantityChange(item.id, qty + 1)}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        className={styles.selectedRemoveBtn}
                        aria-label={`Remove ${item.name}`}
                        onClick={() => onRemove(item.id)}
                      >
                        <svg
                          width="16"
                          height="16"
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
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
