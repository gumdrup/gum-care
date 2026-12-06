import { describe, expect, it } from "vitest";
import { bucketTrend, parseOverviewRange, resolveOverviewRange } from "./overview-range";

// Sunday 6 Dec 2026, 12:00 Lagos.
const NOW = new Date("2026-12-06T11:00:00Z");

describe("resolveOverviewRange", () => {
  it("starts 7 and 30 day ranges at Lagos midnight", () => {
    const r = resolveOverviewRange("7d", NOW);
    expect(r).toMatchObject({ unit: "day", startDay: "2026-11-30", today: "2026-12-06" });
    expect(r.since?.toISOString()).toBe("2026-11-29T23:00:00.000Z");
    expect(resolveOverviewRange("30d", NOW).startDay).toBe("2026-11-07");
  });

  it("makes 3 months 13 whole weeks starting on a Monday", () => {
    const r = resolveOverviewRange("90d", NOW);
    expect(r).toMatchObject({ unit: "week", startDay: "2026-09-07" });
  });

  it("has no start for all time", () => {
    expect(resolveOverviewRange("all", NOW)).toMatchObject({ unit: "month", startDay: null, since: null });
  });

  it("uses the Lagos day just after UTC midnight", () => {
    expect(resolveOverviewRange("7d", new Date("2026-12-05T23:30:00Z")).today).toBe("2026-12-06");
  });
});

describe("bucketTrend", () => {
  const rows = [
    { _id: "2026-12-01", grossKobo: 1000, checkouts: 1 },
    { _id: "2026-12-06", grossKobo: 500, checkouts: 2 },
    { _id: "2026-08-15", grossKobo: 700, checkouts: 1 },
  ];

  it("zero-fills one bucket per day", () => {
    const points = bucketTrend(rows, resolveOverviewRange("7d", NOW));
    expect(points).toHaveLength(7);
    expect(points[0]).toEqual({ start: "2026-11-30", grossKobo: 0, checkouts: 0 });
    expect(points[1]).toEqual({ start: "2026-12-01", grossKobo: 1000, checkouts: 1 });
    expect(points[6]).toEqual({ start: "2026-12-06", grossKobo: 500, checkouts: 2 });
  });

  it("sums days into Monday weeks for 3 months", () => {
    const points = bucketTrend(rows, resolveOverviewRange("90d", NOW));
    expect(points).toHaveLength(13);
    expect(points.at(-1)).toEqual({ start: "2026-11-30", grossKobo: 1500, checkouts: 3 });
  });

  it("runs month by month from the first paid day for all time", () => {
    const points = bucketTrend(rows, resolveOverviewRange("all", NOW));
    expect(points.map((p) => p.start)).toEqual(["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(points[0]?.grossKobo).toBe(700);
    expect(points.at(-1)?.checkouts).toBe(3);
  });
});

describe("parseOverviewRange", () => {
  it("defaults to 30 days", () => {
    expect(parseOverviewRange(null)).toBe("30d");
    expect(parseOverviewRange("90d")).toBe("90d");
  });
});
