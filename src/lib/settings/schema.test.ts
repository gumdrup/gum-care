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

  it("rejects service fee percentages outside 0–30%", () => {
    expect(() => validateSettingValue("serviceFeePercent", 31)).toThrow();
    expect(() => validateSettingValue("serviceFeePercent", -1)).toThrow();
  });

  it("only accepts Gumdrup or Giver as processing fee bearer", () => {
    expect(validateSettingValue("processingFeePaidBy", "giver")).toBe("giver");
    expect(() => validateSettingValue("processingFeePaidBy", "store")).toThrow();
    expect(DEFAULT_SETTINGS.processingFeePaidBy).toBe("gumdrup");
  });

  it("rejects basket size or list cap under 1 or non-integer", () => {
    expect(() => validateSettingValue("itemsPerBasket", 0)).toThrow();
    expect(() => validateSettingValue("itemsPerBasket", -3)).toThrow();
    expect(() => validateSettingValue("itemsPerBasket", 2.5)).toThrow();
    expect(() => validateSettingValue("basketsPerCycle", 0)).toThrow();
    expect(() => validateSettingValue("itemsPerList", 0)).toThrow();
  });

  it("rejects non-integer or negative kobo fees", () => {
    expect(() => validateSettingValue("deliveryBaseKobo", -100)).toThrow();
    expect(() => validateSettingValue("deliveryBaseKobo", 2500.5)).toThrow();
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

  it("validates service charge, delivery pricing, partner store discovery radius, slot caps, and 2-day cycle cutoff", () => {
    expect(DEFAULT_SETTINGS.serviceFeePercent).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_SETTINGS.serviceFeeMinKobo).toBeGreaterThanOrEqual(0);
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

    // Brief defaults: ₦1,500 base + ₦500 per started 1.5 km; concierge 10% clamped ₦1,000–₦5,000, 75% to store.
    expect(DEFAULT_SETTINGS.deliveryBaseKobo).toBe(150_000);
    expect(DEFAULT_SETTINGS.deliveryPerStepKobo).toBe(50_000);
    expect(DEFAULT_SETTINGS.deliveryStepKm).toBe(1.5);
    expect(
      DEFAULT_SETTINGS.personalShopperStoreSharePercent /
        DEFAULT_SETTINGS.personalShopperConciergePercent,
    ).toBe(0.75);

    // Rejects out-of-range values.
    expect(() => validateSettingValue("serviceFeePercent", -1)).toThrow();
    expect(() => validateSettingValue("serviceFeePercent", 35)).toThrow();
    expect(() => validateSettingValue("storeDiscoveryRadiusKm", 0)).toThrow();
    expect(() => validateSettingValue("riderFareAdjustmentCapKobo", -1)).toThrow();
    expect(() => validateSettingValue("defaultStoreProductSlots", 0)).toThrow();
    expect(() =>
      validateSettingValue("giftingCutoffDaysBeforePeriod", -1),
    ).toThrow();
    expect(() => validateSettingValue("deliveryStepKm", 0)).toThrow();
  });
});
