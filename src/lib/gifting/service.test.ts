import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { createInMemoryStoreCreditStore, getBalanceKobo } from "@/lib/credits/ledger";
import type { RecipientProfileDocument, StoreProductDocument } from "@/lib/db/collections";
import { haversineDistanceKm } from "@/lib/location/places";
import { createFakePaymentProvider, signFakeEvent, FAKE_SIGNATURE_HEADER } from "@/lib/payments/fake";
import { createMemoryPersonalShopperRepository } from "@/lib/personal-shopper/in-memory";
import { initiatePersonalShopperDispatch } from "@/lib/personal-shopper/service";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { createMemoryGiftStore } from "./in-memory";
import {
  createCheckoutForItems,
  createDeliveryShortfallCheckout,
  getGiftPage,
  GiftingError,
  handlePaymentWebhook,
  holdItem,
  type GiftingDeps,
} from "./service";

const silentAlerts = {
  repo: {
    markAlertSent: async () => true,
    listUnclaimedForEscalation: async () => [],
    markEscalatedAtomically: async () => true,
    findPartnerStoreById: async () => null,
  },
  whatsapp: { send: async () => ({ sent: false, provider: "meta_cloud_api" as const, reason: "not_configured" }) },
  emailSender: { sendEmail: async () => false },
  rootAdminEmails: new Set<string>(),
};

const STORE_LAT = 9.0765;
const STORE_LNG = 7.4828;
// ~4.0 km north of the store.
const HOME = { lat: 9.1125, lng: STORE_LNG };

function makeFixture(opts: { settings?: Partial<AppSettings>; home?: { lat: number; lng: number } } = {}) {
  const settings: AppSettings = { ...DEFAULT_SETTINGS, ...opts.settings };
  let now = new Date("2026-11-10T10:00:00.000Z");
  const store = buildActiveStore({ name: "H-Medix", lat: STORE_LAT, lng: STORE_LNG, subaccountCode: "RS_HMEDIX" });
  const storeId = store._id!.toHexString();
  const home = opts.home ?? HOME;

  const mkProduct = (name: string, priceKobo: number): StoreProductDocument => ({
    _id: new ObjectId(),
    storeId,
    categoryId: "cat",
    name,
    description: name,
    brandName: null,
    photoUrl: "https://media.gumdrup.com/p.webp",
    priceKobo,
    approvalStatus: "approved",
    active: true,
    createdAt: now,
    updatedAt: now,
  });
  const pads = mkProduct("Organic Cotton Pads", 1_200_000);
  const patch = mkProduct("Warming Patch", 800_000);
  const products = [pads, patch];

  const profile: RecipientProfileDocument = {
    _id: new ObjectId(),
    userId: "user-ada",
    name: "Adaeze",
    phone: "+2348031234567",
    whatsappPhone: "+2348031234567",
    whatsappVerified: true,
    username: "adaeze",
    usernameNormalized: "adaeze",
    usernameChangedAt: null,
    lastPeriodStartDate: "2026-11-01",
    cycleLengthDays: 28,
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse II",
    address: { street: "14 Secret Close", area: "Wuse II" },
    location: {
      formattedAddress: "14 Secret Close, Abuja",
      area: "Wuse II",
      city: "Abuja",
      citySlug: "abuja",
      countryCode: "NG",
      ...home,
    },
    waitlistedCity: null,
    headerImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const { store: giftStore, db } = createMemoryGiftStore({
    profiles: [profile],
    stores: [store],
    wishlists: new Map([
      [
        "user-ada",
        {
          userId: "user-ada",
          storeId,
          storeName: "H-Medix",
          items: products.map((p) => ({ productId: p._id!.toHexString(), storeId, addedAt: now })),
          updatedAt: now,
        },
      ],
    ]),
  });

  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () => Object.entries(settings).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };
  const ledger = createInMemoryStoreCreditStore();
  const provider = createFakePaymentProvider({ secret: "test-secret", baseUrl: "http://localhost:3000" });
  const psRepo = createMemoryPersonalShopperRepository(db, products);
  let seq = 0;

  const toDto = (p: StoreProductDocument): StoreProductDto => ({
    id: p._id!.toHexString(),
    storeId: p.storeId,
    storeName: "H-Medix",
    categoryId: p.categoryId,
    categoryName: "Care",
    name: p.name,
    description: p.description,
    brandName: p.brandName ?? null,
    photoUrl: p.photoUrl,
    priceKobo: p.priceKobo,
    approvalStatus: p.approvalStatus,
    rejectionReason: null,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  });

  const clock = () => now;
  const creditsDeps = { store: ledger, now: clock };
  const deps: GiftingDeps = {
    store: giftStore,
    settingsDeps,
    creditsDeps,
    personalShopperDeps: { repo: psRepo, settingsDeps, creditsDeps, now: clock, alertDeps: silentAlerts },
    findApprovedStoreProductsByIds: async (ids) => products.filter((p) => ids.includes(p._id!.toHexString())).map(toDto),
    provider,
    now: clock,
    randomId: () => `ord_ref_${++seq}`,
  };

  async function pay(reference: string, opts: { amountKobo?: number; eventId?: string } = {}) {
    const order = db.orders.find((o) => o.reference === reference)!;
    const signed = signFakeEvent(
      {
        eventId: opts.eventId ?? `evt_${reference}`,
        type: "payment.succeeded",
        reference,
        amountKobo: opts.amountKobo ?? order.totalKobo,
        providerPaymentId: `flw_${reference}`,
      },
      "test-secret",
    );
    return handlePaymentWebhook(signed.body, new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature }), deps);
  }

  async function giftItems(productIds: string[], extra: { includePersonalShopper?: boolean } = {}) {
    return createCheckoutForItems(
      {
        username: "adaeze",
        productIds,
        payerType: "giver",
        email: "giver@example.com",
        anonymous: false,
        giverName: "Tunde",
        returnOrigin: "http://localhost:3000",
        ...extra,
      },
      deps,
    );
  }

  return {
    deps,
    db,
    ledger,
    provider,
    psRepo,
    store,
    storeId,
    pads,
    patch,
    padsId: pads._id!.toHexString(),
    patchId: patch._id!.toHexString(),
    pay,
    giftItems,
    setNow: (d: Date) => {
      now = d;
    },
    goods: () => getBalanceKobo({ recipientId: "user-ada", storeId, kind: "goods" }, creditsDeps),
    delivery: () => getBalanceKobo({ recipientId: "user-ada", storeId, kind: "delivery" }, creditsDeps),
  };
}

