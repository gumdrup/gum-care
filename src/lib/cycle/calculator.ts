import { z } from "zod";

/** Two fixed delivery days per week: Tuesday (2) and Friday (5). */
export const DEFAULT_DELIVERY_DAYS_OF_WEEK: readonly number[] = [2, 5];

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.")
  .refine((value) => isValidIsoCalendarDate(value), {
    message: "Enter a valid calendar date.",
  });

export const cycleInputSchema = z.object({
  lastPeriodStartDate: isoDateSchema,
  cycleLengthDays: z
    .number({ invalid_type_error: "Cycle length must be a number." })
    .int("Cycle length must be a whole number of days.")
    .min(21, "Cycle length must be at least 21 days.")
    .max(45, "Cycle length cannot exceed 45 days."),
});

export interface CycleScheduleInput {
  lastPeriodStartDate: string;
  cycleLengthDays: number;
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
  });

  if (
    !Number.isInteger(input.giftingCutoffDaysBeforePeriod) ||
    input.giftingCutoffDaysBeforePeriod < 0
  ) {
    throw new RangeError(
      "giftingCutoffDaysBeforePeriod must be a non-negative integer.",
    );
  }

  let predictedStart = addUtcDays(
    parseIsoDateUtc(validated.lastPeriodStartDate),
    validated.cycleLengthDays,
  );

  if (input.referenceDate) {
    const ref = parseIsoDateUtc(input.referenceDate);
    while (predictedStart.getTime() <= ref.getTime()) {
      predictedStart = addUtcDays(predictedStart, validated.cycleLengthDays);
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
      giftingCutoffDaysBeforePeriod: input.giftingCutoffDaysBeforePeriod,
      referenceDate: input.referenceDate,
    });
  }

  const validated = cycleInputSchema.parse({
    lastPeriodStartDate: input.lastPeriodStartDate,
    cycleLengthDays: input.cycleLengthDays,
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
  let predictedStart = addUtcDays(
    parseIsoDateUtc(validated.lastPeriodStartDate),
    validated.cycleLengthDays,
  );

  if (input.referenceDate) {
    const ref = parseIsoDateUtc(input.referenceDate);
    while (predictedStart.getTime() <= ref.getTime()) {
      predictedStart = addUtcDays(predictedStart, validated.cycleLengthDays);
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
