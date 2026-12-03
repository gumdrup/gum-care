import { createMemoryBasketClosureStore, closeBasket, closeBasketAfterStoreRedemption } from "@/lib/cycle/basket-closure";
import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { createInMemoryStoreCreditStore, getBalanceKobo } from "@/lib/credits/ledger";
import type { RecipientProfileDocument, StoreProductDocument } from "@/lib/db/collections";
import { haversineDistanceKm } from "@/lib/location/places";
import { createFakePaymentProvider, signFakeEvent, FAKE_SIGNATURE_HEADER } from "@/lib/payments/fake";
import type { PaymentSplitResult } from "@/lib/payments/provider";
import type { RootAlert } from "@/lib/notifications/root-alerts";
import { createMemoryPersonalShopperRepository } from "@/lib/personal-shopper/in-memory";
import { initiatePersonalShopperDispatch } from "@/lib/personal-shopper/service";
import type { AppSettings } from "@/lib/settings/schema";
import { LEGACY_FEE_SETTINGS } from "@/lib/settings/test-fixtures";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { createMemoryGiftStore } from "./in-memory";
import { buildBasket } from "@/lib/lists/test-fixtures";
import {
  clearCart,
  createCheckoutForItems,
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

function makeFixture(opts: { settings?: Partial<AppSettings>; home?: { lat: number; lng: number }; secondBasket?: boolean } = {}) {
  const settings: AppSettings = { ...LEGACY_FEE_SETTINGS, ...opts.settings };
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
    inStock: true,
    sku: null,
    approvalStatus: "approved",
    active: true,
    createdAt: now,
    updatedAt: now,
  });
  const pads = mkProduct("Organic Cotton Pads", 1_200_000);
  const patch = mkProduct("Warming Patch", 800_000);
  const products = [pads, patch];

  // Optional second basket ("Skincare") at a different store, 2 km away.
  const store2 = buildActiveStore({ name: "Glow Beauty", lat: STORE_LAT + 0.018, lng: STORE_LNG, subaccountCode: "RS_GLOW" });
  const store2Id = store2._id!.toHexString();
  const faceWash = { ...mkProduct("Face Wash", 600_000), storeId: store2Id };
  if (opts.secondBasket) products.push(faceWash);

  const basketA = buildBasket({ recipientId: "user-ada", name: "Period care", priority: 1, storeId, storeName: "H-Medix" });
  const basketB = buildBasket({ recipientId: "user-ada", name: "Skincare", priority: 2, storeId: store2Id, storeName: "Glow Beauty" });
  const basketAId = basketA._id!.toHexString();
  const basketBId = basketB._id!.toHexString();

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
    restockDate: "2026-11-29",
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
    stores: opts.secondBasket ? [store, store2] : [store],
    baskets: opts.secondBasket ? [basketA, basketB] : [basketA],
    wishlists: new Map([
      [
        "user-ada",
        {
          userId: "user-ada",
          items: products.map((p) => ({
            basketId: p.storeId === storeId ? basketAId : basketBId,
            productId: p._id!.toHexString(),
            storeId: p.storeId,
            addedAt: now,
          })),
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
  const rootAlerts: RootAlert[] = [];
  let seq = 0;

  const toDto = (p: StoreProductDocument): StoreProductDto => ({
    id: p._id!.toHexString(),
    storeId: p.storeId,
    storeName: p.storeId === storeId ? "H-Medix" : "Glow Beauty",
    categoryId: p.categoryId,
    categoryName: "Care",
    name: p.name,
    description: p.description,
    brandName: p.brandName ?? null,
    photoUrl: p.photoUrl,
    priceKobo: p.priceKobo,
    inStock: true,
    sku: null,
    photoFlagged: false,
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
    personalShopperDeps: {
      repo: psRepo,
      settingsDeps,
      creditsDeps,
      now: clock,
      alertDeps: silentAlerts,
      basketClosure: createMemoryBasketClosureStore(db),
    },
    findApprovedStoreProductsByIds: async (ids) => products.filter((p) => ids.includes(p._id!.toHexString())).map(toDto),
    provider,
    now: clock,
    randomId: () => `ord_ref_${++seq}`,
    rootAlerts: async (alert) => {
      rootAlerts.push(alert);
    },
  };

  async function pay(
    reference: string,
    opts: { amountKobo?: number; eventId?: string; split?: PaymentSplitResult; processorChargeKobo?: number } = {},
  ) {
    const order = db.orders.find((o) => o.reference === reference)!;
    const signed = signFakeEvent(
      {
        eventId: opts.eventId ?? `evt_${reference}`,
        type: "payment.succeeded",
        reference,
        amountKobo: opts.amountKobo ?? order.totalKobo,
        providerPaymentId: `flw_${reference}`,
        ...(opts.processorChargeKobo !== undefined ? { processorChargeKobo: opts.processorChargeKobo } : {}),
        split: opts.split ?? {
          status: "applied",
          subaccountCode: order.splitSnapshot.subaccountCode,
          storeAmountKobo: order.splitSnapshot.storeShareKobo,
        },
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
    rootAlerts,
    store,
    storeId,
    store2Id,
    basketA,
    basketB,
    basketAId,
    basketBId,
    faceWashId: faceWash._id!.toHexString(),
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
    // 6.5% of ₦12,000 = ₦780, + 7.5% VAT on it (₦58.50): one VAT-inclusive fee.
    expect(sent.amountKobo).toBe(1_200_000 + 78_000 + 5_850);

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.itemSubtotalKobo).toBe(1_200_000);
    expect(order.serviceChargeKobo).toBe(78_000 + 5_850);
    expect(order.vatKobo).toBe(5_850);
    expect(order.storeShareKobo).toBe(1_200_000);
    expect(order.splitSnapshot).toEqual({ subaccountCode: "RS_HMEDIX", storeShareKobo: 1_200_000, feeBearer: "gumdrup" });
    expect(order.totalKobo - order.storeShareKobo).toBe(order.serviceChargeKobo);

    await f.pay(reference);
    expect(await f.goods()).toBe(1_200_000);
    const paid = f.db.orders.find((o) => o.reference === reference)!;
    // Revenue is the ₦780 fee: the VAT on top belongs to FIRS.
    expect(paid.gumdrupRevenueKobo).toBe(78_000);
    expect(paid.providerReference).toBe(`flw_${reference}`);
  });

  it("records the VAT inside the provider's fee at payment, and keeps VAT out of revenue", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    // Flutterwave reports its fee with VAT included: ₦262.50 = ₦244.19 fee + ₦18.31 VAT.
    await f.pay(reference, { processorChargeKobo: 26_250 });
    const paid = f.db.orders.find((o) => o.reference === reference)!;
    expect(paid.processorChargeKobo).toBe(26_250);
    expect(paid.providerVatKobo).toBe(Math.round((26_250 * 7.5) / 107.5));
    expect(paid.vatKobo).toBe(5_850);
    expect(paid.gumdrupRevenueKobo).toBe(paid.lineBreakdown.gumdrupShareKobo - 5_850);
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

  it("locks the basket's store for this cycle and fixes its link on the first paid gift", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    expect(f.db.baskets[0]!.storeLockedAt).toBeNull();
    await f.pay(reference);
    expect(f.db.baskets[0]!.storeLockedAt).toBeInstanceOf(Date);
    expect(f.db.baskets[0]!.lockedCycleId).toBe(f.db.packages[0]!._id!.toHexString());
    expect(f.db.baskets[0]!.slugLockedAt).toBeInstanceOf(Date);
    expect(f.db.baskets[0]!.hasPaidGifts).toBe(true);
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

  it("only offers items stocked by the basket's store", async () => {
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

  it("hides baskets belonging to a disabled store from the public gift page", async () => {
    const f = makeFixture();
    f.store.status = "disabled";
    f.store.active = false;
    const page = await getGiftPage("adaeze", null, f.deps);
    expect(page.kind).toBe("found");
    if (page.kind === "found") {
      expect(page.data.baskets).toEqual([]);
      expect(page.data.items).toEqual([]);
      expect(page.data.store).toBeNull();
    }
  });
});

describe("a cycle whose basket was already sent to the store", () => {
  // She sent her Personal Shopper order early ("close cycle early"): the package is locked.
  function lockFirstPackage(f: ReturnType<typeof makeFixture>) {
    const pkg = f.db.packages[0]!;
    Object.assign(pkg, { status: "locked", fulfilmentStatus: "open" });
    return pkg;
  }

  it("shows givers her next cycle, with the items available again", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    await f.pay(reference);
    const locked = lockFirstPackage(f);

    const page = await getGiftPage("adaeze", null, f.deps);
    expect(page.kind).toBe("found");
    if (page.kind !== "found") return;
    expect(page.data.nextPackageNotice).toBe(true);
    expect(page.data.rolloverReason).toBe("cycle_closed");
    expect(page.data.items.find((i) => i.id === f.padsId)?.state).not.toBe("gifted");
    const next = f.db.packages.find((p) => p.cycleStartDate > locked.cycleStartDate);
    expect(next).toBeDefined();
  });

  it("settles a payment that lands after the basket was sent into her next cycle", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    const locked = lockFirstPackage(f);
    await f.pay(reference);

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.status).toBe("paid");
    expect(order.packageId).not.toBe(locked._id!.toHexString());
    expect(order.lines[0]?.packageId).toBe(order.packageId);
    // The money is still her credit at the store.
    expect(await f.goods()).toBe(1_200_000);
  });
});

describe("closing a basket she has used this cycle", () => {
  it("hides only that basket from givers while her other baskets keep collecting", async () => {
    const f = makeFixture({ secondBasket: true });
    await getGiftPage("adaeze", null, f.deps); // creates this cycle's package
    const pkg = f.db.packages[0]!;
    const closure = createMemoryBasketClosureStore(f.db);

    const result = await closeBasket({ packageId: pkg._id!.toHexString(), basketId: f.basketAId }, closure, new Date());
    expect(result).toEqual({ closed: true, cycleLocked: false });
    expect(pkg.status).toBe("open");

    const page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("page not found");
    expect(page.data.closedBasketNames).toEqual(["Period care"]);
    expect(page.data.baskets.map((b) => b.id)).toEqual([f.basketBId]);
    expect(page.data.nextPackageNotice).toBe(false);
  });

  it("locks the cycle once every basket is closed, and gifting moves to the next cycle with all baskets open", async () => {
    const f = makeFixture({ secondBasket: true });
    await getGiftPage("adaeze", null, f.deps);
    const pkg = f.db.packages[0]!;
    const closure = createMemoryBasketClosureStore(f.db);
    const packageId = pkg._id!.toHexString();

    await closeBasket({ packageId, basketId: f.basketAId }, closure, new Date());
    const second = await closeBasket({ packageId, basketId: f.basketBId }, closure, new Date());
    expect(second.cycleLocked).toBe(true);
    expect(pkg.status).toBe("locked");

    const page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("page not found");
    expect(page.data.rolloverReason).toBe("cycle_closed");
    expect(page.data.closedBasketNames).toEqual([]);
    expect(page.data.baskets.map((b) => b.id).sort()).toEqual([f.basketAId, f.basketBId].sort());
  });

  it("with a single basket, closing it moves her straight to the next cycle", async () => {
    const f = makeFixture();
    await getGiftPage("adaeze", null, f.deps);
    const pkg = f.db.packages[0]!;
    const result = await closeBasket(
      { packageId: pkg._id!.toHexString(), basketId: f.basketAId },
      createMemoryBasketClosureStore(f.db),
      new Date(),
    );
    expect(result.cycleLocked).toBe(true);
  });

  it("a gift paid after its basket closed goes to her next cycle; other baskets are unaffected", async () => {
    const f = makeFixture({ secondBasket: true });
    const { reference } = await f.giftItems([f.padsId]);
    const pkg = f.db.packages[0]!;
    await closeBasket({ packageId: pkg._id!.toHexString(), basketId: f.basketAId }, createMemoryBasketClosureStore(f.db), new Date());
    await f.pay(reference);

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.status).toBe("paid");
    expect(order.packageId).not.toBe(pkg._id!.toHexString());
    expect(pkg.status).toBe("open");
    expect(await f.goods()).toBe(1_200_000);
  });

  it("shopping in store closes that store's basket only when this cycle's gifts are being used", async () => {
    const f = makeFixture({ secondBasket: true });
    const closure = createMemoryBasketClosureStore(f.db);
    const now = new Date("2026-11-10T10:00:00.000Z");

    // Nothing gifted yet this cycle: spending older credit closes nothing.
    await getGiftPage("adaeze", null, f.deps);
    expect(await closeBasketAfterStoreRedemption({ userId: "user-ada", storeId: f.storeId }, closure, now)).toEqual({
      closedBasketIds: [],
    });

    const { reference } = await f.giftItems([f.padsId]);
    await f.pay(reference);
    expect(await closeBasketAfterStoreRedemption({ userId: "user-ada", storeId: f.storeId }, closure, now)).toEqual({
      closedBasketIds: [f.basketAId],
    });
    expect(f.db.packages[0]!.status).toBe("open"); // the Glow basket is still collecting
  });
});

describe("multiple baskets", () => {
  it("shows every basket in priority order with its own store, items and progress, defaulting to the first not fully funded", async () => {
    const f = makeFixture({ secondBasket: true });
    // Fund all of Period care (₦20,000) so Skincare becomes the default.
    const { reference } = await f.giftItems([f.padsId, f.patchId]);
    await f.pay(reference);
    const page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("not found");
    expect(page.data.baskets.map((b) => [b.name, b.storeName, b.progressPercent])).toEqual([
      ["Period care", "H-Medix", 100],
      ["Skincare", "Glow Beauty", 0],
    ]);
    expect(page.data.defaultBasketId).toBe(f.basketBId);
    expect(page.data.selectedBasketId).toBe(f.basketBId);
    // ₦20,000 of ₦26,000 across both baskets.
    expect(page.data.overallProgressPercent).toBe(76);
    expect(JSON.stringify(page.data)).not.toContain("RS_");
  });

  it("reordering changes the default selection and display order only", async () => {
    const f = makeFixture({ secondBasket: true });
    f.basketA.priority = 2;
    f.basketB.priority = 1;
    const page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("not found");
    expect(page.data.baskets.map((b) => b.name)).toEqual(["Skincare", "Period care"]);
    expect(page.data.defaultBasketId).toBe(f.basketBId);
  });

  it("a basket link pre-selects that basket; an unknown slug is not a match", async () => {
    const f = makeFixture({ secondBasket: true });
    const linked = await getGiftPage("adaeze", null, f.deps, { basketSlug: "skincare" });
    if (linked.kind !== "found") throw new Error("not found");
    expect(linked.data.basketLinked).toBe(true);
    expect(linked.data.selectedBasketId).toBe(f.basketBId);
    expect(linked.data.items.map((i) => i.id)).toEqual([f.faceWashId]);
    const unknown = await getGiftPage("adaeze", null, f.deps, { basketSlug: "nope" });
    if (unknown.kind !== "found") throw new Error("not found");
    expect(unknown.data.basketLinked).toBe(false);
  });

  it("rejects a checkout whose items span two baskets", async () => {
    const f = makeFixture({ secondBasket: true });
    await expect(f.giftItems([f.padsId, f.faceWashId])).rejects.toMatchObject({ code: "MULTIPLE_BASKETS" });
    expect(f.provider.payments).toHaveLength(0);
  });

  it("selecting a second basket requires clearing the cart first, then works", async () => {
    const f = makeFixture({ secondBasket: true });
    await holdItem("adaeze", "tok", f.padsId, f.deps);
    await expect(holdItem("adaeze", "tok", f.faceWashId, f.deps)).rejects.toMatchObject({ code: "BASKET_SWITCH" });
    const cleared = await clearCart("adaeze", "tok", f.deps, { basketSlug: "skincare" });
    expect(cleared.cart.lines).toHaveLength(0);
    expect(cleared.selectedBasketId).toBe(f.basketBId);
    const held = await holdItem("adaeze", "tok", f.faceWashId, f.deps);
    expect(held.cart.basketId).toBe(f.basketBId);
    expect(held.cart.productIds).toEqual([f.faceWashId]);
  });

  it("a paid gift to one basket splits to that basket's store only, and the ledger entry carries its basketId", async () => {
    const f = makeFixture({ secondBasket: true });
    const { reference } = await f.giftItems([f.faceWashId]);
    expect(f.provider.payments[0]!.split).toEqual({ subaccountCode: "RS_GLOW", storeShareKobo: 600_000 });
    await f.pay(reference);
    expect(f.ledger.entries).toEqual([
      expect.objectContaining({ storeId: f.store2Id, basketId: f.basketBId, kind: "goods", amountKobo: 600_000 }),
    ]);
    // Only Skincare's store is locked.
    expect(f.basketB.storeLockedAt).toBeInstanceOf(Date);
    expect(f.basketA.storeLockedAt).toBeNull();
  });

  it("each basket quotes its own concierge fee and delivery cost", async () => {
    const f = makeFixture({ secondBasket: true });
    const page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("not found");
    const [a, b] = page.data.baskets;
    // Period care: ₦20,000 list → 5% = ₦1,000 (the floor); 4 km → ₦3,000.
    // Skincare: ₦6,000 → ₦300, lifted to the ₦1,000 floor; 2 km → ₦2,500.
    expect([a!.personalShopper.conciergeFeeKobo, a!.personalShopper.deliveryFeeKobo]).toEqual([100_000, 300_000]);
    expect([b!.personalShopper.conciergeFeeKobo, b!.personalShopper.deliveryFeeKobo]).toEqual([100_000, 250_000]);
  });
});

describe("split payment safety guard in checkout and webhook", () => {
  it("blocks a payment whose remainder cannot cover the fees: no payment, no order, Root emailed", async () => {
    // Misconfiguration: a 0.5% service charge with no floor cannot cover a 2% provider fee.
    const f = makeFixture({ settings: { serviceFeePercent: 0.5, serviceFeeMinKobo: 0 } });
    await expect(f.giftItems([f.padsId])).rejects.toMatchObject({ status: 503, code: "PAYMENT_GUARD" });
    expect(f.provider.payments).toHaveLength(0);
    expect(f.db.orders).toHaveLength(0);
    expect(f.rootAlerts[0]?.subject).toContain("split safety check");
    // The held item is released for the next giver.
    expect(f.db.giftItems.find((g) => g.productId === f.padsId)?.status).toBe("free");
  });

  it("a succeeded payment whose split was not applied goes to needs_review, writes no credit, and emails Root", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    const res = await f.pay(reference, { split: { status: "not_applied" } });
    expect(res.body).toMatchObject({ flagged: "split_not_applied" });
    expect(f.db.orders.find((o) => o.reference === reference)!.status).toBe("needs_review");
    expect(f.ledger.entries).toHaveLength(0);
    expect(f.db.refundDues[0]).toMatchObject({ kind: "split_not_applied" });
    expect(f.rootAlerts.at(-1)?.subject).toContain("split was not confirmed");
  });

  it("an unreported split is treated as not applied", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId]);
    await f.pay(reference, { split: { status: "unknown" } });
    expect(f.ledger.entries).toHaveLength(0);
  });

  it("snapshots the fee settings and the estimate on the order", async () => {
    const f = makeFixture({ settings: { providerFeePercent: 1.5 } });
    const { reference } = await f.giftItems([f.padsId]);
    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.snapshot.providerFeePercent).toBe(1.5);
    // 1.5% of ₦12,838.50 = ₦192.58 (rounded up) + ₦50 stamp duty above ₦10,000.
    expect(order.estimatedProviderFeesKobo).toBe(19_258 + 5_000);
    // VAT inside that fee estimate: 7.5 / 107.5 of it.
    expect(order.estimatedProviderVatKobo).toBe(Math.round((24_258 * 7.5) / 107.5));
  });
});