describe("store-bound gift checkout", () => {
  it("sends the item subtotal to the store subaccount and the service charge to Gumdrup, snapshotted on the order", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);

    expect(f.provider.payments).toHaveLength(1);
    const sent = f.provider.payments[0]!;
    expect(sent.split).toEqual({ subaccountCode: "RS_HMEDIX", storeShareKobo: 1_200_000 });
    expect(sent.amountKobo).toBe(1_200_000 + 102_000); // 8.5% of ₦12,000 = ₦1,020

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.itemSubtotalKobo).toBe(1_200_000);
    expect(order.serviceChargeKobo).toBe(102_000);
    expect(order.storeShareKobo).toBe(1_200_000);
    expect(order.splitSnapshot).toEqual({ subaccountCode: "RS_HMEDIX", storeShareKobo: 1_200_000, feeBearer: "gumdrup" });
    expect(order.totalKobo - order.storeShareKobo).toBe(order.serviceChargeKobo);

    await f.pay(reference);
    expect(await f.goods()).toBe(1_200_000);
    const paid = f.db.orders.find((o) => o.reference === reference)!;
    expect(paid.gumdrupRevenueKobo).toBe(102_000);
    expect(paid.providerReference).toBe(`flw_${reference}`);
  });

  it("recomputes totals from the store's current prices, ignoring anything the client could send", async () => {
    const f = makeFixture();
    f.pads.priceKobo = 1_500_000;
    const { reference } = await f.giftItems([f.padsId]);
    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.itemSubtotalKobo).toBe(1_500_000);
  });

  it("replaying a webhook does not create a second credit entry", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    await f.pay(reference);
    await f.pay(reference);
    await f.pay(reference, { eventId: "another_delivery_of_same_payment" });
    expect(f.ledger.entries.filter((e) => e.type === "credit")).toHaveLength(1);
    expect(await f.goods()).toBe(1_200_000);
  });

  it("rejects unsigned webhooks and never credits on them", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    const body = JSON.stringify({ eventId: "x", type: "payment.succeeded", reference, amountKobo: 1, providerPaymentId: null });
    const res = await handlePaymentWebhook(body, new Headers({ [FAKE_SIGNATURE_HEADER]: "forged" }), f.deps);
    expect(res.status).toBe(401);
    expect(f.ledger.entries).toHaveLength(0);
  });

  it("flags an amount mismatch for review and writes no credit", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    const res = await f.pay(reference, { amountKobo: 100 });
    expect(res.body).toMatchObject({ flagged: "amount_mismatch" });
    expect(f.db.orders.find((o) => o.reference === reference)!.status).toBe("needs_review");
    expect(f.ledger.entries).toHaveLength(0);
  });

  it("a store whose subaccount is pending or failed cannot take payment", async () => {
    for (const subaccountStatus of ["pending", "failed"] as const) {
      const f = makeFixture();
      f.store.subaccountStatus = subaccountStatus;
      await expect(f.giftItems([f.padsId])).rejects.toMatchObject({ code: "STORE_UNAVAILABLE" });
      expect(f.provider.payments).toHaveLength(0);
    }
  });

  it("locks the cycle's store on the first paid gift", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    expect(f.db.packages[0]!.storeLockedAt ?? null).toBeNull();
    await f.pay(reference);
    expect(f.db.packages[0]!.storeLockedAt).toBeInstanceOf(Date);
    expect(f.db.packages[0]!.storeId).toBe(f.storeId);
  });

  it("credit is naira: a later price change never changes it, and a lost item slot still becomes credit", async () => {
    const f = makeFixture();
    // Two givers pay for the same item; the second loses the slot but keeps the credit.
    const first = await f.giftItems([f.padsId]);
    f.db.giftItems.find((g) => g.productId === f.padsId)!.status = "free";
    const second = await createCheckoutForItems(
      { username: "adaeze", productIds: [f.padsId], payerType: "giver", email: "b@example.com", anonymous: true, returnOrigin: "http://x" },
      f.deps,
    );
    await f.pay(first.reference);
    await f.pay(second.reference);
    const statuses = f.db.orders.map((o) => o.lines[0]!.status).sort();
    expect(statuses).toEqual(["credited", "gifted"]);

    f.pads.priceKobo = 9_999_900;
    expect(await f.goods()).toBe(2_400_000);
  });

  it("holds have exactly one winner", async () => {
    const f = makeFixture();
    await holdItem("adaeze", "tokA", f.padsId, f.deps);
    await expect(holdItem("adaeze", "tokB", f.padsId, f.deps)).rejects.toBeInstanceOf(GiftingError);
  });

  it("only offers items stocked by her pinned store", async () => {
    const f = makeFixture();
    const otherStore = new ObjectId().toHexString();
    f.pads.storeId = otherStore;
    const page = await getGiftPage("adaeze", null, f.deps);
    expect(page.kind).toBe("found");
    if (page.kind === "found") {
      expect(page.data.items.map((i) => i.id)).toEqual([f.patchId]);
      expect(page.data.store).toEqual({ name: "H-Medix", acceptingGifts: true });
    }
  });
});

