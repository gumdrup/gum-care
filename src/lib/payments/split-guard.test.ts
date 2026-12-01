import { describe, expect, it } from "vitest";
import { LEGACY_FEE_SETTINGS } from "@/lib/settings/test-fixtures";
import { checkSplitPayment, estimateProviderFeesKobo, feeRuleFromSettings, isSplitConfirmed } from "./split-guard";
import { readFlutterwaveSplit } from "./flutterwave";

const rule = feeRuleFromSettings(LEGACY_FEE_SETTINGS);

describe("split payment safety guard", () => {
  it("passes a small gift: ₦3,000 of goods + ₦250 service charge", () => {
    const result = checkSplitPayment({ totalKobo: 325_000, storeShareKobo: 300_000 }, rule);
    // 2.15% (2% + VAT on it) of ₦3,250 = ₦69.88 (rounded up) + ₦50 margin ≤ ₦250 remainder.
    expect(result).toMatchObject({ ok: true, gumdrupRemainderKobo: 25_000, estimatedFeesKobo: 6_988 });
  });

  it("blocks when the remainder is below the estimated fees", () => {
    const result = checkSplitPayment({ totalKobo: 1_005_000, storeShareKobo: 1_000_000 }, rule);
    expect(result.ok).toBe(false);
  });

  it("includes stamp duty only above ₦10,000", () => {
    // 2.15% of ₦10,000 = ₦215; just above ₦10,000 adds ₦50 stamp duty.
    expect(estimateProviderFeesKobo(1_000_000, rule)).toBe(21_500);
    expect(estimateProviderFeesKobo(1_000_100, rule)).toBe(21_503 + 5_000);
  });

  it("follows the fee settings, so a settings change changes the next estimate", () => {
    const capped = feeRuleFromSettings({ ...LEGACY_FEE_SETTINGS, providerFeePercent: 1.4, providerFeeCapKobo: 200_000 });
    expect(estimateProviderFeesKobo(50_000_000, capped)).toBe(200_000 + 5_000);
    const withFlat = feeRuleFromSettings({ ...LEGACY_FEE_SETTINGS, providerFeeFlatKobo: 10_000 });
    expect(estimateProviderFeesKobo(100_000, withFlat)).toBe(2_150 + 10_000);
  });

  it("only confirms a split that reports the store's own subaccount and at least its share", () => {
    const expected = { subaccountCode: "RS_A", storeShareKobo: 100_000 };
    expect(isSplitConfirmed({ status: "applied", subaccountCode: "RS_A", storeAmountKobo: 100_000 }, expected)).toBe(true);
    expect(isSplitConfirmed({ status: "applied", subaccountCode: "RS_B", storeAmountKobo: 100_000 }, expected)).toBe(false);
    expect(isSplitConfirmed({ status: "applied", subaccountCode: "RS_A", storeAmountKobo: 99_999 }, expected)).toBe(false);
    expect(isSplitConfirmed({ status: "unknown" }, expected)).toBe(false);
    expect(isSplitConfirmed(undefined, expected)).toBe(false);
  });

  it("reads Flutterwave split data fail-closed", () => {
    expect(readFlutterwaveSplit({ subaccounts: [{ id: "RS_A", amount: 1000 }] })).toEqual({
      status: "applied",
      subaccountCode: "RS_A",
      storeAmountKobo: 100_000,
    });
    expect(readFlutterwaveSplit({ amount: 1000 })).toEqual({ status: "unknown" });
    expect(readFlutterwaveSplit({ subaccounts: [{ id: 42 }] })).toEqual({ status: "unknown" });
  });
});

describe("Paystack fee estimate (default settings)", () => {
  it("matches 1.5% + ₦100, capped at ₦2,000, plus VAT, and never under-counts", async () => {
    const { DEFAULT_SETTINGS } = await import("@/lib/settings/schema");
    const paystack = feeRuleFromSettings(DEFAULT_SETTINGS);
    const actual = (totalKobo: number) => Math.ceil(Math.min(totalKobo * 0.015 + 10_000, 200_000) * 1.075);
    for (const total of [300_000, 1_000_000, 5_000_000, 12_666_700, 20_000_000, 100_000_000]) {
      const stamp = total > DEFAULT_SETTINGS.stampDutyThresholdKobo ? DEFAULT_SETTINGS.stampDutyKobo : 0;
      const estimate = estimateProviderFeesKobo(total, paystack) - stamp;
      expect(estimate).toBeGreaterThanOrEqual(actual(total));
      // Within ₦15 of the real fee: close enough not to refuse safe gifts.
      expect(estimate - actual(total)).toBeLessThanOrEqual(1_500);
    }
    // Large payments stop at ₦2,150 (₦2,000 + VAT).
    expect(estimateProviderFeesKobo(100_000_000, paystack) - DEFAULT_SETTINGS.stampDutyKobo).toBe(215_000);
  });
});
