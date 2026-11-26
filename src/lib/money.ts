/**
 * All money values in Gumdrup are stored as integer kobo (100 kobo = ₦1).
 * Format only at display time.
 */

export const KOBO_PER_NAIRA = 100;

export function assertIntegerKobo(kobo: number, label = "Amount"): void {
  if (!Number.isInteger(kobo)) {
    throw new RangeError(`${label} must be an integer number of kobo (received ${kobo})`);
  }
}

export function nairaToKobo(naira: number): number {
  if (!Number.isFinite(naira)) {
    throw new RangeError(`Naira amount must be finite (received ${naira})`);
  }
  return Math.round(naira * KOBO_PER_NAIRA);
}

export function koboToNaira(kobo: number): number {
  assertIntegerKobo(kobo);
  return kobo / KOBO_PER_NAIRA;
}

export function formatKobo(
  kobo: number,
  options: { showDecimals?: boolean } = {},
): string {
  assertIntegerKobo(kobo);

  const isNegative = kobo < 0;
  const absoluteKobo = Math.abs(kobo);
  const hasFraction = absoluteKobo % KOBO_PER_NAIRA !== 0;
  const showDecimals = options.showDecimals ?? hasFraction;

  const naira = absoluteKobo / KOBO_PER_NAIRA;
  const formattedNumber = new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(naira);

  return `${isNegative ? "-" : ""}₦${formattedNumber}`;
}
