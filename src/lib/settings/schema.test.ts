import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  appSettingsSchema,
  validateSettingValue,
} from "./schema";

describe("settings validation schema", () => {
  it("accepts all PRD default settings", () => {
    expect(() => appSettingsSchema.parse(DEFAULT_SETTINGS)).not.toThrow();
    expect(DEFAULT_SETTINGS.reminderLeadTimeDays).toBe(10);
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
});
