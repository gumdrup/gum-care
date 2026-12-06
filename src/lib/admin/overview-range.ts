/**
 * Time ranges for the control Overview. Days are Lagos days (UTC+1, no DST), so a
 * payment at 00:30 Lagos time counts on the day the team sees on the wall clock.
 *
 * Every scoped number on the page uses the same `since`, so the chart's buckets
 * always add up to the totals above it. "3 months" is 13 whole weeks for that reason.
 */

export const OVERVIEW_RANGES = ["7d", "30d", "90d", "all"] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];
export type TrendUnit = "day" | "week" | "month";

export const DEFAULT_OVERVIEW_RANGE: OverviewRange = "30d";

export function parseOverviewRange(raw: string | null | undefined): OverviewRange {
  return (OVERVIEW_RANGES as readonly string[]).includes(raw ?? "") ? (raw as OverviewRange) : DEFAULT_OVERVIEW_RANGE;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

/** YYYY-MM-DD in Lagos time. */
export function lagosDay(at: Date): string {
  return new Date(at.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant a Lagos day starts. */
export function lagosMidnight(day: string): Date {
  return new Date(`${day}T00:00:00+01:00`);
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Monday of the week containing `day`. */
function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((dow + 6) % 7));
}

function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function nextMonth(month: string): string {
  const d = new Date(`${month}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

export interface ResolvedRange {
  range: OverviewRange;
  unit: TrendUnit;
  /** First Lagos day in the range; null for all time. */
  startDay: string | null;
  /** Instant the range starts; null for all time. */
  since: Date | null;
  today: string;
}

export function resolveOverviewRange(range: OverviewRange, now: Date): ResolvedRange {
  const today = lagosDay(now);
  let startDay: string | null;
  let unit: TrendUnit;
  switch (range) {
    case "7d":
      startDay = addDays(today, -6);
      unit = "day";
      break;
    case "30d":
      startDay = addDays(today, -29);
      unit = "day";
      break;
    case "90d":
      startDay = addDays(weekStart(today), -12 * 7);
      unit = "week";
      break;
    default:
      startDay = null;
      unit = "month";
  }
  return { range, unit, startDay, since: startDay ? lagosMidnight(startDay) : null, today };
}

export interface TrendPoint {
  /** First Lagos day of the bucket (YYYY-MM-DD). */
  start: string;
  grossKobo: number;
  checkouts: number;
}

/**
 * Turns per-day sums into the range's buckets, oldest first, zero-filled.
 * All time runs month by month from the first paid day (or this month if none).
 */
export function bucketTrend(
  dailyRows: Array<{ _id: string; grossKobo: number; checkouts: number }>,
  resolved: ResolvedRange,
): TrendPoint[] {
  const keyOf = (day: string) =>
    resolved.unit === "day" ? day : resolved.unit === "week" ? weekStart(day) : monthStart(day);

  const starts: string[] = [];
  if (resolved.unit === "month") {
    const firstDay = dailyRows.reduce((min, r) => (r._id < min ? r._id : min), resolved.today);
    for (let m = monthStart(firstDay); m <= resolved.today; m = nextMonth(m)) starts.push(m);
  } else {
    const step = resolved.unit === "day" ? 1 : 7;
    for (let d = resolved.startDay ?? resolved.today; d <= resolved.today; d = addDays(d, step)) starts.push(d);
  }

  const sums = new Map(starts.map((s) => [s, { start: s, grossKobo: 0, checkouts: 0 }]));
  for (const row of dailyRows) {
    const bucket = sums.get(keyOf(row._id));
    if (!bucket) continue;
    bucket.grossKobo += row.grossKobo;
    bucket.checkouts += row.checkouts;
  }
  return starts.map((s) => sums.get(s)!);
}
