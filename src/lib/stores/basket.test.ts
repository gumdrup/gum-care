import { describe, expect, it } from "vitest";
import { splitSelectionIntoBaskets } from "./basket";

const pick = (storeId: string | null, n: number) => ({ id: `${storeId}-${n}`, storeId, storeName: storeId ? `Store ${storeId}` : null });

describe("splitSelectionIntoBaskets", () => {
  it("makes one basket per store, most picks first, ties in pick order", () => {
    const items = [pick("a", 1), pick("b", 1), pick("b", 2), pick("c", 1), pick("a", 2), pick("b", 3)];
    const { baskets, dropped } = splitSelectionIntoBaskets(items, 4);
    expect(baskets.map((b) => [b.storeId, b.items.length])).toEqual([
      ["b", 3],
      ["a", 2],
      ["c", 1],
    ]);
    expect(baskets[0]!.storeName).toBe("Store b");
    expect(dropped).toEqual([]);
  });

  it("returns stores past the limit as dropped and ignores items without a store", () => {
    const items = [pick("a", 1), pick("a", 2), pick("b", 1), pick("c", 1), pick(null, 1)];
    const { baskets, dropped } = splitSelectionIntoBaskets(items, 2);
    expect(baskets.map((b) => b.storeId)).toEqual(["a", "b"]);
    expect(dropped.map((b) => b.storeId)).toEqual(["c"]);
  });
});
