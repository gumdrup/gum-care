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
