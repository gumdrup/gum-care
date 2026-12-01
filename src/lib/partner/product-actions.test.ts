import { describe, expect, it } from "vitest";
import { productActionSchema } from "./product-actions";

describe("productActionSchema", () => {
  it("accepts each catalogue action, ignoring the extra storeId", () => {
    expect(
      productActionSchema.parse({
        storeId: "store-1",
        action: "submit",
        categoryId: "cat-1",
        name: "Night pads",
        brandName: null,
        priceKobo: 250_000,
      }),
    ).toMatchObject({ action: "submit", name: "Night pads", priceKobo: 250_000 });
    expect(productActionSchema.parse({ action: "update_price", productId: " p1 ", priceKobo: 300_000 })).toEqual({
      action: "update_price",
      productId: "p1",
      priceKobo: 300_000,
    });
    expect(productActionSchema.parse({ action: "set_stock", productId: "p1", inStock: false })).toEqual({
      action: "set_stock",
      productId: "p1",
      inStock: false,
    });
    expect(productActionSchema.parse({ action: "set_photo", productId: "p1", photoUrl: "" })).toMatchObject({ action: "set_photo" });
    expect(productActionSchema.parse({ action: "deactivate", productId: "p1" })).toEqual({
      action: "deactivate",
      productId: "p1",
    });
  });

  it("rejects unknown actions, missing products and non-numeric prices", () => {
    expect(productActionSchema.safeParse({ action: "approve", productId: "p1" }).success).toBe(false);
    expect(productActionSchema.safeParse({ action: "deactivate", productId: "" }).success).toBe(false);
    expect(productActionSchema.safeParse({ action: "update_price", productId: "p1", priceKobo: "2500" }).success).toBe(
      false,
    );
    expect(productActionSchema.safeParse(null).success).toBe(false);
  });
});
