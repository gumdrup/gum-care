import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import { checkSplitPayment, estimateProviderFeesKobo, feeRuleFromSettings, isSplitConfirmed } from "./split-guard";
import { readFlutterwaveSplit } from "./flutterwave";

const rule = feeRuleFromSettings(DEFAULT_SETTINGS);

describe("split payment safety guard", () => {
  it("passes a small gift: ₦3,000 of goods + ₦250 service charge", () => {
    const result = checkSplitPayment({ totalKobo: 325_000, storeShareKobo: 300_000 }, rule);
    // 2% of ₦3,250 = ₦65 estimated fee + ₦50 margin = ₦115 ≤ ₦250 remainder.
    expect(result).toMatchObject({ ok: true, gumdrupRemainderKobo: 25_000, estimatedFeesKobo: 6_500 });
  });

  it("blocks when the remainder is below the estimated fees", () => {
    const result = checkSplitPayment({ totalKobo: 1_005_000, storeShareKobo: 1_000_000 }, rule);
    expect(result.ok).toBe(false);
  });

  it("includes stamp duty only above ₦10,000", () => {
    expect(estimateProviderFeesKobo(1_000_000, rule)).toBe(20_000);
    expect(estimateProviderFeesKobo(1_000_100, rule)).toBe(20_002 + 5_000);
  });

  it("follows the fee settings, so a settings change changes the next estimate", () => {
    const capped = feeRuleFromSettings({ ...DEFAULT_SETTINGS, providerFeePercent: 1.4, providerFeeCapKobo: 200_000 });
    expect(estimateProviderFeesKobo(50_000_000, capped)).toBe(200_000 + 5_000);
    const withFlat = feeRuleFromSettings({ ...DEFAULT_SETTINGS, providerFeeFlatKobo: 10_000 });
    expect(estimateProviderFeesKobo(100_000, withFlat)).toBe(2_000 + 10_000);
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
