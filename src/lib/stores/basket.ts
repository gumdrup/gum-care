export interface BasketStoreAnalysis {
  storeIds: string[];
  isMultiStore: boolean;
  singleStoreId: string | null;
  /** Personal Shopper & Delivery is only eligible when all basket items come from 1 partner store. */
  personalShopperEligible: boolean;
}

export function analyzeBasketStores(
  items: ReadonlyArray<{ storeId?: string | null }>,
): BasketStoreAnalysis {
  const unique = Array.from(
    new Set(
      items
        .map((item) => item.storeId?.trim() || "")
        .filter((id) => id.length > 0),
    ),
  );
  const isMultiStore = unique.length > 1;
  return {
    storeIds: unique,
    isMultiStore,
    singleStoreId: unique.length === 1 ? unique[0]! : null,
    personalShopperEligible: unique.length === 1,
  };
}

export interface BasketSplitGroup<T> {
  storeId: string;
  storeName: string;
  items: T[];
}

/**
 * How onboarding picks become baskets: one basket per store, the store with the most
 * picks first (ties keep pick order), at most `maxBaskets`. Stores past the limit come
 * back in `dropped`. Items without a store are ignored (they can't be in a basket).
 * Used by the onboarding preview and by the server when it creates the baskets, so
 * what she sees is what she gets.
 */
export function splitSelectionIntoBaskets<T extends { storeId?: string | null; storeName?: string | null }>(
  items: ReadonlyArray<T>,
  maxBaskets: number,
): { baskets: BasketSplitGroup<T>[]; dropped: BasketSplitGroup<T>[] } {
  const byStore = new Map<string, BasketSplitGroup<T>>();
  for (const item of items) {
    const storeId = item.storeId?.trim();
    if (!storeId) continue;
    const group = byStore.get(storeId) ?? { storeId, storeName: item.storeName?.trim() || "My basket", items: [] };
    group.items.push(item);
    byStore.set(storeId, group);
  }
  // Array.prototype.sort is stable, so equal counts keep the order she first picked from.
  const ordered = Array.from(byStore.values()).sort((a, b) => b.items.length - a.items.length);
  const limit = Math.max(0, Math.floor(maxBaskets));
  return { baskets: ordered.slice(0, limit), dropped: ordered.slice(limit) };
}
