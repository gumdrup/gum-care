import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  OrderDocument,
  PackageDocument,
  PersonalShopperOrderDocument,
} from "@/lib/db/collections";
import { computeFinancialOverviewSnapshot } from "./overview";

describe("admin financial overview snapshot", () => {
  it("computes user metrics, open basket sums, and per-order snapshotted profit independent of current settings", () => {
    const now = new Date("2026-11-28T18:00:00Z");
    const pkg1Id = new ObjectId();
    const pkg2Id = new ObjectId();

    const openPackages: PackageDocument[] = [
      {
        _id: pkg1Id,
        userId: "u1",
        cycleStartDate: "2026-12-01",
        shipDate: "2026-11-29",
        giftingCutoffDate: "2026-11-29",
        city: "Lagos",
        citySlug: "lagos",
        zone: "Lekki",
        status: "open",
        totalValueKobo: 1_500_000,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: pkg2Id,
        userId: "u2",
        cycleStartDate: "2026-12-02",
        shipDate: "2026-11-30",
        giftingCutoffDate: "2026-11-30",
        city: "Abuja",
        citySlug: "abuja",
        zone: "Maitama",
        status: "open",
        totalValueKobo: 2_000_000,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const baseSnapshot = {
      serviceFeeTiers: {
        firstTierLimitKobo: 2_000_000,
        firstTierRatePercent: 5,
        aboveTierRatePercent: 5,
        roundingStepKobo: 5000,
      },
      deliveryFeeKobo: 0,
      itemsPerBasket: 10,
      holdMinutes: 15,
      paymentHoldMinutes: 30,
    };

    // Order 1: charged under historical 5% fee, ₦10,000 product cost, ₦500 fee, ₦150 Bachs charge -> ₦350 net profit
    const order1: OrderDocument = {
      _id: new ObjectId(),
      reference: "ord_1",
      packageId: pkg1Id.toHexString(),
      ownerUserId: "u1",
      payerType: "giver",
      status: "paid",
      holdToken: "tok_1",
      giver: {
        displayName: "Tunde",
        anonymous: false,
        note: null,
        email: "tunde@example.com",
      },
      lines: [],
      itemsSubtotalKobo: 1_000_000,
      serviceFeeKobo: 50_000,
      deliveryFeeKobo: 0,
      deliveryIncluded: false,
      totalKobo: 1_050_000,
      actualProductCostKobo: 1_000_000,
      paidAmountKobo: 1_050_000,
      processorChargeKobo: 15_000,
      netSettledKobo: 1_035_000,
      snapshot: { ...baseSnapshot, serviceFeePercent: 5, serviceFeeMinKobo: 25_000 },
      provider: "bachs",
      providerSessionId: "chk_1",
      reminderConsent: null,
      createdAt: now,
      paidAt: now,
    };

    // Order 2: charged under a different 8% fee + ₦20,000 Personal Shopper (store concierge + delivery = ₦10,000),
    // ₦20,000 product cost, ₦1,600 service fee, ₦400 Bachs charge
    // Gross paid = 41,600 -> profit = 41,600 - 20,000 - 10,000 - 400 = 11,200 (1,120,000 kobo)
    const order2: OrderDocument = {
      _id: new ObjectId(),
      reference: "ord_2",
      packageId: pkg2Id.toHexString(),
      ownerUserId: "u2",
      payerType: "giver",
      status: "paid",
      holdToken: "tok_2",
      giver: {
        displayName: "Zainab",
        anonymous: false,
        note: null,
        email: "zainab@example.com",
      },
      lines: [],
      itemsSubtotalKobo: 2_000_000,
      serviceFeeKobo: 160_000,
      deliveryFeeKobo: 0,
      deliveryIncluded: false,
      personalShopperIncluded: true,
      personalShopperFeeKobo: 2_000_000,
      totalKobo: 4_160_000,
      actualProductCostKobo: 2_000_000,
      paidAmountKobo: 4_160_000,
      processorChargeKobo: 40_000,
      netSettledKobo: 4_120_000,
      snapshot: { ...baseSnapshot, serviceFeePercent: 8, serviceFeeMinKobo: 25_000 },
      provider: "bachs",
      providerSessionId: "chk_2",
      reminderConsent: null,
      createdAt: now,
      paidAt: now,
    };

    const psOrders: PersonalShopperOrderDocument[] = [
      {
        _id: new ObjectId(),
        packageId: pkg2Id.toHexString(),
        cycleStartDate: "2026-12-02",
        ownerUserId: "u2",
        recipientName: "Chidinma",
        recipientPhone: "+2348011112222",
        deliveryAddress: "10 Maitama St",
        deliveryArea: "Maitama",
        deliveryCity: "Abuja",
        storeId: "store_1",
        storeName: "H-Medix",
        distanceKm: 4.2,
        paidOrderReference: "ord_2",
        payerType: "giver",
        feePaidKobo: 2_000_000,
        conciergeFeeKobo: 500_000,
        deliveryAllowanceKobo: 500_000,
        status: "delivered",
        claimedByEmail: "staff@store.com",
        claimedAt: now,
        shoppingStartedAt: now,
        redemptionId: null,
        tillAmountKobo: null,
        tillReceiptPhotoUrl: null,
        outForDeliveryAt: now,
        deliveredAt: now,
        payoutId: null,
        alertSentAt: now,
        alertChannels: ["whatsapp"],
        escalatedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const summary = computeFinancialOverviewSnapshot({
      totalUsers: 42,
      activeUsers24h: 11,
      openPackages,
      paidOrders: [order1, order2],
      personalShopperOrders: psOrders,
      recipientNamesByUserId: new Map([
        ["u1", "Ada"],
        ["u2", "Chidinma"],
      ]),
    });

    expect(summary.totalUsers).toBe(42);
    expect(summary.activeUsers24h).toBe(11);
    expect(summary.openBasketsCount).toBe(2);
    expect(summary.fundedBasketsCount).toBe(2);
    expect(summary.openBasketsFundedSumKobo).toBe(3_000_000);
    expect(summary.openBasketsTargetSumKobo).toBe(3_500_000);
    expect(summary.grossPaidKobo).toBe(5_210_000);
    expect(summary.actualProductCostKobo).toBe(3_000_000);
    expect(summary.serviceFeeCapturedKobo).toBe(210_000);
    expect(summary.personalShopperStoreCostKobo).toBe(1_000_000);
    expect(summary.processorChargeKobo).toBe(55_000);
    // 5,210,000 - 3,000,000 - 1,000,000 - 55,000 = 1,155,000
    expect(summary.netProfitKobo).toBe(1_155_000);
    expect(summary.avgProfitPerBasketKobo).toBe(577_500);
    expect(summary.recentLedgerRows).toHaveLength(2);
    expect(summary.recentLedgerRows[0]?.serviceFeePercentSnapshot).toBe(5);
    expect(summary.recentLedgerRows[1]?.serviceFeePercentSnapshot).toBe(8);
  });
});
