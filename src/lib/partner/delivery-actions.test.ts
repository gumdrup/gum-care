import { describe, expect, it } from "vitest";
import { deliveryActionSchema } from "./delivery-actions";

describe("deliveryActionSchema", () => {
  it("accepts each delivery action, ignoring the extra storeId", () => {
    const storeId = "store-1";
    expect(deliveryActionSchema.parse({ storeId, action: "claim", orderId: " o1 " })).toEqual({
      action: "claim",
      orderId: "o1",
    });
    expect(
      deliveryActionSchema.parse({ storeId, action: "advance", orderId: "o1", nextStatus: "delivered" }),
    ).toMatchObject({ action: "advance", nextStatus: "delivered" });
    expect(
      deliveryActionSchema.parse({
        action: "attach_redemption",
        orderId: "o1",
        redemptionId: "r1",
        tillAmountKobo: 500_000,
        tillReceiptPhotoUrl: null,
      }),
    ).toMatchObject({ action: "attach_redemption", tillAmountKobo: 500_000 });
    expect(
      deliveryActionSchema.parse({
        action: "advance",
        orderId: "o1",
        nextStatus: "out_for_delivery",
        trackingUrl: "https://bolt.eu/t/1",
        trackingNote: "On the way",
      }),
    ).toMatchObject({ trackingUrl: "https://bolt.eu/t/1", trackingNote: "On the way" });
    expect(deliveryActionSchema.safeParse({ action: "rider_adjustment", orderId: "o1", actualFareKobo: 1, receiptPhotoUrl: "x" }).success).toBe(false);
  });

  it("rejects unknown actions, missing orders and backwards status moves", () => {
    expect(deliveryActionSchema.safeParse({ action: "cancel", orderId: "o1" }).success).toBe(false);
    expect(deliveryActionSchema.safeParse({ action: "claim", orderId: "  " }).success).toBe(false);
    expect(
      deliveryActionSchema.safeParse({ action: "advance", orderId: "o1", nextStatus: "open" }).success,
    ).toBe(false);
    expect(deliveryActionSchema.safeParse(null).success).toBe(false);
  });
});
