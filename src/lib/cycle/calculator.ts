import { z } from "zod";

/**
 * Her restock schedule. She picks a restock day; it repeats every month (or every two
 * months) on the same day of the month, clamped to the month's last day (31 Jan -> 28 Feb).
 * A "cycle" is the window that ends on a restock day: gifting for it closes
 * `giftingCutoffDaysBeforeRestock` days before that day. There is no period tracking.
 */

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.")
  .refine((value) => isValidIsoCalendarDate(value), {
    message: "Enter a valid calendar date.",
  });

/** Restock every 1 or 2 months. A legacy 3 is read as 2 rather than rejected. */
export const restockIntervalSchema = z
  .number({ invalid_type_error: "Restock interval must be a number." })
  .int("Restock every 1 or 2 months.")
  .min(1, "Restock at least every month.")
  .max(3, "Restock every 1 or 2 months.")
  .transform((value) => (value >= 2 ? 2 : 1));

export const restockInputSchema = z.object({
  /** Any restock day she picks; it repeats from there. */
  restockDate: isoDateSchema,
  restockIntervalCycles: restockIntervalSchema.optional().default(1),
});

export interface CycleSchedule {
  /** The restock day this cycle ends on (the package's `cycleStartDate`). */
  restockDate: string;
  /** Ready date: when gifting closes and the basket is ready (same as the cutoff). */
  shipDate: string;
  giftingCutoffDate: string;
}

export function isValidIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function parseIsoDateUtc(value: string): Date {
  if (!isValidIsoCalendarDate(value)) {
    throw new RangeError(`Invalid ISO calendar date: ${value}`);
  }
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatIsoDateUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addUtcDays(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/** `anchor` plus `months` calendar months, keeping the day of the month (clamped to month end). */
export function addMonthsClamped(anchor: string, months: number): string {
  const base = parseIsoDateUtc(anchor);
  const day = base.getUTCDate();
  const target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return formatIsoDateUtc(target);
}

export interface RestockScheduleInput {
  /** The restock day she picked (the anchor every later restock day repeats from). */
  restockDate: string;
  /** Every 1 or 2 months. */
  restockIntervalCycles?: number;
  /** Gifting for a cycle closes this many days before its restock day. */
  giftingCutoffDaysBeforeRestock: number;
  /** Only a cycle whose gifting cutoff is on or after this date (YYYY-MM-DD). */
  cutoffOnOrAfter?: string;
  /** Only a cycle whose restock day is on or after this date. */
  restockOnOrAfter?: string;
  /** Only a cycle whose restock day is strictly after this date (rolls to "the next one"). */
  restockAfter?: string;
}

function scheduleFor(restockDate: string, cutoffDays: number): CycleSchedule {
  const cutoff = formatIsoDateUtc(addUtcDays(parseIsoDateUtc(restockDate), -cutoffDays));
  return { restockDate, shipDate: cutoff, giftingCutoffDate: cutoff };
}

/**
 * The first restock cycle (anchor + k × interval months, k ≥ 0) that meets every given
 * condition. Without conditions it is the anchor's own cycle.
 */
export function calculateRestockSchedule(input: RestockScheduleInput): CycleSchedule {
  const parsed = restockInputSchema.parse({
    restockDate: input.restockDate,
    restockIntervalCycles: input.restockIntervalCycles ?? 1,
  });
  const cutoffDays = input.giftingCutoffDaysBeforeRestock;
  if (!Number.isInteger(cutoffDays) || cutoffDays < 0) {
    throw new RangeError("giftingCutoffDaysBeforeRestock must be a non-negative integer.");
  }
  // 1200 steps covers a century of monthly restocks from any anchor she could pick.
  for (let k = 0; k < 1200; k += 1) {
    const schedule = scheduleFor(addMonthsClamped(parsed.restockDate, k * parsed.restockIntervalCycles), cutoffDays);
    if (input.cutoffOnOrAfter && schedule.giftingCutoffDate < input.cutoffOnOrAfter) continue;
    if (input.restockOnOrAfter && schedule.restockDate < input.restockOnOrAfter) continue;
    if (input.restockAfter && schedule.restockDate <= input.restockAfter) continue;
    return schedule;
  }
  throw new RangeError("No restock date found in range.");
}