describe("delivery in the same checkout", () => {
  it("sanity: the fixture address is 4 km from the store", () => {
    expect(haversineDistanceKm(HOME.lat, HOME.lng, STORE_LAT, STORE_LNG)).toBe(4);
  });

  it("goods + delivery is one transaction with store share = goods + 75% concierge + 100% delivery", async () => {
    const f = makeFixture();
    // ₦20,000 list → 5% = ₦1,000 concierge (₦750 store, ₦250 Gumdrup); 4 km → ₦3,000 delivery.
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    expect(f.provider.payments).toHaveLength(1);

    const order = f.db.orders.find((o) => o.reference === reference)!;
    expect(order.lineBreakdown).toMatchObject({
      goodsKobo: 1_200_000,
      conciergeFeeKobo: 100_000,
      conciergeStoreShareKobo: 75_000,
      deliveryCostKobo: 300_000,
      // 6.5% of goods ₦12,000 = ₦780, plus 2% of concierge + delivery ₦4,000 = ₦80,
      // plus 7.5% VAT on ₦780 + ₦80 + ₦250 concierge cut = ₦83.25.
      serviceChargeKobo: 94_325,
      vatKobo: 8_325,
    });
    expect(order.storeShareKobo).toBe(1_200_000 + 75_000 + 300_000);
    expect(f.provider.payments[0]!.split?.storeShareKobo).toBe(order.storeShareKobo);
    expect(f.provider.payments[0]!.amountKobo).toBe(1_200_000 + 100_000 + 300_000 + 94_325);
  });

  it("the success webhook writes one goods entry and one delivery entry", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(reference);
    await f.pay(reference);
    const credits = f.ledger.entries.filter((e) => e.type === "credit");
    expect(credits.map((e) => [e.kind, e.amountKobo]).sort()).toEqual([
      // Store's concierge share ₦750 + delivery ₦3,000 (Gumdrup's ₦250 cut is not her credit).
      ["delivery", 375_000],
      ["goods", 1_200_000],
    ]);
    expect(f.psRepo.orders).toHaveLength(1);
    expect(f.psRepo.orders[0]).toMatchObject({ conciergeFeeKobo: 100_000, storeConciergeShareKobo: 75_000, quotedDeliveryCostKobo: 300_000 });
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
    expect(dispatched.conciergeFeeKobo).toBe(100_000);
    expect(dispatched.dispatchDeliveryCostKobo).toBe(200_000);
    // Store's concierge share ₦750 + recomputed delivery ₦2,000.
    expect(dispatched.deliveryCreditSpentKobo).toBe(275_000);
    // ₦3,750 delivery credit - ₦2,750 spent = ₦1,000 surplus stays as delivery credit.
    expect(await f.delivery()).toBe(100_000);
    // Delivery credit never paid for goods.
    expect(await f.goods()).toBe(2_000_000);
    // Sending it to the store closes this basket; her only basket, so the cycle locks too.
    const pkg = f.db.packages.find((p) => p._id!.toHexString() === dispatched.packageId)!;
    expect(pkg.closedBasketIds).toEqual([f.basketAId]);
    expect(pkg.status).toBe("locked");
  });

  it("when the final cost is higher, it still dispatches: credit pays what it can and the store collects the rest", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(reference);
    const psId = f.psRepo.orders[0]!._id!.toHexString();
    const paymentsBefore = f.provider.payments.length;

    // 9 km away: ₦1,500 + 6 × ₦500 = ₦4,500. Due ₦750 + ₦4,500 = ₦5,250 vs ₦3,750 credit → ₦1,500 balance.
    const farther = { formattedAddress: "Far office", area: "Jabi", city: "Abuja", lat: 9.1574, lng: STORE_LNG };
    f.store.maxDeliveryRadiusKm = 10;
    const result = await initiatePersonalShopperDispatch("user-ada", { orderId: psId, customLocation: farther, closeCycleEarly: true }, f.deps.personalShopperDeps);
    expect(result).toMatchObject({ status: "dispatched", balanceDueKobo: 150_000 });
    const order = f.psRepo.orders[0]!;
    expect(order).toMatchObject({ status: "open", dispatchDeliveryCostKobo: 450_000, deliveryCreditSpentKobo: 375_000, balanceDueKobo: 150_000 });
    // No in-app balance checkout: the store calls her.
    expect(f.provider.payments.length).toBe(paymentsBefore);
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

describe("walk-ins and the personal shopper switch", () => {
  it("rejects a checkout with delivery lines when the shopper is off, and accepts the same checkout without them", async () => {
    const f = makeFixture();
    f.db.baskets[0]!.allowShopper = false;
    await expect(f.giftItems([f.padsId], { includePersonalShopper: true })).rejects.toMatchObject({
      code: "PERSONAL_SHOPPER_NOT_ALLOWED",
    });
    const { reference } = await f.giftItems([f.padsId]);
    expect(f.db.orders.find((o) => o.reference === reference)!.deliveryIncluded).toBe(false);
  });

  it("hides delivery gifting on the public page when the shopper is off, and tags how the basket is used", async () => {
    const f = makeFixture();
    let page = await getGiftPage("adaeze", null, f.deps);
    expect(page.kind === "found" && page.data.baskets[0]!.redeemTag).toBe("both");
    expect(page.kind === "found" && page.data.baskets[0]!.personalShopper.eligible).toBe(true);

    f.db.baskets[0]!.allowShopper = false;
    page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("page not found");
    expect(page.data.baskets[0]!.redeemTag).toBe("in_store");
    expect(page.data.baskets[0]!.personalShopper).toMatchObject({ eligible: false, reason: "shopper_off", feeKobo: 0 });
    expect(page.data.cart.withDelivery).toBeNull();

    f.db.baskets[0]!.allowShopper = true;
    f.store.acceptsWalkIns = false;
    page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("page not found");
    expect(page.data.baskets[0]!.redeemTag).toBe("delivery");
    // Never an address on the public page.
    expect(JSON.stringify(page.data)).not.toContain(f.store.formattedAddress);
  });

  it("switching off after delivery was gifted keeps the credit and refuses dispatch; switching back on makes it usable", async () => {
    const f = makeFixture();
    const { reference } = await f.giftItems([f.padsId], { includePersonalShopper: true });
    await f.pay(reference);
    const psId = f.psRepo.orders[0]!._id!.toHexString();
    const deliveryBefore = await f.delivery();
    expect(deliveryBefore).toBe(375_000);

    f.db.baskets[0]!.allowShopper = false;
    await expect(
      initiatePersonalShopperDispatch("user-ada", { orderId: psId, closeCycleEarly: true }, f.deps.personalShopperDeps),
    ).rejects.toMatchObject({ code: "SHOPPER_OFF" });
    expect(await f.delivery()).toBe(deliveryBefore);
    expect(f.psRepo.orders[0]!.status).toBe("awaiting_recipient");

    f.db.baskets[0]!.allowShopper = true;
    const result = await initiatePersonalShopperDispatch(
      "user-ada",
      { orderId: psId, closeCycleEarly: true },
      f.deps.personalShopperDeps,
    );
    expect(result.status).toBe("dispatched");
    expect(await f.delivery()).toBeLessThan(deliveryBefore);
  });
});

describe("monthly goal", () => {
  it("shows progress toward her goal from goods gifted this cycle, and nothing without a goal", async () => {
    const f = makeFixture();
    let page = await getGiftPage("adaeze", null, f.deps);
    expect(page.kind === "found" && page.data.monthlyGoal).toBeNull();

    f.db.profiles[0]!.monthlyGoalKobo = 1_000_000; // ₦10,000 goal, smaller than the basket
    const { reference } = await f.giftItems([f.padsId]);
    await f.pay(reference);
    page = await getGiftPage("adaeze", null, f.deps);
    if (page.kind !== "found") throw new Error("page not found");
    expect(page.data.monthlyGoal).toEqual({ goalKobo: 1_000_000, giftedKobo: 1_200_000, progressPercent: 100 });
  });
});
