import { z } from "zod";

/** Two fixed delivery days per week: Tuesday (2) and Friday (5). */
export const DEFAULT_DELIVERY_DAYS_OF_WEEK: readonly number[] = [2, 5];

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.")
  .refine((value) => isValidIsoCalendarDate(value), {
    message: "Enter a valid calendar date.",
  });

/**
 * Restock every 1 or 2 cycles. Shorter windows keep shelf prices close to what
 * was quoted and build the habit faster. A legacy 3 (from before this limit) is
 * read as 2 rather than rejected, so older profiles and drafts keep working.
 */
export const restockIntervalSchema = z
  .number({ invalid_type_error: "Restock interval must be a number." })
  .int("Restock interval must be 1 or 2 cycles.")
  .min(1, "Restock interval must be at least 1 cycle.")
  .max(3, "Restock interval must be 1 or 2 cycles.")
  .transform((value) => (value >= 2 ? 2 : 1));

export const cycleInputSchema = z.object({
  lastPeriodStartDate: isoDateSchema,
  cycleLengthDays: z
    .number({ invalid_type_error: "Cycle length must be a number." })
    .int("Cycle length must be a whole number of days.")
    .min(21, "Cycle length must be at least 21 days.")
    .max(45, "Cycle length cannot exceed 45 days."),
  restockIntervalCycles: restockIntervalSchema.optional().default(1),
});

export interface CycleScheduleInput {
  lastPeriodStartDate: string;
  cycleLengthDays: number;
  /** Number of cycles per restock window (1 = monthly, 2 = bi-monthly; a legacy 3 counts as 2). */
  restockIntervalCycles?: number;
  /**
   * Care Credits model: days before predicted period start when gifting closes
   * (default 2 days). When provided, giftingCutoffDate and ready/shipDate are
   * computed directly as `predictedPeriodStart - giftingCutoffDaysBeforePeriod`.
   */
  giftingCutoffDaysBeforePeriod?: number;
  /** Legacy physical-delivery lead time (used only when giftingCutoffDaysBeforePeriod is omitted). */
  shipDateDaysBeforePeriod: number;
  /** Legacy cutoff days before ship date (used only when giftingCutoffDaysBeforePeriod is omitted). */
  giftingCutoffDaysBeforeShip: number;
  /** Days of week (0 = Sunday .. 6 = Saturday) on which deliveries run */
  deliveryDaysOfWeek?: readonly number[];
  /** Optional YYYY-MM-DD reference date; if set, rolls past predicted starts forward */
  referenceDate?: string;
}

export interface CareCycleWindowInput {
  lastPeriodStartDate: string;
  cycleLengthDays: number;
  restockIntervalCycles?: number;
  giftingCutoffDaysBeforePeriod: number;
  referenceDate?: string;
}

