import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { CarePassRepository } from "@/lib/care-pass/service";
import { createInMemoryStoreCreditStore, getBalanceKobo, recordPaymentCredit } from "@/lib/credits/ledger";
import type {
  CarePassRedemptionDocument,
  PersonalShopperOrderDocument,
  RecipientProfileDocument,
  TillSpendRecord,
} from "@/lib/db/collections";
import type { RootAlert } from "@/lib/notifications/root-alerts";
import type { WhatsAppAlertPayload } from "@/lib/notifications/whatsapp";
import {
  decideTillSpend,
  escalateStaleTillSpends,
  submitTillSpend,
  type TillSpendDeps,
  type TillSpendRepository,
} from "./till-spend";

const STORE = "store-glow";
const OWNER = "user-1";

function makeOrder(overrides: Partial<PersonalShopperOrderDocument> = {}): PersonalShopperOrderDocument {
  const now = new Date("2026-11-30T10:00:00.000Z");
  return {
    _id: new ObjectId(),
    packageId: "pkg-1",
    basketId: "basket-1",
    basketName: "Glow",
    cycleStartDate: "2026-12-01",
    ownerUserId: OWNER,
    recipientName: "Jay Doe",
    recipientPhone: "+2348000000000",
    deliveryAddress: "1 Test Street",
    deliveryArea: "Gwarinpa",
    deliveryCity: "Abuja",
    storeId: STORE,
    storeName: "Glow Beauty",
    distanceKm: 2,
    paidOrderReference: "ref",
    payerType: "giver",
    feePaidKobo: 0,
    conciergeFeeKobo: 0,
    storeConciergeShareKobo: 0,
    quotedDeliveryCostKobo: 0,
    dispatchDeliveryCostKobo: null,
    deliveryCreditSpentKobo: 0,
    status: "shopping",
    claimedByEmail: "staff@glow.test",
    claimedAt: now,
    shoppingStartedAt: now,
    redemptionId: null,
    tillAmountKobo: null,
    tillReceiptPhotoUrl: null,
    tillSpend: null,
    outForDeliveryAt: null,
    deliveredAt: null,
    alertSentAt: null,
    alertChannels: [],
    escalatedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** In-memory TillSpendRepository mirroring the Mongo filters. */
function memoryRepo(orders: PersonalShopperOrderDocument[]): TillSpendRepository {
  const find = (id: string) => orders.find((o) => o._id?.toHexString() === id) ?? null;
  const sameSubmission = (o: PersonalShopperOrderDocument, at: Date) =>
    o.tillSpend?.submittedAt.getTime() === at.getTime();
  return {
    async findOrder(id) {
      const o = find(id);
      return o ? { ...o, tillSpend: o.tillSpend ? { ...o.tillSpend } : o.tillSpend } : null;
    },
    async saveTillSpend({ id, storeId, record }) {
      const o = find(id);
      if (!o || o.storeId !== storeId || o.tillSpend?.status === "approved") return null;
      o.tillSpend = { ...record };
      return { ...o };
    },
    async setNotified(id, at, channels) {
      const o = find(id);
      if (o?.tillSpend && sameSubmission(o, at)) o.tillSpend.notifiedChannels = channels;
    },
    async decide({ id, ownerUserId, submittedAt, status, declineReason, now }) {
      const o = find(id);
      if (!o || o.ownerUserId !== ownerUserId || o.tillSpend?.status !== "pending" || !sameSubmission(o, submittedAt)) {
        return null;
      }
      o.tillSpend = { ...o.tillSpend, status, declineReason, decidedAt: now };
      return { ...o };
    },
    async revertToPending(id, at) {
      const o = find(id);
      if (o?.tillSpend?.status === "approved" && sameSubmission(o, at)) {
        o.tillSpend = { ...o.tillSpend, status: "pending", decidedAt: null };
      }
    },
    async linkRedemption({ id, redemptionId, receiptCode, amountKobo, receiptPhotoUrl }) {
      const o = find(id)!;
      o.redemptionId = redemptionId;
      o.tillAmountKobo = amountKobo;
      o.tillReceiptPhotoUrl = receiptPhotoUrl;
      o.tillSpend = { ...(o.tillSpend as TillSpendRecord), redemptionId, receiptCode };
    },
    async listStalePending(before) {
      return orders.filter(
        (o) =>
          o.status === "delivered" &&
          o.deliveredAt !== null &&
          o.deliveredAt <= before &&
          o.tillSpend?.status === "pending" &&
          o.tillSpend.escalatedAt === null,
      );
    },
    async markEscalated(id, at, now) {
      const o = find(id);
      if (!o?.tillSpend || !sameSubmission(o, at) || o.tillSpend.escalatedAt) return false;
      o.tillSpend.escalatedAt = now;
      return true;
    },
    async listNeedingSupport() {
      return orders.filter((o) => o.tillSpend?.status === "declined" || o.tillSpend?.escalatedAt);
    },
    async findProfile() {
      return { name: "Jay Doe", phone: "+2348000000000", whatsappPhone: "+2348000000000", whatsappVerified: true } as RecipientProfileDocument;
    },
    async findUserEmail() {
      return "jay@example.com";
    },
  };
}

async function setup(creditKobo = 1_000_000) {
  const order = makeOrder();
  const orders = [order];
  const ledger = createInMemoryStoreCreditStore();
  const creditsDeps = { store: ledger };
  await recordPaymentCredit(
    { recipientId: OWNER, storeId: STORE, cycleId: "pkg-1", kind: "goods", amountKobo: creditKobo, orderId: "gift-1" },
    creditsDeps,
  );
  const redemptions: CarePassRedemptionDocument[] = [];
  const carePassRepo = {
    async findProfileByUserId() {
      return { name: "Jay Doe" } as RecipientProfileDocument;
    },
    async insertRedemption(doc: CarePassRedemptionDocument) {
      const saved = { ...doc, _id: new ObjectId() };
      redemptions.push(saved);
      return saved;
    },
    async markExpired(id: string) {
      const r = redemptions.find((x) => x._id?.toHexString() === id);
      if (r) r.status = "expired";
    },
  } as unknown as CarePassRepository;
  const whatsapps: WhatsAppAlertPayload[] = [];
  const emails: string[] = [];
  const alerts: RootAlert[] = [];
  let clock = new Date("2026-11-30T12:00:00.000Z");
  const deps: TillSpendDeps = {
    repo: memoryRepo(orders),
    creditsDeps,
    carePassDeps: { repo: carePassRepo, creditsDeps },
    whatsapp: { send: async (p) => (whatsapps.push(p), { sent: true, provider: "meta_cloud_api" }) },
    emailSender: { sendEmail: async (p) => (emails.push(p.subject), true) },
    rootAlert: async (a) => void alerts.push(a),
    appOrigin: "https://gumdrup.test",
    now: () => clock,
  };
  const orderId = order._id!.toHexString();
  const balance = () => getBalanceKobo({ recipientId: OWNER, storeId: STORE, kind: "goods" }, creditsDeps);
  return {
    order,
    orderId,
    deps,
    whatsapps,
    emails,
    alerts,
    redemptions,
    balance,
    tick: (ms: number) => (clock = new Date(clock.getTime() + ms)),
  };
}

const receipt = "https://cdn.gumdrup.test/receipts/r1.jpg";

describe("delivery till spend approval", () => {
  it("refuses a till total above her credit at the store", async () => {
    const t = await setup(500_000);
    await expect(
      submitTillSpend({ orderId: t.orderId, amountKobo: 600_000, receiptPhotoUrl: receipt }, STORE, "staff@glow.test", t.deps),
    ).rejects.toMatchObject({ code: "OVER_CREDIT" });
  });

  it("asks her on WhatsApp and email, then debits her credit when she approves", async () => {
    const t = await setup();
    const spend = await submitTillSpend(
      { orderId: t.orderId, amountKobo: 840_000, receiptPhotoUrl: receipt },
      STORE,
      "staff@glow.test",
      t.deps,
    );
    expect(spend.status).toBe("pending");
    expect(spend.notifiedChannels).toEqual(["whatsapp", "email"]);
    expect(t.whatsapps[0]!.templateButtons?.[0]?.text).toBe(t.orderId);
    expect(await t.balance()).toBe(1_000_000);

    const message = await decideTillSpend(
      { decision: "approve", orderId: t.orderId, submittedAt: spend.submittedAt.toISOString() },
      OWNER,
      t.deps,
    );
    expect(message).toMatch(/Approved/);
    expect(await t.balance()).toBe(160_000);
    expect(t.order.tillSpend?.status).toBe("approved");
    expect(t.order.redemptionId).toBe(t.redemptions[0]!._id!.toHexString());
    expect(t.redemptions[0]!.status).toBe("completed");

    // A second tap can't debit again.
    await expect(
      decideTillSpend({ decision: "approve", orderId: t.orderId, submittedAt: spend.submittedAt.toISOString() }, OWNER, t.deps),
    ).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    expect(await t.balance()).toBe(160_000);
  });

  it("makes her re-check when the store resubmits, and only she can decide", async () => {
    const t = await setup();
    const first = await submitTillSpend({ orderId: t.orderId, amountKobo: 300_000, receiptPhotoUrl: receipt }, STORE, "s@glow.test", t.deps);
    t.tick(60_000);
    await submitTillSpend({ orderId: t.orderId, amountKobo: 900_000, receiptPhotoUrl: receipt }, STORE, "s@glow.test", t.deps);
    await expect(
      decideTillSpend({ decision: "approve", orderId: t.orderId, submittedAt: first.submittedAt.toISOString() }, OWNER, t.deps),
    ).rejects.toMatchObject({ code: "RESUBMITTED" });
    await expect(
      decideTillSpend({ decision: "approve", orderId: t.orderId, submittedAt: first.submittedAt.toISOString() }, "someone-else", t.deps),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await t.balance()).toBe(1_000_000);
  });

  it("declining takes nothing and alerts Gumdrup", async () => {
    const t = await setup();
    const spend = await submitTillSpend({ orderId: t.orderId, amountKobo: 300_000, receiptPhotoUrl: receipt }, STORE, "s@glow.test", t.deps);
    await decideTillSpend(
      { decision: "decline", orderId: t.orderId, submittedAt: spend.submittedAt.toISOString(), reason: "Got 2 items, not 3" },
      OWNER,
      t.deps,
    );
    expect(t.order.tillSpend?.status).toBe("declined");
    expect(t.order.tillSpend?.declineReason).toBe("Got 2 items, not 3");
    expect(await t.balance()).toBe(1_000_000);
    expect(t.alerts[0]!.subject).toMatch(/declined/);
  });

  it("escalates a spend still pending 48h after delivery, once", async () => {
    const t = await setup();
    await submitTillSpend({ orderId: t.orderId, amountKobo: 300_000, receiptPhotoUrl: receipt }, STORE, "s@glow.test", t.deps);
    t.order.status = "delivered";
    t.order.deliveredAt = new Date("2026-11-30T12:00:00.000Z");

    t.tick(47 * 60 * 60 * 1000);
    expect((await escalateStaleTillSpends(t.deps)).escalated).toBe(0);
    t.tick(2 * 60 * 60 * 1000);
    expect((await escalateStaleTillSpends(t.deps)).escalated).toBe(1);
    expect((await escalateStaleTillSpends(t.deps)).escalated).toBe(0);
    expect(t.alerts).toHaveLength(1);
    expect(t.order.tillSpend?.escalatedAt).not.toBeNull();
  });
});
