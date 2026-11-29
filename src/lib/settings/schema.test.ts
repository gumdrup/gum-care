import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  appSettingsSchema,
  validateSettingValue,
} from "./schema";

describe("settings validation schema", () => {
  it("accepts all PRD default settings", () => {
    expect(() => appSettingsSchema.parse(DEFAULT_SETTINGS)).not.toThrow();
    expect(DEFAULT_SETTINGS.reminderLeadTimeDays).toBe(5);
  });

  it("rejects service fee rates over 100% or below 0%", () => {
    expect(() =>
      validateSettingValue("serviceFeeTiers", {
        ...DEFAULT_SETTINGS.serviceFeeTiers,
        firstTierRatePercent: 101,
      }),
    ).toThrow();

    expect(() =>
      validateSettingValue("serviceFeeTiers", {
        ...DEFAULT_SETTINGS.serviceFeeTiers,
        aboveTierRatePercent: -1,
      }),
    ).toThrow();
  });

  it("rejects basket size or list cap under 1 or non-integer", () => {
    expect(() => validateSettingValue("itemsPerBasket", 0)).toThrow();
    expect(() => validateSettingValue("itemsPerBasket", -3)).toThrow();
    expect(() => validateSettingValue("itemsPerBasket", 2.5)).toThrow();
    expect(() => validateSettingValue("basketsPerCycle", 0)).toThrow();
    expect(() => validateSettingValue("itemsPerList", 0)).toThrow();
  });

  it("rejects non-integer or negative kobo fees", () => {
    expect(() => validateSettingValue("deliveryFeePerZoneKobo", -100)).toThrow();
    expect(() =>
      validateSettingValue("deliveryFeePerZoneKobo", 2500.5),
    ).toThrow();
  });

  it("rejects hold extension shorter than initial hold", () => {
    expect(() =>
      validateSettingValue("holdDurations", {
        initialMinutes: 15,
        paymentExtensionMinutes: 10,
      }),
    ).toThrow();
  });

  it("rejects commission percentage over 100%", () => {
    expect(() =>
      validateSettingValue("defaultAdminCommission", {
        mode: "percentage",
        flatAmountKobo: 80_000,
        percentageOfServiceFee: 120,
      }),
    ).toThrow();
  });

  it("rejects empty or duplicate open cities and supports multi-country entries", () => {
    expect(() => validateSettingValue("openCities", [])).toThrow();
    expect(() =>
      validateSettingValue("openCities", ["Abuja", "abuja"]),
    ).toThrow();

    const parsed = validateSettingValue("openCities", [
      { name: "Abuja", countryCode: "NG", countryName: "Nigeria" },
      { name: "Accra", countryCode: "GH", countryName: "Ghana" },
    ]);
    expect(parsed).toEqual([
      { name: "Abuja", countryCode: "NG", countryName: "Nigeria" },
      { name: "Accra", countryCode: "GH", countryName: "Ghana" },
    ]);
  });

  it("validates Care Credits, partner store discovery radius, slot caps, and 2-day cycle cutoff", () => {
    expect(DEFAULT_SETTINGS.serviceFeePercent).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.serviceFeeMinKobo).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.personalShopperFeeKobo).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.storeConciergeFeeKobo).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.personalShopperConciergePercent).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.personalShopperStoreSharePercent).toBeLessThanOrEqual(
      DEFAULT_SETTINGS.personalShopperConciergePercent,
    );
    expect(DEFAULT_SETTINGS.personalShopperConciergeMinKobo).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.personalShopperConciergeMaxKobo).toBeGreaterThanOrEqual(
      DEFAULT_SETTINGS.personalShopperConciergeMinKobo,
    );
    expect(DEFAULT_SETTINGS.riderFareAdjustmentCapKobo).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.defaultStoreProductSlots).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.storeDiscoveryRadiusKm).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.giftingCutoffDaysBeforePeriod).toBeGreaterThanOrEqual(0);

    // Sorts delivery allowance tiers ascending by maxKm automatically.
    const sorted = validateSettingValue("deliveryAllowanceTiers", [
      { maxKm: 10, allowanceKobo: 450_000 },
      { maxKm: 3, allowanceKobo: 200_000 },
    ]);
    expect(sorted.map((t) => t.maxKm)).toEqual([3, 10]);

    // Rejects out-of-range values.
    expect(() => validateSettingValue("serviceFeePercent", -1)).toThrow();
    expect(() => validateSettingValue("serviceFeePercent", 35)).toThrow();
    expect(() => validateSettingValue("storeDiscoveryRadiusKm", 0)).toThrow();
    expect(() => validateSettingValue("riderFareAdjustmentCapKobo", -1)).toThrow();
    expect(() => validateSettingValue("defaultStoreProductSlots", 0)).toThrow();
    expect(() =>
      validateSettingValue("giftingCutoffDaysBeforePeriod", -1),
    ).toThrow();
    expect(() => validateSettingValue("deliveryAllowanceTiers", [])).toThrow();
  });
});
