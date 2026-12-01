"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { analyzeBasketStores } from "@/lib/stores/basket";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import { BasketItemGrid, type OwnerCatalogueItem } from "./BasketItemGrid";
import { BasketSplitNotice } from "./BasketSplitNotice";
import styles from "./my-list.module.css";

export interface StoreGroup {
  id: string;
  displayName: string;
  area?: string;
  city?: string;
  distanceKm?: number;
  items: OwnerCatalogueItem[];
  pickedCount: number;
}

export function groupStoreProducts(
  storeProducts: OwnerCatalogueItem[],
  nearbyStores: NearbyPartnerStoreDto[],
  selectedMap: Record<string, string | null>,
): StoreGroup[] {
  if (storeProducts.length === 0) return [];

  const byStore = new Map<string, OwnerCatalogueItem[]>();
  for (const item of storeProducts) {
    if (!item.storeId) continue;
    const list = byStore.get(item.storeId);
    if (list) {
      list.push(item);
    } else {
      byStore.set(item.storeId, [item]);
    }
  }

  const groups: StoreGroup[] = [];
  const seen = new Set<string>();

  for (const store of nearbyStores) {
    const items = byStore.get(store.id);
    if (!items || items.length === 0) continue;
    seen.add(store.id);
    groups.push({
      id: store.id,
      displayName: store.displayName,
      // A delivery-only store's address is never shown; label it before she picks it.
      area: store.acceptsWalkIns === false ? "Delivery only" : store.area,
      city: store.city,
      distanceKm: store.distanceKm,
      items,
      pickedCount: items.filter((item) => item.id in selectedMap).length,
    });
  }

  for (const [storeId, items] of byStore.entries()) {
    if (seen.has(storeId) || items.length === 0) continue;
    groups.push({
      id: storeId,
      displayName: items[0]?.storeName ?? "Partner store",
      items,
      pickedCount: items.filter((item) => item.id in selectedMap).length,
    });
  }

  return groups;
}

interface StoreBasketBrowserProps {
  storeProducts: OwnerCatalogueItem[];
  fallbackCatalogue?: OwnerCatalogueItem[];
  nearbyStores?: NearbyPartnerStoreDto[];
  cityName: string;
  selectedMap: Record<string, string | null>;
  quantityMap?: Record<string, number>;
  savedStoreByProduct?: Record<string, string | null>;
  lockedPaidIds?: string[];
  rolloverCoveredIds?: string[];
  maxItems: number;
  onChange: (nextMap: Record<string, string | null>) => void;
  onQuantityChange?: (productId: string, nextQuantity: number) => void;
  onLimitError: (message: string) => void;
  emptyState: ReactNode;
  /** Optional store ID to open immediately when mounted (e.g. from onboarding store list). */
  initialStoreId?: string | null;
  /** Offset floating multi-store toast above a sticky modal footer bar. */
  toastAboveFooter?: boolean;
  /**
   * Onboarding only: picks may span stores, and each store becomes its own basket,
   * up to this many. Omit where the browser shows a single basket's store.
   */
  maxStores?: number;
}

const TOAST_DURATION_MS = 7000;

