"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { analyzeBasketStores } from "@/lib/stores/basket";
import type { StoreCatalogueCategoryOption, StoreProductDto } from "@/lib/stores/products";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import { BasketItemGrid, type OwnerCatalogueItem } from "./BasketItemGrid";
import { BasketSplitNotice } from "./BasketSplitNotice";
import { ProductRequestBox } from "./ProductRequestBox";
import styles from "./my-list.module.css";

export interface StoreGroup {
  id: string;
  displayName: string;
  area?: string;
  city?: string;
  distanceKm?: number;
  productCount: number;
  pickedCount: number;
}

function toOwnerCatalogueItem(p: StoreProductDto): OwnerCatalogueItem {
  return {
    id: p.id,
    slug: p.id,
    name: p.brandName ? `${p.name} (${p.brandName})` : p.name,
    description: p.description,
    photoUrl: p.photoUrl,
    brands: [],
    storeId: p.storeId,
    storeName: p.storeName,
    categoryName: p.categoryName,
    priceKobo: p.priceKobo,
  };
}

export function groupNearbyStores(
  nearbyStores: NearbyPartnerStoreDto[],
  selectedMap: Record<string, string | null>,
  itemStoreById: Map<string, string | null>,
): StoreGroup[] {
  const pickedByStore = new Map<string, number>();
  for (const productId of Object.keys(selectedMap)) {
    const storeId = itemStoreById.get(productId);
    if (!storeId) continue;
    pickedByStore.set(storeId, (pickedByStore.get(storeId) ?? 0) + 1);
  }

  const groups: StoreGroup[] = [];
  for (const store of nearbyStores) {
    const count = store.productCount ?? 0;
    if (count <= 0) continue;
    const areaLabel = store.hideDistance
      ? [store.cityState || store.city, store.nationwide ? "Delivers nationwide" : null]
          .filter(Boolean)
          .join(" · ")
      : store.acceptsWalkIns === false
        ? store.nationwide
          ? "Delivery only · Delivers nationwide"
          : "Delivery only"
        : store.nationwide
          ? `${store.area} · Delivers nationwide`
          : store.area;
    groups.push({
      id: store.id,
      displayName: store.displayName,
      area: areaLabel,
      city: store.city,
      distanceKm: store.hideDistance ? undefined : store.distanceKm,
      productCount: count,
      pickedCount: pickedByStore.get(store.id) ?? 0,
    });
  }
  return groups;
}

interface StoreBasketBrowserProps {
  /** Optional already-known items (e.g. selected items) so store attribution works immediately. */
  storeProducts?: OwnerCatalogueItem[];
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
  /** Called whenever a page of store items is loaded so parents can cache selected item metadata. */
  onItemsLoaded?: (items: OwnerCatalogueItem[]) => void;
  emptyState: ReactNode;
  /** Optional store ID to open immediately when mounted (e.g. from onboarding or a basket's store). */
  initialStoreId?: string | null;
  /** Fallback display name when opening a pinned basket store not in nearbyStores. */
  initialStoreName?: string | null;
  /** Hide the "Back to stores" button when browsing a single basket's pinned store. */
  singleStoreOnly?: boolean;
  /** Offset floating multi-store toast above a sticky modal footer bar. */
  toastAboveFooter?: boolean;
  /**
   * Onboarding only: picks may span stores, and each store becomes its own basket,
   * up to this many. Omit where the browser shows a single basket's store.
   */
  maxStores?: number;
  /** When true (signed-in recipient), show the "Request a product" box inside a store catalogue. */
  allowProductRequests?: boolean;
}

