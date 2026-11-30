import { splitSelectionIntoBaskets } from "@/lib/stores/basket";
import styles from "./my-list.module.css";

interface BasketSplitNoticeProps {
  /** Her picks, each with the store it comes from. */
  items: ReadonlyArray<{ storeId?: string | null; storeName?: string | null }>;
  maxBaskets: number;
  /** Hide the per-basket list where the baskets are already listed below. */
  showList?: boolean;
}

/**
 * Shown once her picks span two or more stores: each store becomes its own
 * basket after sign-up, in this order (same split the server uses).
 */
export function BasketSplitNotice({
  items,
  maxBaskets,
  showList = true,
}: BasketSplitNoticeProps) {
  const { baskets } = splitSelectionIntoBaskets(items, maxBaskets);
  if (baskets.length < 2) return null;
  return (
    <div role="status" className={styles.basketSplitNotice}>
      <strong>{baskets.length} baskets, one per store</strong>
      {showList && (
        <ol className={styles.basketSplitList}>
          {baskets.map((basket, index) => (
            <li key={basket.storeId}>
              Basket {index + 1}: {basket.storeName} · {basket.items.length}{" "}
              {basket.items.length === 1 ? "item" : "items"}
            </li>
          ))}
        </ol>
      )}
      <span>
        Each basket is gifted separately, and each can have its own Personal
        Shopper delivery.
      </span>
    </div>
  );
}
