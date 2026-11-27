import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import { computeCheckoutTotals, computeServiceFeeKobo } from "./fees";

describe("computeServiceFeeKobo", () => {
  const tiers = DEFAULT_SETTINGS.serviceFeeTiers;

  it("matches the PRD and Build Plan fee examples", () => {
    // ₦3,200 * 30% = ₦960 -> nearest ₦50 = ₦950
    expect(computeServiceFeeKobo(320_000, tiers)).toBe(95_000);
    // ₦5,000 * 30% = ₦1,500 -> ₦1,500
    expect(computeServiceFeeKobo(500_000, tiers)).toBe(150_000);
    // ₦6,500 -> ₦5,000*30% (1,500) + ₦1,500*25% (375) = ₦1,875 -> nearest ₦50 = ₦1,900
    expect(computeServiceFeeKobo(650_000, tiers)).toBe(190_000);
  });

  it("returns zero for a zero-price item", () => {
    expect(computeServiceFeeKobo(0, tiers)).toBe(0);
  });

  it("uses custom settings tiers rather than hardcoded rates", () => {
    const custom = {
      firstTierLimitKobo: 200_000, // ₦2,000
      firstTierRatePercent: 20,
      aboveTierRatePercent: 10,
      roundingStepKobo: 10_000, // ₦100
    };
    // ₦4,000 -> ₦2,000*20% (400) + ₦2,000*10% (200) = ₦600
    expect(computeServiceFeeKobo(400_000, custom)).toBe(60_000);
  });
});

describe("computeCheckoutTotals", () => {
  const tiers = DEFAULT_SETTINGS.serviceFeeTiers;

  it("sums per-item service fees into one total and includes delivery once", () => {
    const totals = computeCheckoutTotals({
      items: [
        { productId: "p1", name: "Organic Pads", priceKobo: 320_000 },
        { productId: "p2", name: "Heat Patch", priceKobo: 650_000 },
      ],
      tiers,
      deliveryFeeKobo: 250_000,
      deliveryCovered: false,
    });

    expect(totals.itemsSubtotalKobo).toBe(970_000);
    expect(totals.serviceFeeKobo).toBe(95_000 + 190_000);
    expect(totals.deliveryFeeKobo).toBe(250_000);
    expect(totals.deliveryIncluded).toBe(true);
    expect(totals.totalKobo).toBe(970_000 + 285_000 + 250_000);
  });

  it("charges zero delivery when another giver already covered it", () => {
    const totals = computeCheckoutTotals({
      items: [{ productId: "p1", name: "Organic Pads", priceKobo: 500_000 }],
      tiers,
      deliveryFeeKobo: 250_000,
      deliveryCovered: true,
    });

    expect(totals.serviceFeeKobo).toBe(150_000);
    expect(totals.deliveryFeeKobo).toBe(0);
    expect(totals.deliveryIncluded).toBe(false);
    expect(totals.totalKobo).toBe(650_000);
  });

  it("charges zero delivery when the cart is empty", () => {
    const totals = computeCheckoutTotals({
      items: [],
      tiers,
      deliveryFeeKobo: 250_000,
      deliveryCovered: false,
    });

    expect(totals.totalKobo).toBe(0);
    expect(totals.deliveryFeeKobo).toBe(0);
    expect(totals.deliveryIncluded).toBe(false);
  });
});