export interface CycleSchedule {
  predictedPeriodStart: string;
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
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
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

/**
 * Snaps a target ship date to the nearest delivery day of the week.
 * On an exact tie (equidistant earlier and later delivery days), prefers the
 * earlier date so the package arrives before her period rather than late.
 */
export function snapToNearestDeliveryDay(
  targetDate: Date,
  deliveryDaysOfWeek: readonly number[] = DEFAULT_DELIVERY_DAYS_OF_WEEK,
): Date {
  const validDays = new Set(
    deliveryDaysOfWeek.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  );
  if (validDays.size === 0) {
    throw new RangeError("At least one valid delivery day (0-6) is required.");
  }

  if (validDays.has(targetDate.getUTCDay())) {
    return new Date(targetDate.getTime());
  }

  for (let delta = 1; delta <= 6; delta += 1) {
    const earlier = addUtcDays(targetDate, -delta);
    if (validDays.has(earlier.getUTCDay())) {
      return earlier;
    }
    const later = addUtcDays(targetDate, delta);
    if (validDays.has(later.getUTCDay())) {
      return later;
    }
  }

  return new Date(targetDate.getTime());
}

export function calculateCareCycleWindow(
  input: CareCycleWindowInput,
): CycleSchedule {
  const validated = cycleInputSchema.parse({
    lastPeriodStartDate: input.lastPeriodStartDate,
    cycleLengthDays: input.cycleLengthDays,
    restockIntervalCycles: input.restockIntervalCycles ?? 1,
  });

  if (
    !Number.isInteger(input.giftingCutoffDaysBeforePeriod) ||
    input.giftingCutoffDaysBeforePeriod < 0
  ) {
    throw new RangeError(
      "giftingCutoffDaysBeforePeriod must be a non-negative integer.",
    );
  }

  const cadenceDays =
    validated.cycleLengthDays * validated.restockIntervalCycles;
  let predictedStart = addUtcDays(
    parseIsoDateUtc(validated.lastPeriodStartDate),
    cadenceDays,
  );

  if (input.referenceDate) {
    const ref = parseIsoDateUtc(input.referenceDate);
    while (predictedStart.getTime() <= ref.getTime()) {
      predictedStart = addUtcDays(predictedStart, cadenceDays);
    }
  }

  const cutoffDate = addUtcDays(
    predictedStart,
    -input.giftingCutoffDaysBeforePeriod,
  );
  const formattedCutoff = formatIsoDateUtc(cutoffDate);

  return {
    predictedPeriodStart: formatIsoDateUtc(predictedStart),
    shipDate: formattedCutoff,
    giftingCutoffDate: formattedCutoff,
  };
}

/**
 * Pure function returning predicted period start, ready/ship date, and gifting cutoff.
 * When `giftingCutoffDaysBeforePeriod` is supplied (the Care Credits 2-day model),
 * gifting stays open until `predictedPeriodStart - giftingCutoffDaysBeforePeriod`.
 */
export function calculateCycleSchedule(
  input: CycleScheduleInput,
): CycleSchedule {
  if (input.giftingCutoffDaysBeforePeriod !== undefined) {
    return calculateCareCycleWindow({
      lastPeriodStartDate: input.lastPeriodStartDate,
      cycleLengthDays: input.cycleLengthDays,
      restockIntervalCycles: input.restockIntervalCycles,
      giftingCutoffDaysBeforePeriod: input.giftingCutoffDaysBeforePeriod,
      referenceDate: input.referenceDate,
    });
  }

  const validated = cycleInputSchema.parse({
    lastPeriodStartDate: input.lastPeriodStartDate,
    cycleLengthDays: input.cycleLengthDays,
    restockIntervalCycles: input.restockIntervalCycles ?? 1,
  });

  if (
    !Number.isInteger(input.shipDateDaysBeforePeriod) ||
    input.shipDateDaysBeforePeriod < 1
  ) {
    throw new RangeError("shipDateDaysBeforePeriod must be a positive integer.");
  }

  if (
    !Number.isInteger(input.giftingCutoffDaysBeforeShip) ||
    input.giftingCutoffDaysBeforeShip < 1
  ) {
    throw new RangeError(
      "giftingCutoffDaysBeforeShip must be a positive integer.",
    );
  }

  const deliveryDays = input.deliveryDaysOfWeek ?? DEFAULT_DELIVERY_DAYS_OF_WEEK;
  const cadenceDays =
    validated.cycleLengthDays * validated.restockIntervalCycles;
  let predictedStart = addUtcDays(
    parseIsoDateUtc(validated.lastPeriodStartDate),
    cadenceDays,
  );

  if (input.referenceDate) {
    const ref = parseIsoDateUtc(input.referenceDate);
    while (predictedStart.getTime() <= ref.getTime()) {
      predictedStart = addUtcDays(predictedStart, cadenceDays);
    }
  }

  const rawShipDate = addUtcDays(
    predictedStart,
    -input.shipDateDaysBeforePeriod,
  );
  const shipDate = snapToNearestDeliveryDay(rawShipDate, deliveryDays);
  const giftingCutoffDate = addUtcDays(
    shipDate,
    -input.giftingCutoffDaysBeforeShip,
  );

  return {
    predictedPeriodStart: formatIsoDateUtc(predictedStart),
    shipDate: formatIsoDateUtc(shipDate),
    giftingCutoffDate: formatIsoDateUtc(giftingCutoffDate),
  };
}
