import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { PackageDocument, StoreCreditEntryDocument } from "@/lib/db/collections";
import { buildPaidOrder } from "@/lib/gifting/test-fixtures";
import { computeFinancialOverviewSnapshot } from "./overview";

describe("admin financial overview snapshot (store-bound model)", () => {
  it("counts only Gumdrup's side of each split as revenue and tracks outstanding store credit", () => {
    const now = new Date("2026-11-28T18:00:00Z");
    const pkgId = new ObjectId();
    const openPackages: PackageDocument[] = [
      {
        _id: pkgId,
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
    ];

    const goodsOnly = buildPaidOrder({ packageId: pkgId.toHexString(), processorChargeKobo: 15_000 });
    const withDelivery = buildPaidOrder({
      packageId: pkgId.toHexString(),
      goodsKobo: 2_000_000,
      serviceChargeKobo: 212_500,
      processorChargeKobo: 20_000,
    });
    // Goods + ₦2,000 concierge (₦1,500 store) + ₦3,000 delivery.
    withDelivery.lineBreakdown = {
      ...withDelivery.lineBreakdown,
      conciergeFeeKobo: 200_000,
      conciergeStoreShareKobo: 150_000,
      deliveryCostKobo: 300_000,
      storeShareKobo: 2_450_000,
      totalKobo: 2_712_500,
      gumdrupShareKobo: 262_500,
    };
    withDelivery.storeShareKobo = 2_450_000;
    withDelivery.totalKobo = 2_712_500;
    withDelivery.paidAmountKobo = 2_712_500;

    const entries: StoreCreditEntryDocument[] = [
      { idempotencyKey: "a", recipientId: "u1", storeId: "store1", cycleId: pkgId.toHexString(), kind: "goods", type: "credit", amountKobo: 3_000_000, createdAt: now },
      { idempotencyKey: "b", recipientId: "u1", storeId: "store1", cycleId: pkgId.toHexString(), kind: "goods", type: "debit", amountKobo: -1_200_000, createdAt: now },
    ];

    const snap = computeFinancialOverviewSnapshot({
      totalUsers: 3,
      activeUsers24h: 1,
      openPackages,
      paidOrders: [goodsOnly, withDelivery],
      creditEntries: entries,
    });

    expect(snap.paidOrdersCount).toBe(2);
    expect(snap.grossPaidKobo).toBe(1_085_000 + 2_712_500);
    expect(snap.storeShareSettledKobo).toBe(1_000_000 + 2_450_000);
    expect(snap.serviceChargeKobo).toBe(85_000 + 212_500);
    expect(snap.conciergeRevenueKobo).toBe(50_000);
    expect(snap.gumdrupRevenueKobo).toBe(85_000 + 212_500 + 50_000);
    expect(snap.netRevenueKobo).toBe(85_000 + 212_500 + 50_000 - 35_000);
    expect(snap.gumdrupRevenueKobo + snap.storeShareSettledKobo).toBe(snap.grossPaidKobo);
    expect(snap.openBasketsFundedSumKobo).toBe(3_000_000);
    expect(snap.outstandingCreditKobo).toBe(1_800_000);
    expect(snap.fundedBasketsCount).toBe(1);
  });
});