interface StoreProductsApiResponse {
  store: {
    id: string;
    displayName: string;
    area: string;
    city: string;
    acceptsWalkIns: boolean;
  };
  items: StoreProductDto[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  categories: StoreCatalogueCategoryOption[];
}

const TOAST_DURATION_MS = 7000;

export function StoreBasketBrowser({
  storeProducts = [],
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
  onItemsLoaded,
  emptyState,
  initialStoreId = null,
  initialStoreName = null,
  singleStoreOnly = false,
  toastAboveFooter = false,
  maxStores,
  allowProductRequests = false,
}: StoreBasketBrowserProps) {
  const [activeStoreId, setActiveStoreId] = useState<string | null>(initialStoreId);
  const [slideDir, setSlideDir] = useState<"forward" | "back" | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Store directory search (when picking among nearby stores)
  const [storeQuery, setStoreQuery] = useState("");

  // Per-store on-demand catalogue state
  const [loadedStoreMeta, setLoadedStoreMeta] = useState<StoreProductsApiResponse["store"] | null>(null);
  const [loadedItems, setLoadedItems] = useState<OwnerCatalogueItem[]>([]);
  const [loadedById, setLoadedById] = useState<Record<string, OwnerCatalogueItem>>({});
  const [categories, setCategories] = useState<StoreCatalogueCategoryOption[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Fallback city catalogue search
  const [fallbackQuery, setFallbackQuery] = useState("");

  const onItemsLoadedRef = useRef(onItemsLoaded);
  useEffect(() => {
    onItemsLoadedRef.current = onItemsLoaded;
  }, [onItemsLoaded]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  // Fetch page 1 whenever a store is opened or its search / category filter changes.
  useEffect(() => {
    if (!activeStoreId) return;
    const controller = new AbortController();

    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ page: "1", limit: "24" });
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (activeCategory) params.set("category", activeCategory);
        const res = await fetch(
          `/api/stores/${encodeURIComponent(activeStoreId)}/products?${params.toString()}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error ?? "Could not load this store's products right now.");
        }
        const data = (await res.json()) as StoreProductsApiResponse;
        const mapped = data.items.map(toOwnerCatalogueItem);
        setLoadedStoreMeta(data.store);
        setLoadedItems(mapped);
        setLoadedById((prev) => {
          const next = { ...prev };
          for (const item of mapped) next[item.id] = item;
          return next;
        });
        setCategories(data.categories);
        setTotalItems(data.total);
        setPage(data.page);
        setHasMore(data.hasMore);
        onItemsLoadedRef.current?.(mapped);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setLoadError(
          err instanceof Error ? err.message : "Could not load this store's products right now.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [activeStoreId, debouncedQuery, activeCategory, reloadNonce]);

  const loadMore = useCallback(async () => {
    if (!activeStoreId || loadingMore || loading || !hasMore) return;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const nextPage = page + 1;
      const params = new URLSearchParams({ page: String(nextPage), limit: "24" });
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (activeCategory) params.set("category", activeCategory);
      const res = await fetch(
        `/api/stores/${encodeURIComponent(activeStoreId)}/products?${params.toString()}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("Could not load more products right now.");
      const data = (await res.json()) as StoreProductsApiResponse;
      const mapped = data.items.map(toOwnerCatalogueItem);
      setLoadedItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...mapped.filter((i) => !seen.has(i.id))];
      });
      setLoadedById((prev) => {
        const next = { ...prev };
        for (const item of mapped) next[item.id] = item;
        return next;
      });
      setTotalItems(data.total);
      setPage(data.page);
      setHasMore(data.hasMore);
      onItemsLoadedRef.current?.(mapped);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load more products right now.");
    } finally {
      setLoadingMore(false);
    }
  }, [activeStoreId, loadingMore, loading, hasMore, page, debouncedQuery, activeCategory]);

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
    for (const item of Object.values(loadedById)) {
      map.set(item.id, item.storeId ?? null);
    }
    return map;
  }, [savedStoreByProduct, storeProducts, loadedById]);

  const storeGroups = useMemo<StoreGroup[]>(
    () => groupNearbyStores(nearbyStores, selectedMap, itemStoreById),
    [nearbyStores, selectedMap, itemStoreById],
  );

  const filteredStoreGroups = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    if (!q) return storeGroups;
    return storeGroups.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        (s.area?.toLowerCase().includes(q) ?? false),
    );
  }, [storeGroups, storeQuery]);

  const storeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of storeGroups) map.set(group.id, group.displayName);
    if (loadedStoreMeta) map.set(loadedStoreMeta.id, loadedStoreMeta.displayName);
    if (initialStoreId && initialStoreName && !map.has(initialStoreId)) {
      map.set(initialStoreId, initialStoreName);
    }
    return map;
  }, [storeGroups, loadedStoreMeta, initialStoreId, initialStoreName]);

  const activeStoreGroup = useMemo(() => {
    if (!activeStoreId) return null;
    const fromNearby = storeGroups.find((g) => g.id === activeStoreId);
    if (fromNearby) return fromNearby;
    const pickedCount = Object.keys(selectedMap).filter(
      (id) => itemStoreById.get(id) === activeStoreId,
    ).length;
    return {
      id: activeStoreId,
      displayName: loadedStoreMeta?.displayName ?? initialStoreName ?? "Partner store",
      area: loadedStoreMeta
        ? loadedStoreMeta.acceptsWalkIns
          ? loadedStoreMeta.area
          : "Delivery only"
        : undefined,
      city: loadedStoreMeta?.city,
      productCount: totalItems,
      pickedCount,
    };
  }, [activeStoreId, storeGroups, selectedMap, itemStoreById, loadedStoreMeta, initialStoreName, totalItems]);

  const basketStoreAnalysis = useMemo(() => {
    const entries = Object.keys(selectedMap).map((productId) => ({
      storeId: itemStoreById.get(productId) ?? null,
    }));
    return analyzeBasketStores(entries);
  }, [itemStoreById, selectedMap]);

  function showToast(message: string) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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
      if (maxStores !== undefined && nextStores.storeIds.length > maxStores) {
        onLimitError(
          `You can have up to ${maxStores} baskets, one per store. Remove the items from another store to pick from this one.`,
        );
        return;
      }
      const storeName = storeNameById.get(addedStoreId) ?? "this store";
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
    setLoadedItems([]);
    setCategories([]);
    setTotalItems(0);
    setPage(1);
    setHasMore(false);
    setQueryInput("");
    setDebouncedQuery("");
    setActiveCategory("");
    setLoadError(null);
  }

  function backToStores() {
    setSlideDir("back");
    setActiveStoreId(null);
  }

  function clearFilters() {
    setQueryInput("");
    setDebouncedQuery("");
    setActiveCategory("");
  }

  // Fallback when no partner stores are open and no nearby stores have products.
  if (storeGroups.length === 0 && !activeStoreId) {
    if (fallbackCatalogue.length === 0) {
      return <>{emptyState}</>;
    }
    const q = fallbackQuery.trim().toLowerCase();
    const visibleFallback = q
      ? fallbackCatalogue.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            (item.categoryName?.toLowerCase().includes(q) ?? false),
        )
      : fallbackCatalogue;

    return (
      <div className={styles.storeBrowserWrap}>
        {fallbackCatalogue.length > 6 && (
          <div className={styles.catalogueSearchWrap}>
            <input
              type="search"
              className={styles.catalogueSearchInput}
              placeholder="Search care items…"
              aria-label="Search care items"
              value={fallbackQuery}
              onChange={(e) => setFallbackQuery(e.target.value)}
            />
            {fallbackQuery && (
              <button
                type="button"
                className={styles.catalogueSearchClear}
                aria-label="Clear search"
                onClick={() => setFallbackQuery("")}
              >
                ×
              </button>
            )}
          </div>
        )}
        <BasketItemGrid
          items={visibleFallback}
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
      </div>
    );
  }

  const isFiltered = Boolean(debouncedQuery || activeCategory);
  const displayItemCount = activeStoreGroup?.productCount || totalItems;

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
        {activeStoreGroup ? (
          <div
            key={`store-${activeStoreGroup.id}`}
            className={`${styles.storeBrowserPane} ${
              slideDir === "forward" ? styles.slideFromRight : ""
            }`}
          >
            <div className={styles.storeCatalogueHeader}>
              {!singleStoreOnly && (
                <button
                  type="button"
                  className={styles.backToStoresBtn}
                  onClick={backToStores}
                >
                  ← Back to stores
                </button>
              )}

              <div className={styles.storeCatalogueInfo}>
                <div className={styles.storeCatalogueTitleRow}>
                  <h3 className={styles.storeCatalogueTitle}>
                    {activeStoreGroup.displayName}
                  </h3>
                  {activeStoreGroup.pickedCount > 0 && (
                    <span className={styles.storeDirPickedPill}>
                      {activeStoreGroup.pickedCount} picked
                    </span>
                  )}
                </div>
                <p className={styles.storeCatalogueMeta}>
                  {[
                    activeStoreGroup.area,
                    typeof activeStoreGroup.distanceKm === "number"
                      ? `${activeStoreGroup.distanceKm.toFixed(1)} km away`
                      : null,
                    displayItemCount > 0
                      ? `${displayItemCount} ${displayItemCount === 1 ? "item" : "items"}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>

            <div className={styles.catalogueToolbar}>
              <div className={styles.catalogueSearchWrap}>
                <input
                  type="search"
                  className={styles.catalogueSearchInput}
                  placeholder="Search products or brands…"
                  aria-label={`Search ${activeStoreGroup.displayName} products`}
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                />
                {queryInput && (
                  <button
                    type="button"
                    className={styles.catalogueSearchClear}
                    aria-label="Clear search"
                    onClick={() => {
                      setQueryInput("");
                      setDebouncedQuery("");
                    }}
                  >
                    ×
                  </button>
                )}
              </div>

              {categories.length > 1 && (
                <div
                  className={styles.catalogueFilterPills}
                  role="tablist"
                  aria-label="Filter by category"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === ""}
                    className={`${styles.catalogueFilterPill} ${
                      activeCategory === "" ? styles.catalogueFilterPillActive : ""
                    }`}
                    onClick={() => setActiveCategory("")}
                  >
                    All
                  </button>
                  {categories.map((cat) => {
                    const selected = activeCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`${styles.catalogueFilterPill} ${
                          selected ? styles.catalogueFilterPillActive : ""
                        }`}
                        onClick={() => setActiveCategory(cat.id)}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className={styles.catalogueResultMeta}>
                <span>
                  {loading
                    ? "Loading products…"
                    : totalItems === 0
                      ? "0 items"
                      : `Showing ${loadedItems.length} of ${totalItems} ${totalItems === 1 ? "item" : "items"}`}
                </span>
                {isFiltered && (
                  <button
                    type="button"
                    className={styles.catalogueClearLink}
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {loadError ? (
              <div className={styles.bannerWarning} role="alert">
                <p style={{ margin: "0 0 8px" }}>{loadError}</p>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  Try again
                </button>
              </div>
            ) : loading && loadedItems.length === 0 ? (
              <p className={styles.hint} role="status">
                Loading {activeStoreGroup.displayName}&apos;s catalogue…
              </p>
            ) : loadedItems.length === 0 ? (
              <div className={styles.catalogueEmptyBox}>
                <p className={styles.hint}>
                  {isFiltered
                    ? "No products match your search or category filter."
                    : "This store has no in-stock items right now."}
                </p>
                {isFiltered && (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={clearFilters}
                  >
                    Show all items
                  </button>
                )}
              </div>
            ) : (
              <>
                <BasketItemGrid
                  items={loadedItems}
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

                {hasMore && (
                  <div className={styles.catalogueLoadMoreWrap}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={loadingMore || loading}
                      onClick={() => void loadMore()}
                    >
                      {loadingMore
                        ? "Loading more…"
                        : `Load more (${totalItems - loadedItems.length} left)`}
                    </button>
                  </div>
                )}
              </>
            )}

            {allowProductRequests && activeStoreId && (
              <ProductRequestBox
                storeId={activeStoreId}
                storeName={activeStoreGroup.displayName}
              />
            )}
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
            {storeGroups.length > 4 && (
              <div className={styles.catalogueSearchWrap}>
                <input
                  type="search"
                  className={styles.catalogueSearchInput}
                  placeholder="Search stores by name or area…"
                  aria-label="Search partner stores"
                  value={storeQuery}
                  onChange={(e) => setStoreQuery(e.target.value)}
                />
                {storeQuery && (
                  <button
                    type="button"
                    className={styles.catalogueSearchClear}
                    aria-label="Clear store search"
                    onClick={() => setStoreQuery("")}
                  >
                    ×
                  </button>
                )}
              </div>
            )}
            <div className={styles.storeDirectoryGrid}>
              {filteredStoreGroups.length === 0 ? (
                <p className={styles.hint}>No nearby stores match &ldquo;{storeQuery.trim()}&rdquo;.</p>
              ) : (
                filteredStoreGroups.map((store) => {
                  const hasPicked = store.pickedCount > 0;
                  const metaParts = [
                    store.area,
                    typeof store.distanceKm === "number"
                      ? `${store.distanceKm.toFixed(1)} km`
                      : null,
                    `${store.productCount} ${store.productCount === 1 ? "item" : "items"}`,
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
                })
              )}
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