describe("delivery in the same checkout", () => {
  it("sanity: the fixture address is 4 km from the store", () => {
    expect(haversineDistanceKm(HOME.lat, HOME.lng, STORE_LAT, STORE_LNG)).toBe(4);
  });

  it("goods + delivery is one transaction with store share = goods + 75% concierge + 100% delivery", async () => {
    const f = makeFixture();
    // ₦20,000 list → ₦2,000 concierge (₦1,500 store); 4 km → ₦3,000 delivery.
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    expect(f.provider.payments).toHaveLength(1);

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.lineBreakdown).toMatchObject({
      goodsKobo: 1_200_000,
      conciergeFeeKobo: 200_000,
      conciergeStoreShareKobo: 150_000,
      deliveryCostKobo: 300_000,
      // 8.5% of ₦12,000 + ₦2,000 + ₦3,000 = ₦1,445
      serviceChargeKobo: 144_500,
    });
    expect(order.storeShareKobo).toBe(1_200_000 + 150_000 + 300_000);
    expect(f.provider.payments[0]!.split.storeShareKobo).toBe(order.storeShareKobo);
    expect(f.provider.payments[0]!.amountKobo).toBe(1_200_000 + 200_000 + 300_000 + 144_500);
  });

  it("the success webhook writes one goods entry and one delivery entry", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(reference);
    await f.pay(reference);
    const credits = f.ledger.entries.filter((e) => e.type === "credit");
    expect(credits.map((e) => [e.kind, e.amountKobo]).sort()).toEqual([
      ["delivery", 500_000],
      ["goods", 1_200_000],
    ]);
    expect(f.psRepo.orders).toHaveLength(1);
    expect(f.psRepo.orders[0]).toMatchObject({ conciergeFeeKobo: 200_000, storeConciergeShareKobo: 150_000, quotedDeliveryCostKobo: 300_000 });
  });

  it("dispatch spends delivery credit first; the concierge fee is unchanged and the delivery cost is recomputed; surplus stays", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId, f.patchId], { includePersonalShopper: true });
    await f.pay(reference);
    const psOrder = f.psRepo.orders[0]!;

    // She now lives 1 km away: delivery recomputes to ₦1,500 + ₦500 = ₦2,000.
    const nearer = { formattedAddress: "Work, Wuse II", area: "Wuse II", city: "Abuja", lat: 9.0855, lng: STORE_LNG };
    const result = await initiatePersonalShopperDispatch(
      "user-ada",
      { orderId: psOrder._id!.toHexString(), customLocation: nearer },
      f.deps.personalShopperDeps,
    );
    expect(result.status).toBe("dispatched");
    const dispatched = f.psRepo.orders[0]!;
    expect(dispatched.conciergeFeeKobo).toBe(200_000);
    expect(dispatched.dispatchDeliveryCostKobo).toBe(200_000);
    expect(dispatched.deliveryCreditSpentKobo).toBe(400_000);
    // ₦5,000 delivery credit - ₦4,000 spent = ₦1,000 surplus stays as delivery credit.
    expect(await f.delivery()).toBe(100_000);
    // Delivery credit never paid for goods.
    expect(await f.goods()).toBe(2_000_000);
  });

  it("a shortfall at dispatch triggers a split checkout (100% delivery to the store), then dispatches on payment", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(reference);
    const psId = f.psRepo.orders[0]!._id!.toHexString();

    // 9 km away: ₦1,500 + 6 × ₦500 = ₦4,500. Due ₦6,500 vs ₦5,000 credit → ₦1,500 shortfall.
    const farther = { formattedAddress: "Far office", area: "Jabi", city: "Abuja", lat: 9.1574, lng: STORE_LNG };
    f.store.maxDeliveryRadiusKm = 10;
    const attempt = await initiatePersonalShopperDispatch("user-ada", { orderId: psId, customLocation: farther, closeCycleEarly: true }, f.deps.personalShopperDeps);
    expect(attempt).toMatchObject({ status: "shortfall", quote: { deliveryCostKobo: 450_000, shortfallKobo: 150_000 } });
    expect(f.psRepo.orders[0]!.status).toBe("awaiting_recipient");

    const checkout = await createDeliveryShortfallCheckout(
      { ownerUserId: "user-ada", ownerEmail: "ada@example.com", dispatch: { orderId: psId, customLocation: farther, closeCycleEarly: true }, returnOrigin: "http://x" },
      f.deps,
    );
    expect(checkout.shortfallKobo).toBe(150_000);
    const sent = f.provider.payments.at(-1)!;
    expect(sent.split.storeShareKobo).toBe(150_000);

    await f.pay(checkout.reference);
    expect(f.psRepo.orders[0]!.status).toBe("open");
    expect(f.psRepo.orders[0]!.dispatchDeliveryCostKobo).toBe(450_000);
    expect(await f.delivery()).toBe(0);
  });

  it("refuses delivery when another giver already covered it this cycle, but keeps their credit", async () => {
    const f = makeFixture();
    const a = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(a.reference);
    await expect(f.giftItems([f.patchId], { includePersonalShopper: true })).rejects.toMatchObject({
      code: "PERSONAL_SHOPPER_ALREADY_COVERED",
    });
  });
});
