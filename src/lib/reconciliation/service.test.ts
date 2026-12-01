import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { CarePassRedemptionDocument, StoreCreditEntryDocument } from "@/lib/db/collections";
import { buildPaidOrder } from "@/lib/gifting/test-fixtures";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import {
  createInMemoryReconciliationRepository,
  getPartnerStoreLedger,
  listStoreReconciliation,
  pageStorePayments,
  pageStoreRedemptions,
} from "./service";

function world(orderCount: number) {
  const store = buildActiveStore({ name: "Glow Beauty" });
  const other = buildActiveStore({ name: "Other" });
  const storeId = store._id!.toHexString();
  const orders = Array.from({ length: orderCount }, (_, i) =>
    buildPaidOrder({
      storeId,
      goodsKobo: 100_000,
      serviceChargeKobo: 10_000,
      paidAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000),
    }),
  );
  orders.push(buildPaidOrder({ storeId: other._id!.toHexString(), goodsKobo: 999_999 }));
  const entries = [
    { storeId, type: "credit", kind: "goods", amountKobo: 500_000 },
    { storeId, type: "debit", kind: "goods", amountKobo: -200_000 },
    { storeId, type: "credit", kind: "delivery", amountKobo: 75_000 },
  ].map((e) => ({ ...e, _id: new ObjectId() }) as unknown as StoreCreditEntryDocument);
  const redemptions = Array.from({ length: 30 }, (_, i) => ({
    _id: new ObjectId(),
    storeId,
    status: "completed",
    receiptCode: `R${i}`,
    recipientFirstName: "Ada",
    tillAmountKobo: 1000,
    requestedAmountKobo: 1000,
    counterShortfallKobo: 0,
    completedAt: new Date(Date.UTC(2026, 1, 1) + i * 60_000),
    updatedAt: new Date(),
  })) as unknown as CarePassRedemptionDocument[];
  const repo = createInMemoryReconciliationRepository({ stores: [store, other], orders, entries, redemptions });
  return { repo, storeId };
}

describe("store reconciliation", () => {
  it("totals every paid order, with no cap, and only that store's", async () => {
    const { repo, storeId } = world(6_000);
    const [row] = (await listStoreReconciliation(repo)).filter((s) => s.storeId === storeId);
    expect(row).toMatchObject({
      settledPaymentCount: 6_000,
      giftsSettledKobo: 6_000 * 100_000,
      gumdrupRevenueKobo: 6_000 * 10_000,
      goodsOwedKobo: 300_000,
      conciergeOwedKobo: 75_000,
      creditRedeemedKobo: 200_000,
    });
    expect(row!.recentPayments).toHaveLength(10);
    expect(row!.recentPaymentsNextCursor).not.toBeNull();
  });

  it("pages payments and redemptions newest first", async () => {
    const { repo, storeId } = world(30);
    const ledger = (await getPartnerStoreLedger(storeId, repo))!;
    expect(ledger.reconciliation.recentPayments).toHaveLength(25);
    expect(ledger.redemptions).toHaveLength(25);
    expect(ledger.redemptions[0]!.receiptCode).toBe("R29");

    const morePayments = await pageStorePayments(storeId, ledger.reconciliation.recentPaymentsNextCursor, 25, repo);
    expect(morePayments.items).toHaveLength(5);
    expect(morePayments.nextCursor).toBeNull();
    const moreRedemptions = await pageStoreRedemptions(storeId, ledger.redemptionsNextCursor, 25, repo);
    expect(moreRedemptions.items.map((r) => r.receiptCode)).toEqual(["R4", "R3", "R2", "R1", "R0"]);
  });
});
