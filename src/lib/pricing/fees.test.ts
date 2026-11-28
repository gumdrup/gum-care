import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import {
  computeCareCheckoutTotals,
  computeCareCreditServiceFeeKobo,
  computeCheckoutTotals,
  computeDeliveryAllowanceKobo,
  computeServiceFeeKobo,
} from "./fees";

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
      packagingFeeKobo: 200_000,
      packagingCovered: false,
    });

    expect(totals.totalKobo).toBe(0);
    expect(totals.deliveryFeeKobo).toBe(0);
    expect(totals.deliveryIncluded).toBe(false);
    expect(totals.packagingFeeKobo).toBe(0);
    expect(totals.packagingIncluded).toBe(false);
  });

  it("includes selected packaging fee once for the first contributor and zero for subsequent contributors", () => {
    const first = computeCheckoutTotals({
      items: [{ productId: "p1", name: "Organic Pads", priceKobo: 500_000 }],
      tiers,
      deliveryFeeKobo: 250_000,
      deliveryCovered: false,
      packagingFeeKobo: 200_000,
      packagingCovered: false,
    });
    // ₦5,000 product + ₦1,500 service fee (30%) + ₦2,500 delivery + ₦2,000 packaging = ₦11,000
    expect(first.packagingIncluded).toBe(true);
    expect(first.packagingFeeKobo).toBe(200_000);
    expect(first.deliveryIncluded).toBe(true);
    expect(first.totalKobo).toBe(500_000 + 150_000 + 250_000 + 200_000);

    const subsequent = computeCheckoutTotals({
      items: [{ productId: "p2", name: "Herbal Tea", priceKobo: 500_000 }],
      tiers,
      deliveryFeeKobo: 250_000,
      deliveryCovered: true,
      packagingFeeKobo: 350_000,
      packagingCovered: true,
    });
    expect(subsequent.packagingIncluded).toBe(false);
    expect(subsequent.packagingFeeKobo).toBe(0);
    expect(subsequent.deliveryIncluded).toBe(false);
    expect(subsequent.deliveryFeeKobo).toBe(0);
    expect(subsequent.totalKobo).toBe(500_000 + 150_000);
  });

  it("rejects negative packaging fees", () => {
    expect(() =>
      computeCheckoutTotals({
        items: [{ productId: "p1", name: "Organic Pads", priceKobo: 500_000 }],
        tiers,
        deliveryFeeKobo: 250_000,
        deliveryCovered: false,
        packagingFeeKobo: -50_000,
        packagingCovered: false,
      }),
    ).toThrow(RangeError);
  });
});

describe("Care Credits pricing engine (Phase 1)", () => {
  it("charges 5% service fee with a ₦250 minimum floor on small items and zero on empty subtotal", () => {
    expect(
      computeCareCreditServiceFeeKobo(0, {
        serviceFeePercent: 5,
        serviceFeeMinKobo: 25_000,
      }),
    ).toBe(0);

    // ₦2,000 * 5% = ₦100 -> bumped to ₦250 floor (25,000 kobo)
    expect(
      computeCareCreditServiceFeeKobo(200_000, {
        serviceFeePercent: 5,
        serviceFeeMinKobo: 25_000,
      }),
    ).toBe(25_000);

    // ₦10,000 * 5% = ₦500 (50,000 kobo)
    expect(
      computeCareCreditServiceFeeKobo(1_000_000, {
        serviceFeePercent: 5,
        serviceFeeMinKobo: 25_000,
      }),
    ).toBe(50_000);
  });

  it("computes Care Credits checkout totals with optional Personal Shopper (with items or standalone)", () => {
    const itemsOnly = computeCareCheckoutTotals({
      items: [
        { productId: "p1", name: "Cotton Pads", priceKobo: 400_000 },
        { productId: "p2", name: "Ginger Tea", priceKobo: 600_000 },
      ],
      serviceFeePercent: 5,
      serviceFeeMinKobo: 25_000,
    });
    expect(itemsOnly.itemsSubtotalKobo).toBe(1_000_000);
    expect(itemsOnly.serviceFeeKobo).toBe(50_000);
    expect(itemsOnly.personalShopperIncluded).toBe(false);
    expect(itemsOnly.personalShopperFeeKobo).toBe(0);
    expect(itemsOnly.totalKobo).toBe(1_050_000);

    // Standalone Personal Shopper upgrade (₦20,000, no extra item service charge)
    const shopperOnly = computeCareCheckoutTotals({
      items: [],
      serviceFeePercent: 5,
      serviceFeeMinKobo: 25_000,
      includePersonalShopper: true,
      personalShopperFeeKobo: 2_000_000,
    });
    expect(shopperOnly.itemsSubtotalKobo).toBe(0);
    expect(shopperOnly.serviceFeeKobo).toBe(0);
    expect(shopperOnly.personalShopperIncluded).toBe(true);
    expect(shopperOnly.personalShopperFeeKobo).toBe(2_000_000);
    expect(shopperOnly.totalKobo).toBe(2_000_000);

    // Items + Personal Shopper together
    const combined = computeCareCheckoutTotals({
      items: [{ productId: "p1", name: "Cotton Pads", priceKobo: 1_000_000 }],
      serviceFeePercent: 5,
      serviceFeeMinKobo: 25_000,
      includePersonalShopper: true,
      personalShopperFeeKobo: 2_000_000,
    });
    expect(combined.totalKobo).toBe(1_000_000 + 50_000 + 2_000_000);
  });

  it("resolves distance-tiered flat store delivery allowances", () => {
    const tiers = DEFAULT_SETTINGS.deliveryAllowanceTiers;
    expect(computeDeliveryAllowanceKobo(3.5, tiers)).toBe(400_000);
    expect(computeDeliveryAllowanceKobo(8, tiers)).toBe(400_000);
    expect(computeDeliveryAllowanceKobo(14.2, tiers)).toBe(550_000);
    expect(computeDeliveryAllowanceKobo(27, tiers)).toBe(700_000);
    // Beyond max tier falls back to highest configured tier.
    expect(computeDeliveryAllowanceKobo(45, tiers)).toBe(700_000);
  });
});
