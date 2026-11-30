import { ObjectId } from "mongodb";
import type { OrderDocument, OrderLineBreakdown } from "@/lib/db/collections";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";

/** A paid goods-only gift order for tests: store share = goods, Gumdrup = service charge. */
export function buildPaidOrder(
  overrides: Partial<OrderDocument> & { goodsKobo?: number; serviceChargeKobo?: number } = {},
): OrderDocument {
  const { goodsKobo = 1_000_000, serviceChargeKobo = 85_000, ...rest } = overrides;
  const breakdown: OrderLineBreakdown = {
    goodsKobo,
    conciergeFeeKobo: 0,
    conciergeStoreShareKobo: 0,
    deliveryCostKobo: 0,
    serviceChargeKobo,
    totalKobo: goodsKobo + serviceChargeKobo,
    storeShareKobo: goodsKobo,
    gumdrupShareKobo: serviceChargeKobo,
  };
  const now = new Date("2026-11-28T12:00:00Z");
  return {
    _id: new ObjectId(),
    reference: `ord_${new ObjectId().toHexString().slice(-6)}`,
    kind: "gift",
    packageId: "pkg",
    basketId: "basket1",
    basketName: "Period care",
    ownerUserId: "u1",
    storeId: "store1",
    storeName: "H-Medix",
    payerType: "giver",
    status: "paid",
    holdToken: "tok",
    giver: { displayName: "Tunde", anonymous: false, note: null, email: "tunde@example.com" },
    lines: [],
    itemSubtotalKobo: goodsKobo,
    serviceChargeKobo,
    storeShareKobo: goodsKobo,
    totalKobo: breakdown.totalKobo,
    deliveryIncluded: false,
    lineBreakdown: breakdown,
    splitSnapshot: { subaccountCode: "RS_TESTSTORE", storeShareKobo: goodsKobo, feeBearer: "gumdrup" },
    personalShopperOrderId: null,
    estimatedProviderFeesKobo: 0,
    gumdrupRevenueKobo: serviceChargeKobo,
    paidAmountKobo: breakdown.totalKobo,
    processorChargeKobo: 0,
    providerReference: "flw_1",
    snapshot: {
      serviceFeePercent: DEFAULT_SETTINGS.serviceFeePercent,
      serviceFeeMinKobo: DEFAULT_SETTINGS.serviceFeeMinKobo,
      conciergePercent: DEFAULT_SETTINGS.personalShopperConciergePercent,
      conciergeStoreSharePercent: DEFAULT_SETTINGS.personalShopperStoreSharePercent,
      conciergeMinKobo: DEFAULT_SETTINGS.personalShopperConciergeMinKobo,
      conciergeMaxKobo: DEFAULT_SETTINGS.personalShopperConciergeMaxKobo,
      deliveryBaseKobo: DEFAULT_SETTINGS.deliveryBaseKobo,
      deliveryPerStepKobo: DEFAULT_SETTINGS.deliveryPerStepKobo,
      deliveryStepKm: DEFAULT_SETTINGS.deliveryStepKm,
      providerFeePercent: DEFAULT_SETTINGS.providerFeePercent,
      providerFeeCapKobo: DEFAULT_SETTINGS.providerFeeCapKobo,
      providerFeeFlatKobo: DEFAULT_SETTINGS.providerFeeFlatKobo,
      stampDutyKobo: DEFAULT_SETTINGS.stampDutyKobo,
      stampDutyThresholdKobo: DEFAULT_SETTINGS.stampDutyThresholdKobo,
      feeSafetyMarginKobo: DEFAULT_SETTINGS.feeSafetyMarginKobo,
      itemsPerBasket: DEFAULT_SETTINGS.itemsPerBasket,
      holdMinutes: 10,
      paymentHoldMinutes: 15,
    },
    reminderConsent: null,
    provider: "fake",
    providerSessionId: null,
    createdAt: now,
    paidAt: now,
    ...rest,
  };
}
