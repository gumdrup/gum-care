import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import {
  computeConciergeFee,
  computeDeliveryCostKobo,
  computePaymentBreakdown,
  computeServiceChargeKobo,
  conciergeRuleFromSettings,
  deliveryRuleFromSettings,
  serviceRuleFromSettings,
} from "./fees";

const serviceRule = serviceRuleFromSettings(DEFAULT_SETTINGS);
const conciergeRule = conciergeRuleFromSettings(DEFAULT_SETTINGS);
const deliveryRule = deliveryRuleFromSettings(DEFAULT_SETTINGS);

describe("service charge (8.5%, ₦250 floor)", () => {
  it("charges 8.5% above the floor", () => {
    expect(computeServiceChargeKobo(1_000_000, serviceRule)).toBe(85_000);
  });

  it("applies the ₦250 floor on small amounts and nothing on zero", () => {
    expect(computeServiceChargeKobo(100_000, serviceRule)).toBe(25_000);
    expect(computeServiceChargeKobo(0, serviceRule)).toBe(0);
  });

  it("rejects fractional kobo", () => {
    expect(() => computeServiceChargeKobo(10.5, serviceRule)).toThrow(RangeError);
  });
});

describe("concierge fee (10%, ₦1,000–₦5,000, 75/25)", () => {
  it("quotes ₦2,000 on a ₦20,000 list: ₦1,500 to the store, ₦500 to Gumdrup", () => {
    expect(computeConciergeFee(2_000_000, conciergeRule)).toEqual({
      conciergeFeeKobo: 200_000,
      storeShareKobo: 150_000,
      gumdrupShareKobo: 50_000,
    });
  });

  it("clamps to the floor and the cap", () => {
    expect(computeConciergeFee(500_000, conciergeRule).conciergeFeeKobo).toBe(100_000);
    expect(computeConciergeFee(9_000_000, conciergeRule).conciergeFeeKobo).toBe(500_000);
  });
});

describe("delivery cost (₦1,500 + ₦500 per started 1.5 km)", () => {
  it("quotes ₦3,000 for a 4 km drop", () => {
    expect(computeDeliveryCostKobo(4, deliveryRule)).toBe(300_000);
  });

  it("counts each started step and treats exact multiples exactly", () => {
    expect(computeDeliveryCostKobo(0, deliveryRule)).toBe(150_000);
    expect(computeDeliveryCostKobo(1.5, deliveryRule)).toBe(200_000);
    expect(computeDeliveryCostKobo(1.51, deliveryRule)).toBe(250_000);
    expect(computeDeliveryCostKobo(3, deliveryRule)).toBe(250_000);
  });
});

describe("payment breakdown", () => {
  it("goods only: store gets the item subtotal, Gumdrup the service charge", () => {
    const b = computePaymentBreakdown({ goodsKobo: 1_000_000, rule: serviceRule });
    expect(b.storeShareKobo).toBe(1_000_000);
    expect(b.serviceChargeKobo).toBe(85_000);
    expect(b.totalKobo).toBe(1_085_000);
    expect(b.gumdrupShareKobo).toBe(85_000);
  });

  it("goods + delivery: one flat share of goods + 75% concierge + 100% delivery", () => {
    const concierge = computeConciergeFee(2_000_000, conciergeRule);
    const b = computePaymentBreakdown({
      goodsKobo: 2_000_000,
      delivery: {
        conciergeFeeKobo: concierge.conciergeFeeKobo,
        conciergeStoreShareKobo: concierge.storeShareKobo,
        deliveryCostKobo: computeDeliveryCostKobo(4, deliveryRule),
      },
      rule: serviceRule,
    });
    // Service charge on 20,000 + 2,000 + 3,000 = ₦25,000 → ₦2,125.
    expect(b.serviceChargeKobo).toBe(212_500);
    expect(b.storeShareKobo).toBe(2_000_000 + 150_000 + 300_000);
    expect(b.gumdrupShareKobo).toBe(212_500 + 50_000);
    expect(b.totalKobo).toBe(b.storeShareKobo + b.gumdrupShareKobo);
  });
});
