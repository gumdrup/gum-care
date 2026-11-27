import type { AppSettings } from "@/lib/settings/schema";

export type ServiceFeeTiers = AppSettings["serviceFeeTiers"];

/**
 * Tiered service fee for ONE item, in integer kobo.
 * `firstTierRatePercent` applies to the first `firstTierLimitKobo` of the price,
 * `aboveTierRatePercent` to the rest, then the result is rounded to the nearest
 * `roundingStepKobo` (halves round up). All maths is integer: rates become basis points.
 */
export function computeServiceFeeKobo(
  priceKobo: number,
  tiers: ServiceFeeTiers,
): number {
  if (!Number.isInteger(priceKobo) || priceKobo < 0) {
    throw new RangeError("Item price must be a non-negative integer number of kobo.");
  }

  const firstPortion = Math.min(priceKobo, tiers.firstTierLimitKobo);
  const abovePortion = Math.max(0, priceKobo - tiers.firstTierLimitKobo);
  const firstBps = Math.round(tiers.firstTierRatePercent * 100);
  const aboveBps = Math.round(tiers.aboveTierRatePercent * 100);

  // kobo * basis points; divide by 10_000 to get kobo, then by the step to round.
  const numerator = firstPortion * firstBps + abovePortion * aboveBps;
  const step = tiers.roundingStepKobo;
  return Math.round(numerator / (10_000 * step)) * step;
}

export interface PricedItem {
  productId: string;
  name: string;
  priceKobo: number;
}

export interface PricedLine extends PricedItem {
  serviceFeeKobo: number;
}

export interface CheckoutTotals {
  lines: PricedLine[];
  itemsSubtotalKobo: number;
  /** Sum of every item's service fee, shown to the giver as one line. */
  serviceFeeKobo: number;
  deliveryFeeKobo: number;
  deliveryIncluded: boolean;
  packagingFeeKobo: number;
  packagingIncluded: boolean;
  totalKobo: number;
}

/** Every checkout amount is computed here, on the server, from settings and packaging options. Never from the browser. */
export function computeCheckoutTotals(params: {
  items: PricedItem[];
  tiers: ServiceFeeTiers;
  deliveryFeeKobo: number;
  deliveryCovered: boolean;
  packagingFeeKobo?: number;
  packagingCovered?: boolean;
}): CheckoutTotals {
  const rawPackagingFeeKobo = params.packagingFeeKobo ?? 0;
  if (!Number.isInteger(rawPackagingFeeKobo) || rawPackagingFeeKobo < 0) {
    throw new RangeError(
      "Packaging fee must be a non-negative integer number of kobo.",
    );
  }

  const lines: PricedLine[] = params.items.map((item) => ({
    ...item,
    serviceFeeKobo: computeServiceFeeKobo(item.priceKobo, params.tiers),
  }));

  const itemsSubtotalKobo = lines.reduce((sum, l) => sum + l.priceKobo, 0);
  const serviceFeeKobo = lines.reduce((sum, l) => sum + l.serviceFeeKobo, 0);
  const deliveryIncluded = !params.deliveryCovered && lines.length > 0;
  const deliveryFeeKobo = deliveryIncluded ? params.deliveryFeeKobo : 0;

  const packagingCovered =
    params.packagingCovered ?? (params.packagingFeeKobo === undefined);
  const packagingIncluded = !packagingCovered && lines.length > 0;
  const packagingFeeKobo = packagingIncluded ? rawPackagingFeeKobo : 0;

  return {
    lines,
    itemsSubtotalKobo,
    serviceFeeKobo,
    deliveryFeeKobo,
    deliveryIncluded,
    packagingFeeKobo,
    packagingIncluded,
    totalKobo:
      itemsSubtotalKobo + serviceFeeKobo + deliveryFeeKobo + packagingFeeKobo,
  };
}
