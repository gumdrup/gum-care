import type { AppSettings } from "@/lib/settings/schema";
import type { PaymentSplitResult } from "./provider";

/**
 * Split payment safety guard.
 *
 * The provider takes its processing fee (and ₦50 stamp duty above ₦10,000) out of
 * Gumdrup's side of the split: Paystack with `bearer: "account"`, Flutterwave always for
 * a flat split. If Gumdrup's side cannot cover it, the store may not get its full share
 * (Flutterwave then skips the split entirely), although the gift looks successful.
 *
 * Rule 1 (before payment): Gumdrup's remainder must cover the estimated fees plus a margin.
 * Rule 2 (after payment): credit is written only if the provider confirms the split
 * (Paystack: `fees_split.subaccount` on the verified transaction; Flutterwave:
 * `meta.subaccount_split`). Anything unreadable is "unknown", treated as not applied
 * (fail closed: the order goes to needs_review).
 *
 * TEST-MODE TODO: run one real split payment in Paystack test mode and confirm
 * `fees_split` matches what was sent before going live.
 */

export interface FeeEstimateRule {
  providerFeePercent: number;
  /** 0 = no cap. */
  providerFeeCapKobo: number;
  providerFeeFlatKobo: number;
  stampDutyKobo: number;
  stampDutyThresholdKobo: number;
  feeSafetyMarginKobo: number;
}

export function feeRuleFromSettings(settings: AppSettings): FeeEstimateRule {
  return {
    providerFeePercent: settings.providerFeePercent,
    providerFeeCapKobo: settings.providerFeeCapKobo,
    providerFeeFlatKobo: settings.providerFeeFlatKobo,
    stampDutyKobo: settings.stampDutyKobo,
    stampDutyThresholdKobo: settings.stampDutyThresholdKobo,
    feeSafetyMarginKobo: settings.feeSafetyMarginKobo,
  };
}

/** Estimated provider fee on the total, plus stamp duty when the total is above the threshold. */
export function estimateProviderFeesKobo(totalKobo: number, rule: FeeEstimateRule): number {
  if (!Number.isInteger(totalKobo) || totalKobo < 0) {
    throw new RangeError("Total must be a non-negative integer number of kobo.");
  }
  // Round up: the estimate must never under-count.
  let percentFee = Math.ceil((totalKobo * Math.round(rule.providerFeePercent * 100)) / 10_000);
  if (rule.providerFeeCapKobo > 0) percentFee = Math.min(percentFee, rule.providerFeeCapKobo);
  const stamp = totalKobo > rule.stampDutyThresholdKobo ? rule.stampDutyKobo : 0;
  return percentFee + rule.providerFeeFlatKobo + stamp;
}

export interface SplitGuardResult {
  ok: boolean;
  totalKobo: number;
  storeShareKobo: number;
  gumdrupRemainderKobo: number;
  estimatedFeesKobo: number;
  requiredKobo: number;
}

/** Rule 1: may this split payment start? */
export function checkSplitPayment(
  params: { totalKobo: number; storeShareKobo: number },
  rule: FeeEstimateRule,
): SplitGuardResult {
  const gumdrupRemainderKobo = params.totalKobo - params.storeShareKobo;
  const estimatedFeesKobo = estimateProviderFeesKobo(params.totalKobo, rule);
  const requiredKobo = estimatedFeesKobo + rule.feeSafetyMarginKobo;
  return {
    ok: gumdrupRemainderKobo >= requiredKobo,
    totalKobo: params.totalKobo,
    storeShareKobo: params.storeShareKobo,
    gumdrupRemainderKobo,
    estimatedFeesKobo,
    requiredKobo,
  };
}

/** Rule 2: did the store's subaccount really receive its share? Internal no-subaccount stores settle straight to Gumdrup's main account. */
export function isSplitConfirmed(
  split: PaymentSplitResult | undefined,
  expected: { subaccountCode: string | null; storeShareKobo: number },
): boolean {
  if (expected.subaccountCode === null) return true;
  if (!split || split.status !== "applied") return false;
  if (split.subaccountCode !== expected.subaccountCode) return false;
  return typeof split.storeAmountKobo === "number" && split.storeAmountKobo >= expected.storeShareKobo;
}
