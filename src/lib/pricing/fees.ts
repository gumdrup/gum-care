import type { AppSettings, DeliveryAllowanceTier } from "@/lib/settings/schema";

export type ServiceFeeTiers = AppSettings["serviceFeeTiers"];

/**
 * Care Credits service fee on an item subtotal (integer kobo):
 * `max(round(itemsSubtotalKobo * serviceFeePercent / 100), serviceFeeMinKobo)`
 * Returns 0 when the subtotal is 0. Uses integer basis-point arithmetic.
 */
export function computeCareCreditServiceFeeKobo(
  itemsSubtotalKobo: number,
  params: {
    serviceFeePercent: number;
    serviceFeeMinKobo: number;
  },
): number {
  if (!Number.isInteger(itemsSubtotalKobo) || itemsSubtotalKobo < 0) {
    throw new RangeError(
      "Items subtotal must be a non-negative integer number of kobo.",
    );
  }
  if (
    !Number.isInteger(params.serviceFeeMinKobo) ||
    params.serviceFeeMinKobo < 0
  ) {
    throw new RangeError(
      "Minimum service fee must be a non-negative integer number of kobo.",
    );
  }
  if (
    !Number.isFinite(params.serviceFeePercent) ||
    params.serviceFeePercent < 0 ||
    params.serviceFeePercent > 100
  ) {
    throw new RangeError("Service fee percentage must be between 0 and 100.");
  }

  if (itemsSubtotalKobo === 0) return 0;

  const bps = Math.round(params.serviceFeePercent * 100);
  const percentageFeeKobo = Math.round((itemsSubtotalKobo * bps) / 10_000);
  return Math.max(percentageFeeKobo, params.serviceFeeMinKobo);
}

/**
 * Straight-line (haversine) to road-distance multiplier used to price local
 * store-dispatched delivery allowances realistically for urban Nigerian roads.
 */
export const ROAD_DISTANCE_MULTIPLIER = 1.5;

/**
 * Converts a straight-line distance (km) into an estimated road distance (km),
 * rounded to 1 decimal place.
 */
export function computeEstimatedRoadDistanceKm(straightLineKm: number): number {
  if (!Number.isFinite(straightLineKm) || straightLineKm < 0) {
    throw new RangeError(
      "Distance must be a non-negative finite number of km.",
    );
  }
  return Math.round(straightLineKm * ROAD_DISTANCE_MULTIPLIER * 10) / 10;
}

/**
 * Resolves the flat store delivery allowance for a given store-to-customer
 * road-adjusted distance (km) from distance-tiered settings.
 */
export function computeDeliveryAllowanceKobo(
  distanceKm: number,
  tiers: ReadonlyArray<DeliveryAllowanceTier>,
): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(
      "Distance must be a non-negative finite number of km.",
    );
  }
  if (tiers.length === 0) {
    throw new RangeError("At least one delivery allowance tier is required.");
  }
  const sorted = [...tiers].sort((a, b) => a.maxKm - b.maxKm);
  const matched = sorted.find((tier) => distanceKm <= tier.maxKm);
  return (matched ?? sorted[sorted.length - 1]!).allowanceKobo;
}

export interface PersonalShopperPricingBreakdown {
  basketTotalKobo: number;
  /** Customer-facing concierge line (clamped between min floor and max cap). */
  conciergeFeeKobo: number;
  /** Store's proportional share (e.g. 15/20 = 75%) of conciergeFeeKobo. */
  storeConciergeShareKobo: number;
  /** Gumdrup's proportional share (e.g. 5/20 = 25%) of conciergeFeeKobo. */
  gumdrupConciergeShareKobo: number;
  /** Distance-tiered doorstep delivery fee (100% passed to the store for the rider). */
  deliveryFeeKobo: number;
  /** Combined customer upgrade total: conciergeFeeKobo + deliveryFeeKobo. */
  totalFeeKobo: number;
}

/**
 * Option A Personal Shopper & Delivery pricing:
 * - Concierge = `conciergePercent`% of the recipient's full basket value,
 *   clamped between `minConciergeKobo` (e.g. ₦2,000) and `maxConciergeKobo` (e.g. ₦5,000; 0 = uncapped).
 * - Concierge split is strictly proportional (`storeSharePercent / conciergePercent` to the store,
 *   remainder to Gumdrup) at the floor, middle, and cap with zero rounding drift.
 * - Doorstep delivery = distance-tiered flat fee from her location to the store (100% pass-through to store).
 */
