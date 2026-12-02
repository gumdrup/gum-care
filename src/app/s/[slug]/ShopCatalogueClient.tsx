"use client";

import { useEffect, useRef, useState } from "react";
import { formatKobo } from "@/lib/money";
import type { StoreCatalogueCategoryOption } from "@/lib/stores/products";
import type { ShopPageProductDto } from "@/lib/stores/shop-page";
import { ShopProductAction } from "./ShopProductAction";
import styles from "./shop.module.css";

interface ShopCatalogueClientProps {
  slug: string;
  mode: "add" | "gift";
  initialProducts: ShopPageProductDto[];
  initialTotal: number;
  initialHasMore: boolean;
  categories: StoreCatalogueCategoryOption[];
}

export function ShopCatalogueClient({
  slug,
  mode,
  initialProducts,
  initialTotal,
  initialHasMore,
  categories,
}: ShopCatalogueClientProps) {
  const [products, setProducts] = useState<ShopPageProductDto[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [page, setPage] = useState(1);

  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFirstFilterRun = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: "1", limit: "24" });
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (activeCategory) params.set("category", activeCategory);
        const res = await fetch(`/api/shop/${encodeURIComponent(slug)}/products?${params.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Could not load products right now.");
        const data = (await res.json()) as {
          products: ShopPageProductDto[];
          totalProducts: number;
          page: number;
          hasMore: boolean;
        };
        setProducts(data.products);
        setTotal(data.totalProducts);
        setPage(data.page);
        setHasMore(data.hasMore);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError("Could not filter products right now. Try again.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [slug, debouncedQuery, activeCategory]);

  async function loadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const nextPage = page + 1;
      const params = new URLSearchParams({ page: String(nextPage), limit: "24" });
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (activeCategory) params.set("category", activeCategory);
      const res = await fetch(`/api/shop/${encodeURIComponent(slug)}/products?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Could not load more products.");
      const data = (await res.json()) as {
        products: ShopPageProductDto[];
        totalProducts: number;
        page: number;
        hasMore: boolean;
      };
      setProducts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...data.products.filter((p) => !seen.has(p.id))];
      });
      setTotal(data.totalProducts);
      setPage(data.page);
      setHasMore(data.hasMore);
    } catch {
      setError("Could not load more products right now. Try again.");
    } finally {
      setLoadingMore(false);
    }
  }

  function clearFilters() {
    setQueryInput("");
    setDebouncedQuery("");
    setActiveCategory("");
  }

  const isFiltered = Boolean(debouncedQuery || activeCategory);

  return (
    <div className={styles.catalogueSection}>
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <input
            type="search"
            className={styles.searchInput}
            placeholder="Search products or brands…"
            aria-label="Search store products"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
          />
          {queryInput && (
            <button
              type="button"
              className={styles.clearSearchBtn}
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
          <div className={styles.filterPills} role="tablist" aria-label="Filter by category">
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === ""}
              className={`${styles.filterPill} ${activeCategory === "" ? styles.filterPillActive : ""}`}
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
                  className={`${styles.filterPill} ${selected ? styles.filterPillActive : ""}`}
                  onClick={() => setActiveCategory(cat.id)}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        )}

        <div className={styles.resultMeta}>
          <span>
            {loading
              ? "Updating catalogue…"
              : total === 0
                ? "0 items"
                : `Showing ${products.length} of ${total} ${total === 1 ? "item" : "items"}`}
          </span>
          {isFiltered && (
            <button type="button" className={styles.clearFiltersLink} onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className={styles.errorBanner} role="alert">
          {error}
        </p>
      )}

      {products.length === 0 && !loading ? (
        <div className={styles.emptyFilter}>
          <p className={styles.note}>No products match your search or category filter.</p>
          {isFiltered && (
            <button type="button" className={styles.secondaryAction} onClick={clearFilters}>
              Show all items
            </button>
          )}
        </div>
      ) : (
        <ul className={styles.grid}>
          {products.map((p) => (
            <li key={p.id} className={styles.card}>
              <div className={styles.media}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.photoUrl} alt={p.name} className={styles.photo} loading="lazy" />
              </div>
              <div className={styles.body}>
                <span className={styles.category}>{p.categoryName}</span>
                <h2 className={styles.name}>
                  {p.name}
                  {p.brandName ? <span className={styles.brand}> · {p.brandName}</span> : null}
                </h2>
                <strong className={styles.price}>{formatKobo(p.priceKobo)}</strong>
                <ShopProductAction slug={slug} productId={p.id} productName={p.name} mode={mode} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {hasMore && (
        <div className={styles.loadMoreWrap}>
          <button
            type="button"
            className={styles.secondaryAction}
            disabled={loadingMore || loading}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Loading more…" : `Load more (${total - products.length} left)`}
          </button>
        </div>
      )}
    </div>
  );
}
