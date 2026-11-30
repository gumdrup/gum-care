import { describe, expect, it } from "vitest";
import { calculateCareCycleWindow, calculateCycleSchedule } from "./calculator";

describe("calculateCycleSchedule (pure cycle function)", () => {
  it("calculates a normal 28-day cycle using lead times from settings", () => {
    // 2026-11-01 + 28 = 2026-11-29 (Sun)
    // raw ship = 2026-11-26 (Thu) -> nearest Tue(2)/Fri(5) is Fri 2026-11-27
    // cutoff = 2026-11-27 - 5 = 2026-11-22
    const result = calculateCycleSchedule({
      lastPeriodStartDate: "2026-11-01",
      cycleLengthDays: 28,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });

    expect(result).toEqual({
      predictedPeriodStart: "2026-11-29",
      shipDate: "2026-11-27",
      giftingCutoffDate: "2026-11-22",
    });
  });

  it("handles a short 21-day cycle", () => {
    // 2026-11-02 + 21 = 2026-11-23 (Mon)
    // raw ship = 2026-11-20 (Fri) -> already a delivery day!
    // cutoff = 2026-11-15
    const result = calculateCycleSchedule({
      lastPeriodStartDate: "2026-11-02",
      cycleLengthDays: 21,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });

    expect(result).toEqual({
      predictedPeriodStart: "2026-11-23",
      shipDate: "2026-11-20",
      giftingCutoffDate: "2026-11-15",
    });
  });

  it("handles a long 38-day cycle crossing a month boundary", () => {
    // 2026-11-10 + 38 = 2026-12-18 (Fri)
    // raw ship = 2026-12-15 (Tue) -> already a delivery day!
    // cutoff = 2026-12-10
    const result = calculateCycleSchedule({
      lastPeriodStartDate: "2026-11-10",
      cycleLengthDays: 38,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });

    expect(result).toEqual({
      predictedPeriodStart: "2026-12-18",
      shipDate: "2026-12-15",
      giftingCutoffDate: "2026-12-10",
    });
  });

  it("handles year and leap-year month boundaries accurately", () => {
    // Non-leap Feb: 2027-01-30 + 28 = 2027-02-27 (Sat)
    // raw ship = 2027-02-24 (Wed) -> nearest Tue(23) vs Fri(26): Tue is 1 day earlier
    const febNonLeap = calculateCycleSchedule({
      lastPeriodStartDate: "2027-01-30",
      cycleLengthDays: 28,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });
    expect(febNonLeap.predictedPeriodStart).toBe("2027-02-27");
    expect(febNonLeap.shipDate).toBe("2027-02-23");
    expect(febNonLeap.giftingCutoffDate).toBe("2027-02-18");

    // Leap year Feb: 2028-02-01 + 28 = 2028-02-29 (Tue)
    // raw ship = 2028-02-26 (Sat) -> nearest Fri(25, -1) vs Tue(29, +3) -> Fri 2028-02-25
    const febLeap = calculateCycleSchedule({
      lastPeriodStartDate: "2028-02-01",
      cycleLengthDays: 28,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });
    expect(febLeap.predictedPeriodStart).toBe("2028-02-29");
    expect(febLeap.shipDate).toBe("2028-02-25");

    // Year rollover: 2026-12-20 + 28 = 2027-01-17 (Sun)
    const yearRoll = calculateCycleSchedule({
      lastPeriodStartDate: "2026-12-20",
      cycleLengthDays: 28,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });
    expect(yearRoll.predictedPeriodStart).toBe("2027-01-17");
  });

  it("prefers the earlier delivery day on an exact tie and respects custom settings lead times", () => {
    // 2026-11-05 (Thu) + 28 = 2026-12-03 (Thu)
    // With shipDateDaysBeforePeriod = 4 -> raw ship = 2026-11-29 (Sun)
    // Sun is equidistant between Fri Nov 27 (-2) and Tue Dec 1 (+2) -> picks Fri Nov 27!
    // With giftingCutoffDaysBeforeShip = 7 -> cutoff = Nov 20
    const result = calculateCycleSchedule({
      lastPeriodStartDate: "2026-11-05",
      cycleLengthDays: 28,
      shipDateDaysBeforePeriod: 4,
      giftingCutoffDaysBeforeShip: 7,
    });

    expect(result).toEqual({
      predictedPeriodStart: "2026-12-03",
      shipDate: "2026-11-27",
      giftingCutoffDate: "2026-11-20",
    });
  });

  it("uses the 2-day before period cutoff when giftingCutoffDaysBeforePeriod is provided", () => {
    // 2026-11-01 + 28 = 2026-11-29 -> 2 days before = 2026-11-27 (no Tue/Fri snap)
    const careWindow = calculateCareCycleWindow({
      lastPeriodStartDate: "2026-11-01",
      cycleLengthDays: 28,
      giftingCutoffDaysBeforePeriod: 2,
    });
    expect(careWindow).toEqual({
      predictedPeriodStart: "2026-11-29",
      shipDate: "2026-11-27",
      giftingCutoffDate: "2026-11-27",
    });

    const viaSchedule = calculateCycleSchedule({
      lastPeriodStartDate: "2026-11-05",
      cycleLengthDays: 28,
      giftingCutoffDaysBeforePeriod: 2,
      shipDateDaysBeforePeriod: 3,
      giftingCutoffDaysBeforeShip: 5,
    });
    // 2026-11-05 + 28 = 2026-12-03 -> 2 days before = 2026-12-01
    expect(viaSchedule).toEqual({
      predictedPeriodStart: "2026-12-03",
      shipDate: "2026-12-01",
      giftingCutoffDate: "2026-12-01",
    });
  });

  it("supports a 2-cycle restock interval, and reads a legacy 3 as 2", () => {
    // 2026-11-01 + (28 * 2 = 56 days) = 2026-12-27 -> 2 days before = 2026-12-25
    const biMonthly = calculateCareCycleWindow({
      lastPeriodStartDate: "2026-11-01",
      cycleLengthDays: 28,
      restockIntervalCycles: 2,
      giftingCutoffDaysBeforePeriod: 2,
    });
    expect(biMonthly).toEqual({
      predictedPeriodStart: "2026-12-27",
      shipDate: "2026-12-25",
      giftingCutoffDate: "2026-12-25",
    });

    // Legacy 3 is capped at 2: 2026-11-01 + (30 * 2 = 60 days) = 2026-12-31 -> 2 days before = 2026-12-29
    const legacyThree = calculateCareCycleWindow({
      lastPeriodStartDate: "2026-11-01",
      cycleLengthDays: 30,
      restockIntervalCycles: 3,
      giftingCutoffDaysBeforePeriod: 2,
    });
    expect(legacyThree).toEqual({
      predictedPeriodStart: "2026-12-31",
      shipDate: "2026-12-29",
      giftingCutoffDate: "2026-12-29",
    });
  });
});