export function computePersonalShopperPricing(params: {
  basketTotalKobo: number;
  conciergePercent: number;
  storeSharePercent: number;
  minConciergeKobo: number;
  maxConciergeKobo: number;
  deliveryFeeKobo: number;
}): PersonalShopperPricingBreakdown {
  const {
    basketTotalKobo,
    conciergePercent,
    storeSharePercent,
    minConciergeKobo,
    maxConciergeKobo,
    deliveryFeeKobo,
  } = params;

  if (!Number.isInteger(basketTotalKobo) || basketTotalKobo < 0) {
    throw new RangeError(
      "Basket total must be a non-negative integer number of kobo.",
    );
  }
  if (!Number.isInteger(minConciergeKobo) || minConciergeKobo < 0) {
    throw new RangeError(
      "Minimum concierge fee must be a non-negative integer number of kobo.",
    );
  }
  if (!Number.isInteger(maxConciergeKobo) || maxConciergeKobo < 0) {
    throw new RangeError(
      "Maximum concierge fee must be a non-negative integer number of kobo.",
    );
  }
  if (!Number.isInteger(deliveryFeeKobo) || deliveryFeeKobo < 0) {
    throw new RangeError(
      "Delivery fee must be a non-negative integer number of kobo.",
    );
  }
  if (
    !Number.isFinite(conciergePercent) ||
    conciergePercent < 0 ||
    conciergePercent > 100
  ) {
    throw new RangeError("Concierge percentage must be between 0 and 100.");
  }
  if (
    !Number.isFinite(storeSharePercent) ||
    storeSharePercent < 0 ||
    storeSharePercent > 100
  ) {
    throw new RangeError(
      "Store concierge share percentage must be between 0 and 100.",
    );
  }

  const bps = Math.round(conciergePercent * 100);
  const rawConciergeKobo = Math.round((basketTotalKobo * bps) / 10_000);
  const effectiveMin =
    maxConciergeKobo > 0
      ? Math.min(minConciergeKobo, maxConciergeKobo)
      : minConciergeKobo;
  let conciergeFeeKobo = Math.max(rawConciergeKobo, effectiveMin);
  if (maxConciergeKobo > 0) {
    conciergeFeeKobo = Math.min(conciergeFeeKobo, maxConciergeKobo);
  }

  const clampedStorePct = Math.min(storeSharePercent, conciergePercent);
  const storeConciergeShareKobo =
    conciergePercent > 0
      ? Math.round((conciergeFeeKobo * clampedStorePct) / conciergePercent)
      : 0;
  const gumdrupConciergeShareKobo = conciergeFeeKobo - storeConciergeShareKobo;

  return {
    basketTotalKobo,
    conciergeFeeKobo,
    storeConciergeShareKobo,
    gumdrupConciergeShareKobo,
    deliveryFeeKobo,
    totalFeeKobo: conciergeFeeKobo + deliveryFeeKobo,
  };
}

export interface CareCheckoutTotals {
  lines: PricedItem[];
  itemsSubtotalKobo: number;
  serviceFeeKobo: number;
  personalShopperFeeKobo: number;
  personalShopperIncluded: boolean;
  totalKobo: number;
}

/**
 * Care Credits checkout formula:
 * - Item contributions: `itemsSubtotalKobo + serviceFeeKobo` (5% configurable, min floor; 0 delivery/packaging).
 * - Optional Personal Shopper & Delivery upgrade: flat `personalShopperFeeKobo` (can be bought alone or with items).
 * Partner stores receive 100% of redeemed Care Credits with 0% commission cut.
 */
export function computeCareCheckoutTotals(params: {
  items: PricedItem[];
  serviceFeePercent: number;
  serviceFeeMinKobo: number;
  includePersonalShopper?: boolean;
  personalShopperFeeKobo?: number;
}): CareCheckoutTotals {
  for (const item of params.items) {
    if (!Number.isInteger(item.priceKobo) || item.priceKobo < 0) {
      throw new RangeError(
        "Item price must be a non-negative integer number of kobo.",
      );
    }
  }

  const rawPersonalShopperFee = params.personalShopperFeeKobo ?? 0;
  if (!Number.isInteger(rawPersonalShopperFee) || rawPersonalShopperFee < 0) {
    throw new RangeError(
      "Personal shopper fee must be a non-negative integer number of kobo.",
    );
  }

  const itemsSubtotalKobo = params.items.reduce(
    (sum, item) => sum + item.priceKobo,
    0,
  );
  const serviceFeeKobo = computeCareCreditServiceFeeKobo(itemsSubtotalKobo, {
    serviceFeePercent: params.serviceFeePercent,
    serviceFeeMinKobo: params.serviceFeeMinKobo,
  });
  const personalShopperIncluded = Boolean(params.includePersonalShopper);
  const personalShopperFeeKobo = personalShopperIncluded
    ? rawPersonalShopperFee
    : 0;

  return {
    lines: params.items.map((item) => ({ ...item })),
    itemsSubtotalKobo,
    serviceFeeKobo,
    personalShopperFeeKobo,
    personalShopperIncluded,
    totalKobo: itemsSubtotalKobo + serviceFeeKobo + personalShopperFeeKobo,
  };
}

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
    throw new RangeError(
      "Item price must be a non-negative integer number of kobo.",
    );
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
    params.packagingCovered ?? params.packagingFeeKobo === undefined;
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
