import type { AppSettings } from "@/lib/settings/schema";
import type { OrderLineBreakdown } from "@/lib/db/collections";

/**
 * Every amount a giver pays is computed here, on the server, from settings and the
 * store's current prices. All maths is integer kobo; percentages become basis points.
 *
 * Money flow for one payment (one flat split to one store subaccount):
 * - store share   = goods + 75% of concierge fee + 100% of delivery cost
 * - Gumdrup share = service charge + 25% of concierge fee
 */

function assertNonNegativeKobo(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer number of kobo.`);
  }
}

function assertPercent(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`${label} must be between 0 and 100.`);
  }
}

function percentOfKobo(kobo: number, percent: number): number {
  const bps = Math.round(percent * 100);
  return Math.round((kobo * bps) / 10_000);
}

export interface ServiceChargeRule {
  serviceFeePercent: number;
  serviceFeeMinKobo: number;
}

/**
 * Service charge on one chargeable base (goods, plus concierge and delivery when included):
 * `max(round(base × percent), floor)`, and 0 when the base is 0.
 */
export function computeServiceChargeKobo(baseKobo: number, rule: ServiceChargeRule): number {
  assertNonNegativeKobo(baseKobo, "Service charge base");
  assertNonNegativeKobo(rule.serviceFeeMinKobo, "Minimum service charge");
  assertPercent(rule.serviceFeePercent, "Service charge percentage");
  if (baseKobo === 0) return 0;
  return Math.max(percentOfKobo(baseKobo, rule.serviceFeePercent), rule.serviceFeeMinKobo);
}

export interface ConciergeRule {
  conciergePercent: number;
  /** Store's slice of `conciergePercent` (7.5 of 10 = 75% of the fee to the store). */
  storeSharePercent: number;
  minKobo: number;
  /** 0 = uncapped. */
  maxKobo: number;
}

export interface ConciergeFee {
  conciergeFeeKobo: number;
  storeShareKobo: number;
  gumdrupShareKobo: number;
}

/**
 * Concierge fee: `conciergePercent` of her list total, clamped to [min, max], split
 * proportionally between the store and Gumdrup. Locked at payment, never recomputed.
 */
export function computeConciergeFee(listTotalKobo: number, rule: ConciergeRule): ConciergeFee {
  assertNonNegativeKobo(listTotalKobo, "List total");
  assertNonNegativeKobo(rule.minKobo, "Minimum concierge fee");
  assertNonNegativeKobo(rule.maxKobo, "Maximum concierge fee");
  assertPercent(rule.conciergePercent, "Concierge percentage");
  assertPercent(rule.storeSharePercent, "Store concierge share");

  const effectiveMin = rule.maxKobo > 0 ? Math.min(rule.minKobo, rule.maxKobo) : rule.minKobo;
  let conciergeFeeKobo = Math.max(percentOfKobo(listTotalKobo, rule.conciergePercent), effectiveMin);
  if (rule.maxKobo > 0) conciergeFeeKobo = Math.min(conciergeFeeKobo, rule.maxKobo);

  const storePct = Math.min(rule.storeSharePercent, rule.conciergePercent);
  const storeShareKobo =
    rule.conciergePercent > 0
      ? Math.round((conciergeFeeKobo * storePct) / rule.conciergePercent)
      : 0;

  return {
    conciergeFeeKobo,
    storeShareKobo,
    gumdrupShareKobo: conciergeFeeKobo - storeShareKobo,
  };
}

export function conciergeRuleFromSettings(settings: AppSettings): ConciergeRule {
  return {
    conciergePercent: settings.personalShopperConciergePercent,
    storeSharePercent: settings.personalShopperStoreSharePercent,
    minKobo: settings.personalShopperConciergeMinKobo,
    maxKobo: settings.personalShopperConciergeMaxKobo,
  };
}

export interface DeliveryCostRule {
  baseKobo: number;
  perStepKobo: number;
  stepKm: number;
}

export function deliveryRuleFromSettings(settings: AppSettings): DeliveryCostRule {
  return {
    baseKobo: settings.deliveryBaseKobo,
    perStepKobo: settings.deliveryPerStepKobo,
    stepKm: settings.deliveryStepKm,
  };
}

/**
 * Delivery cost for the trip: base plus one step charge for every started step
 * between the store and her address. 4 km at 1.5 km steps = 3 steps.
 * Paid 100% to the store.
 */
export function computeDeliveryCostKobo(distanceKm: number, rule: DeliveryCostRule): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError("Distance must be a non-negative finite number of km.");
  }
  assertNonNegativeKobo(rule.baseKobo, "Delivery base cost");
  assertNonNegativeKobo(rule.perStepKobo, "Delivery step cost");
  if (!Number.isFinite(rule.stepKm) || rule.stepKm <= 0) {
    throw new RangeError("Delivery step must be a positive number of km.");
  }
  // Work in metres so 3.0 km / 1.5 km is exactly 2 steps, not 2.0000000001.
  const metres = Math.round(distanceKm * 1000);
  const stepMetres = Math.round(rule.stepKm * 1000);
  const steps = Math.ceil(metres / stepMetres);
  return rule.baseKobo + steps * rule.perStepKobo;
}

export interface DeliveryLines {
  conciergeFeeKobo: number;
  conciergeStoreShareKobo: number;
  deliveryCostKobo: number;
}

/**
 * The full line breakdown for one payment. The provider only ever receives
 * `totalKobo` and `storeShareKobo`; the rest is snapshotted on the order.
 * The service charge applies to goods plus both delivery lines, as one line.
 */
export function computePaymentBreakdown(params: {
  goodsKobo: number;
  delivery?: DeliveryLines | null;
  rule: ServiceChargeRule;
}): OrderLineBreakdown {
  const goodsKobo = params.goodsKobo;
  assertNonNegativeKobo(goodsKobo, "Goods subtotal");
  const conciergeFeeKobo = params.delivery?.conciergeFeeKobo ?? 0;
  const conciergeStoreShareKobo = params.delivery?.conciergeStoreShareKobo ?? 0;
  const deliveryCostKobo = params.delivery?.deliveryCostKobo ?? 0;
  assertNonNegativeKobo(conciergeFeeKobo, "Concierge fee");
  assertNonNegativeKobo(conciergeStoreShareKobo, "Concierge store share");
  assertNonNegativeKobo(deliveryCostKobo, "Delivery cost");
  if (conciergeStoreShareKobo > conciergeFeeKobo) {
    throw new RangeError("Concierge store share cannot exceed the concierge fee.");
  }

  const serviceChargeKobo = computeServiceChargeKobo(
    goodsKobo + conciergeFeeKobo + deliveryCostKobo,
    params.rule,
  );
  const storeShareKobo = goodsKobo + conciergeStoreShareKobo + deliveryCostKobo;
  const totalKobo = goodsKobo + conciergeFeeKobo + deliveryCostKobo + serviceChargeKobo;

  return {
    goodsKobo,
    conciergeFeeKobo,
    conciergeStoreShareKobo,
    deliveryCostKobo,
    serviceChargeKobo,
    totalKobo,
    storeShareKobo,
    gumdrupShareKobo: totalKobo - storeShareKobo,
  };
}

export function serviceRuleFromSettings(settings: AppSettings): ServiceChargeRule {
  return {
    serviceFeePercent: settings.serviceFeePercent,
    serviceFeeMinKobo: settings.serviceFeeMinKobo,
  };
}
