import { describe, expect, it } from "vitest";
import {
  InsufficientCreditError,
  computeStoreLedgerTotals,
  createInMemoryStoreCreditStore,
  getBalanceKobo,
  listBalancesForRecipient,
  recordAdjustment,
  recordDebit,
  recordPaymentCredit,
  rollOverToCycle,
} from "./ledger";

const now = () => new Date("2026-12-01T10:00:00Z");

function setup() {
  const store = createInMemoryStoreCreditStore();
  return { store, deps: { store, now } };
}

describe("store-bound credit ledger", () => {
  it("credits once per order and kind, even when the webhook is replayed", async () => {
    const { store, deps } = setup();
    const params = {
      recipientId: "her",
      storeId: "s1",
      cycleId: "c1",
      kind: "goods" as const,
      amountKobo: 500_000,
      orderId: "o1",
    };
    expect(await recordPaymentCredit(params, deps)).toBe(true);
    expect(await recordPaymentCredit(params, deps)).toBe(false);
    expect(store.entries).toHaveLength(1);
    expect(await getBalanceKobo({ recipientId: "her", storeId: "s1", kind: "goods" }, deps)).toBe(
      500_000,
    );
  });

  it("keeps goods and delivery balances separate", async () => {
    const { deps } = setup();
    const base = { recipientId: "her", storeId: "s1", cycleId: "c1", orderId: "o1" };
    await recordPaymentCredit({ ...base, kind: "goods", amountKobo: 1_000_000 }, deps);
    await recordPaymentCredit({ ...base, kind: "delivery", amountKobo: 500_000 }, deps);

    // Delivery credit can never pay for goods.
    await expect(
      recordDebit(
        {
          idempotencyKey: "r1",
          recipientId: "her",
          storeId: "s1",
          cycleId: "c1",
          kind: "delivery",
          amountKobo: 600_000,
        },
        deps,
      ),
    ).rejects.toBeInstanceOf(InsufficientCreditError);

    const balances = await listBalancesForRecipient("her", deps);
    expect(balances).toEqual(
      expect.arrayContaining([
        { storeId: "s1", kind: "goods", balanceKobo: 1_000_000 },
        { storeId: "s1", kind: "delivery", balanceKobo: 500_000 },
      ]),
    );
  });

  it("never spends credit at a different store", async () => {
    const { deps } = setup();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 100_000, orderId: "o1" },
      deps,
    );
    await expect(
      recordDebit(
        { idempotencyKey: "r1", recipientId: "her", storeId: "s2", cycleId: "c1", kind: "goods", amountKobo: 100 },
        deps,
      ),
    ).rejects.toBeInstanceOf(InsufficientCreditError);
  });

  it("debits idempotently", async () => {
    const { store, deps } = setup();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 100_000, orderId: "o1" },
      deps,
    );
    const debit = { idempotencyKey: "redemption:r1", recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods" as const, amountKobo: 40_000 };
    expect(await recordDebit(debit, deps)).toBe(true);
    expect(await recordDebit(debit, deps)).toBe(false);
    expect(store.entries.filter((e) => e.type === "debit")).toHaveLength(1);
  });

  it("rolls unspent credit into the new cycle at the same store, exactly once", async () => {
    const { store, deps } = setup();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 300_000, orderId: "o1" },
      deps,
    );
    await recordDebit(
      { idempotencyKey: "r1", recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 100_000 },
      deps,
    );

    expect(await rollOverToCycle({ recipientId: "her", activeCycleId: "c2" }, deps)).toBe(200_000);
    expect(await rollOverToCycle({ recipientId: "her", activeCycleId: "c2" }, deps)).toBe(0);

    const rolls = store.entries.filter((e) => e.type === "rollover");
    expect(rolls).toHaveLength(2);
    expect(rolls.every((e) => e.storeId === "s1")).toBe(true);
    expect(store.entries.filter((e) => e.cycleId === "c2")[0]!.amountKobo).toBe(200_000);
    expect(await getBalanceKobo({ recipientId: "her", storeId: "s1", kind: "goods" }, deps)).toBe(
      200_000,
    );
  });

  it("adjustments need a note and cannot drive a balance negative", async () => {
    const { deps } = setup();
    const base = { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods" as const, actorEmail: "root@gumdrup.com" };
    await expect(recordAdjustment({ ...base, idempotencyKey: "a1", amountKobo: 1_000, note: " " }, deps)).rejects.toThrow();
    await expect(
      recordAdjustment({ ...base, idempotencyKey: "a2", amountKobo: -1_000, note: "Refund" }, deps),
    ).rejects.toBeInstanceOf(InsufficientCreditError);
    expect(await recordAdjustment({ ...base, idempotencyKey: "a3", amountKobo: 5_000, note: "Goodwill" }, deps)).toBe(true);
  });

  it("reconciles a store: credited, redeemed and outstanding", async () => {
    const { store, deps } = setup();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 300_000, orderId: "o1" },
      deps,
    );
    await recordDebit(
      { idempotencyKey: "r1", recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 120_000 },
      deps,
    );
    await rollOverToCycle({ recipientId: "her", activeCycleId: "c2" }, deps);
    expect(computeStoreLedgerTotals("s1", store.entries)).toEqual({
      storeId: "s1",
      creditedKobo: 300_000,
      redeemedKobo: 120_000,
      adjustedKobo: 0,
      outstandingKobo: 180_000,
      outstandingByKind: { goods: 180_000, delivery: 0 },
    });
  });

  it("splits what a store owes into goods credit and concierge (delivery) credit", async () => {
    const { store, deps } = setup();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "goods", amountKobo: 160_000, orderId: "o1" },
      deps,
    );
    await recordPaymentCredit(
      { recipientId: "her", storeId: "s1", cycleId: "c1", kind: "delivery", amountKobo: 325_000, orderId: "o1" },
      deps,
    );
    await recordDebit(
      { idempotencyKey: "d1", recipientId: "her", storeId: "s1", cycleId: "c1", kind: "delivery", amountKobo: 325_000 },
      deps,
    );
    const totals = computeStoreLedgerTotals("s1", store.entries);
    expect(totals.outstandingKobo).toBe(160_000);
    expect(totals.outstandingByKind).toEqual({ goods: 160_000, delivery: 0 });
  });
});