export function StoreBasketBrowser({
  storeProducts,
  fallbackCatalogue = [],
  nearbyStores = [],
  cityName,
  selectedMap,
  quantityMap = {},
  savedStoreByProduct,
  lockedPaidIds = [],
  rolloverCoveredIds = [],
  maxItems,
  onChange,
  onQuantityChange,
  onLimitError,
  emptyState,
  initialStoreId = null,
  toastAboveFooter = false,
  maxStores,
}: StoreBasketBrowserProps) {
  const [activeStoreId, setActiveStoreId] = useState<string | null>(
    initialStoreId,
  );
  const [slideDir, setSlideDir] = useState<"forward" | "back" | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const itemStoreById = useMemo(() => {
    const map = new Map<string, string | null>();
    if (savedStoreByProduct) {
      for (const [productId, storeId] of Object.entries(savedStoreByProduct)) {
        map.set(productId, storeId ?? null);
      }
    }
    for (const item of storeProducts) {
      map.set(item.id, item.storeId ?? null);
    }
    return map;
  }, [savedStoreByProduct, storeProducts]);

  const storeGroups = useMemo<StoreGroup[]>(
    () => groupStoreProducts(storeProducts, nearbyStores, selectedMap),
    [nearbyStores, selectedMap, storeProducts],
  );

  const storeNameById = useMemo(
    () => new Map(storeGroups.map((group) => [group.id, group.displayName])),
    [storeGroups],
  );

  const activeStore = useMemo(
    () => storeGroups.find((group) => group.id === activeStoreId) ?? null,
    [activeStoreId, storeGroups],
  );

  const basketStoreAnalysis = useMemo(() => {
    const entries = Object.keys(selectedMap).map((productId) => ({
      storeId: itemStoreById.get(productId) ?? null,
    }));
    return analyzeBasketStores(entries);
  }, [itemStoreById, selectedMap]);

  function showToast(message: string) {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }

  function dismissToast() {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage(null);
  }

  function handleSelectionChange(nextMap: Record<string, string | null>) {
    const prevStores = analyzeBasketStores(
      Object.keys(selectedMap).map((productId) => ({
        storeId: itemStoreById.get(productId) ?? null,
      })),
    );
    const nextStores = analyzeBasketStores(
      Object.keys(nextMap).map((productId) => ({
        storeId: itemStoreById.get(productId) ?? null,
      })),
    );

    const addedStoreId = nextStores.storeIds.find(
      (id) => !prevStores.storeIds.includes(id),
    );

    if (addedStoreId && nextStores.storeIds.length >= 2) {
      // Each store is its own basket; refuse a store past the basket limit.
      if (maxStores !== undefined && nextStores.storeIds.length > maxStores) {
        onLimitError(
          `You can have up to ${maxStores} baskets, one per store. Remove the items from another store to pick from this one.`,
        );
        return;
      }
      const storeName =
        storeNameById.get(addedStoreId) ?? "this store";
      const ordinal = ["", "first", "second", "third", "fourth", "fifth"][
        nextStores.storeIds.length
      ];
      showToast(
        `This starts your ${ordinal ?? `${nextStores.storeIds.length}th`} basket, at ${storeName}. Each store gets its own basket, and each can have Personal Shopper delivery.`,
      );
    } else if (nextStores.storeIds.length <= 1 && toastMessage) {
      dismissToast();
    }

    onChange(nextMap);
  }

  function openStore(storeId: string) {
    setSlideDir("forward");
    setActiveStoreId(storeId);
  }

  function backToStores() {
    setSlideDir("back");
    setActiveStoreId(null);
  }

  // Fallback when no partner-store products exist (legacy city catalogue or empty).
  if (storeGroups.length === 0) {
    if (fallbackCatalogue.length === 0) {
      return <>{emptyState}</>;
    }
    return (
      <BasketItemGrid
        items={fallbackCatalogue}
        cityName={cityName}
        selectedMap={selectedMap}
        quantityMap={quantityMap}
        lockedPaidIds={lockedPaidIds}
        rolloverCoveredIds={rolloverCoveredIds}
        maxItems={maxItems}
        onChange={onChange}
        onQuantityChange={onQuantityChange}
        onLimitError={onLimitError}
      />
    );
  }

  return (
    <div className={styles.storeBrowserWrap}>
      {basketStoreAnalysis.isMultiStore && (
        <BasketSplitNotice
          items={Object.keys(selectedMap).map((productId) => {
            const storeId = itemStoreById.get(productId) ?? null;
            return {
              storeId,
              storeName: storeId ? storeNameById.get(storeId) : null,
            };
          })}
          maxBaskets={maxStores ?? basketStoreAnalysis.storeIds.length}
        />
      )}

      <div className={styles.storeBrowserViewport}>
        {activeStore ? (
          <div
            key={`store-${activeStore.id}`}
            className={`${styles.storeBrowserPane} ${
              slideDir === "forward" ? styles.slideFromRight : ""
            }`}
          >
            <div className={styles.storeCatalogueHeader}>
              <button
                type="button"
                className={styles.backToStoresBtn}
                onClick={backToStores}
              >
                ← Back to stores
              </button>

              <div className={styles.storeCatalogueInfo}>
                <div className={styles.storeCatalogueTitleRow}>
                  <h3 className={styles.storeCatalogueTitle}>
                    {activeStore.displayName}
                  </h3>
                  {activeStore.pickedCount > 0 && (
                    <span className={styles.storeDirPickedPill}>
                      {activeStore.pickedCount} picked
                    </span>
                  )}
                </div>
                <p className={styles.storeCatalogueMeta}>
                  {[
                    activeStore.area,
                    typeof activeStore.distanceKm === "number"
                      ? `${activeStore.distanceKm.toFixed(1)} km away`
                      : null,
                    `${activeStore.items.length} ${activeStore.items.length === 1 ? "item" : "items"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>

            <BasketItemGrid
              items={activeStore.items}
              cityName={cityName}
              selectedMap={selectedMap}
              quantityMap={quantityMap}
              lockedPaidIds={lockedPaidIds}
              rolloverCoveredIds={rolloverCoveredIds}
              maxItems={maxItems}
              hideStorePill
              onChange={handleSelectionChange}
              onQuantityChange={onQuantityChange}
              onLimitError={onLimitError}
            />
          </div>
        ) : (
          <div
            key="store-directory"
            className={`${styles.storeBrowserPane} ${
              slideDir === "back" ? styles.slideFromLeft : ""
            }`}
          >
            <p className={styles.storeDirectoryHint}>
              {maxStores !== undefined
                ? `Choose a store to browse its items. Each store you pick from becomes its own basket (up to ${maxStores}).`
                : "Choose a store to browse its items."}
            </p>
            <div className={styles.storeDirectoryGrid}>
              {storeGroups.map((store) => {
                const hasPicked = store.pickedCount > 0;
                const metaParts = [
                  store.area,
                  typeof store.distanceKm === "number"
                    ? `${store.distanceKm.toFixed(1)} km`
                    : null,
                  `${store.items.length} ${store.items.length === 1 ? "item" : "items"}`,
                ].filter(Boolean);

                return (
                  <button
                    key={store.id}
                    type="button"
                    className={`${styles.storeDirCard} ${
                      hasPicked ? styles.storeDirCardPicked : ""
                    }`}
                    onClick={() => openStore(store.id)}
                  >
                    <div className={styles.storeDirMain}>
                      <strong className={styles.storeDirName}>
                        {store.displayName}
                      </strong>
                      <span className={styles.storeDirMeta}>
                        {metaParts.join(" · ")}
                      </span>
                    </div>
                    <div className={styles.storeDirRight}>
                      {hasPicked && (
                        <span className={styles.storeDirPickedPill}>
                          {store.pickedCount} picked
                        </span>
                      )}
                      <span className={styles.storeDirChevron} aria-hidden="true">
                        →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {toastMessage && (
        <div
          className={`${styles.multiStoreToastWrap} ${
            toastAboveFooter ? styles.multiStoreToastAboveFooter : ""
          }`}
          role="status"
          aria-live="polite"
        >
          <div className={styles.multiStoreToast}>
            <span className={styles.multiStoreToastText}>{toastMessage}</span>
            <button
              type="button"
              className={styles.multiStoreToastClose}
              onClick={dismissToast}
              aria-label="Dismiss notice"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
