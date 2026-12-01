import { describe, expect, it } from "vitest";
import { addMonthsClamped, calculateRestockSchedule, restockInputSchema } from "./calculator";

describe("restock schedule", () => {
  it("repeats monthly on the same day, clamped to the end of short months", () => {
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsClamped("2028-01-30", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2026-11-15", 2)).toBe("2027-01-15");
  });

  it("gifting closes the configured days before the restock day", () => {
    expect(calculateRestockSchedule({ restockDate: "2026-12-15", giftingCutoffDaysBeforeRestock: 2 })).toEqual({
      restockDate: "2026-12-15",
      shipDate: "2026-12-13",
      giftingCutoffDate: "2026-12-13",
    });
  });

  it("finds the cycle still taking gifts today, from a past anchor", () => {
    const s = calculateRestockSchedule({ restockDate: "2026-09-10", giftingCutoffDaysBeforeRestock: 2, cutoffOnOrAfter: "2026-12-01" });
    expect(s.restockDate).toBe("2026-12-10");
    // On the cutoff day itself gifting is still open; the day after rolls to next month.
    expect(calculateRestockSchedule({ restockDate: "2026-09-10", giftingCutoffDaysBeforeRestock: 2, cutoffOnOrAfter: "2026-12-08" }).restockDate).toBe("2026-12-10");
    expect(calculateRestockSchedule({ restockDate: "2026-09-10", giftingCutoffDaysBeforeRestock: 2, cutoffOnOrAfter: "2026-12-09" }).restockDate).toBe("2027-01-10");
  });

  it("restocking every two months counts from her restock day", () => {
    const s = calculateRestockSchedule({
      restockDate: "2026-10-05",
      restockIntervalCycles: 2,
      giftingCutoffDaysBeforeRestock: 2,
      cutoffOnOrAfter: "2026-11-01",
    });
    expect(s.restockDate).toBe("2026-12-05");
  });

  it("rolls to the cycle after a given restock day", () => {
    expect(
      calculateRestockSchedule({ restockDate: "2026-12-05", giftingCutoffDaysBeforeRestock: 2, restockAfter: "2026-12-05" }).restockDate,
    ).toBe("2027-01-05");
  });

  it("rejects an invalid date and reads a legacy 3 as every two months", () => {
    expect(() => restockInputSchema.parse({ restockDate: "2026-02-30" })).toThrow();
    expect(restockInputSchema.parse({ restockDate: "2026-02-03", restockIntervalCycles: 3 }).restockIntervalCycles).toBe(2);
  });
});
