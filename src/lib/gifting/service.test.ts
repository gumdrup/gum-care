import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { handleGetGiftPage } from "@/app/api/gifts/[username]/handlers";
import type {
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  RefundDueDocument,
  ReminderConsentDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import { createBachsPaymentProvider } from "@/lib/payments/bachs";
import {
  createFakePaymentProvider,
  FAKE_SIGNATURE_HEADER,
  signFakeEvent,
} from "@/lib/payments/fake";
import { ProviderNotConfirmedError } from "@/lib/payments/provider";
import { createRateLimiter } from "@/lib/rate-limit";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import type { CatalogueServiceDeps } from "@/lib/catalogue/service";
import {
  STARTER_PACKAGING_SEED,
  type PackagingServiceDeps,
} from "@/lib/packaging/service";
import type { PackagingOptionDocument } from "@/lib/db/collections";
import {
  createCheckout,
  createCheckoutForItems,
  getGiftPage,
  getOrderView,
  GiftingError,
  handlePaymentWebhook,
  holdItem,
  rollRefundDueToNextPackage,
  type GiftingDeps,
} from "./service";
import type { GiftStore } from "./store";

interface MemoryDb {
  profiles: RecipientProfileDocument[];
  redirects: Map<string, string>;
  wishlists: Map<string, WishlistDocument>;
  packages: PackageDocument[];
  giftItems: GiftItemDocument[];
  orders: OrderDocument[];
  paymentEvents: Set<string>;
  refundDues: RefundDueDocument[];
  reminderConsents: ReminderConsentDocument[];
}

function createMemoryGiftStore(seed?: Partial<MemoryDb>): {
  store: GiftStore;
  db: MemoryDb;
} {
  const db: MemoryDb = {
    profiles: seed?.profiles ?? [],
    redirects: seed?.redirects ?? new Map(),
    wishlists: seed?.wishlists ?? new Map(),
    packages: seed?.packages ?? [],
    giftItems: seed?.giftItems ?? [],
    orders: seed?.orders ?? [],
    paymentEvents: seed?.paymentEvents ?? new Set(),
    refundDues: seed?.refundDues ?? [],
    reminderConsents: seed?.reminderConsents ?? [],
  };

  const store: GiftStore = {
    async findProfileByUsername(usernameNormalized) {
      return (
        db.profiles.find((p) => p.usernameNormalized === usernameNormalized) ?? null
      );
    },
    async findProfileByUserId(userId) {
      return db.profiles.find((p) => p.userId === userId) ?? null;
    },
    async findRedirect(oldUsernameNormalized) {
      return db.redirects.get(oldUsernameNormalized) ?? null;
    },
    async findWishlist(userId) {
      return db.wishlists.get(userId) ?? null;
    },
    async upsertPackage(input) {
      const existing = db.packages.find(
        (p) =>
          p.userId === input.userId && p.cycleStartDate === input.cycleStartDate,
      );
      if (existing) {
        existing.shipDate = input.shipDate;
        existing.giftingCutoffDate = input.giftingCutoffDate;
        existing.city = input.city;
        existing.citySlug = input.citySlug;
        existing.zone = input.zone;
        existing.updatedAt = input.now;
        return existing;
      }
      const created: PackageDocument = {
        _id: new ObjectId(),
        userId: input.userId,
        cycleStartDate: input.cycleStartDate,
        shipDate: input.shipDate,
        giftingCutoffDate: input.giftingCutoffDate,
        city: input.city,
        citySlug: input.citySlug,
        zone: input.zone,
        status: "open",
        totalValueKobo: 0,
        deliveryCoveredByOrderId: null,
        createdAt: input.now,
        updatedAt: input.now,
      };
      db.packages.push(created);
      return created;
    },
    async findPackageById(id) {
      return db.packages.find((p) => p._id?.toHexString() === id) ?? null;
    },
    async claimDelivery(packageId, orderId, now) {
      const pkg = db.packages.find((p) => p._id?.toHexString() === packageId);
      if (!pkg) return false;
      if (
        pkg.deliveryCoveredByOrderId &&
        pkg.deliveryCoveredByOrderId !== orderId
      ) {
        return false;
      }
      pkg.deliveryCoveredByOrderId = orderId;
      pkg.updatedAt = now;
      return true;
    },
    async claimPackaging({
      packageId,
      orderId,
      packagingOptionId,
      packagingOptionName,
      packagingPriceKobo,
      packagingImageUrl,
      now,
    }) {
      const pkg = db.packages.find((p) => p._id?.toHexString() === packageId);
      if (!pkg) return false;
      if (
        pkg.packagingCoveredByOrderId &&
        pkg.packagingCoveredByOrderId !== orderId
      ) {
        return false;
      }
      pkg.packagingCoveredByOrderId = orderId;
      pkg.packagingOptionId = packagingOptionId;
      pkg.packagingOptionName = packagingOptionName;
      pkg.packagingPriceKobo = packagingPriceKobo;
      pkg.packagingImageUrl = packagingImageUrl;
      pkg.updatedAt = now;
      return true;
    },
    async ensureItems(packageId, productIds, now) {
      for (const productId of productIds) {
        const exists = db.giftItems.some(
          (i) => i.packageId === packageId && i.productId === productId,
        );
        if (!exists) {
          db.giftItems.push({
            _id: new ObjectId(),
            packageId,
            productId,
            status: "free",
            holdToken: null,
            holdExpiresAt: null,
            orderId: null,
            giftedAt: null,
            updatedAt: now,
          });
        }
      }
    },
    async listItems(packageId) {
      return db.giftItems
        .filter((i) => i.packageId === packageId)
        .map((i) => ({ ...i }));
    },
    async claimHold({ packageId, productId, token, now, expiresAt }) {
      const slot = db.giftItems.find(
        (i) => i.packageId === packageId && i.productId === productId,
      );
      if (!slot) return false;
      const canClaim =
        slot.status === "free" ||
        (slot.status === "held" &&
          slot.holdExpiresAt !== null &&
          slot.holdExpiresAt.getTime() <= now.getTime()) ||
        (slot.status === "held" && slot.holdToken === token);
      if (!canClaim) return false;
      slot.status = "held";
      slot.holdToken = token;
      slot.holdExpiresAt = expiresAt;
      slot.updatedAt = now;
      return true;
    },
    async releaseHold(packageId, productId, token) {
      const slot = db.giftItems.find(
        (i) =>
          i.packageId === packageId &&
          i.productId === productId &&
          i.status === "held" &&
          i.holdToken === token,
      );
      if (slot) {
        slot.status = "free";
        slot.holdToken = null;
        slot.holdExpiresAt = null;
      }
    },
    async releaseAllHolds(packageId, token) {
      for (const slot of db.giftItems) {
        if (
          slot.packageId === packageId &&
          slot.status === "held" &&
          slot.holdToken === token
        ) {
          slot.status = "free";
          slot.holdToken = null;
          slot.holdExpiresAt = null;
        }
      }
    },
    async extendHolds({ packageId, token, now, expiresAt }) {
      for (const slot of db.giftItems) {
        if (
          slot.packageId === packageId &&
          slot.status === "held" &&
          slot.holdToken === token &&
          slot.holdExpiresAt !== null &&
          slot.holdExpiresAt.getTime() > now.getTime()
        ) {
          slot.holdExpiresAt = expiresAt;
          slot.updatedAt = now;
        }
      }
    },
    async markGifted({ packageId, productId, token, orderId, now }) {
      const slot = db.giftItems.find(
        (i) => i.packageId === packageId && i.productId === productId,
      );
      if (!slot) return false;
      const allowed =
        (slot.status === "gifted" && slot.orderId === orderId) ||
        slot.status === "free" ||
        (slot.status === "held" &&
          slot.holdExpiresAt !== null &&
          slot.holdExpiresAt.getTime() <= now.getTime()) ||
        (token !== null && slot.status === "held" && slot.holdToken === token);
      if (!allowed) return false;
      slot.status = "gifted";
      slot.orderId = orderId;
      slot.giftedAt = now;
      slot.holdToken = null;
      slot.holdExpiresAt = null;
      slot.updatedAt = now;
      return true;
    },
    async insertOrder(order) {
      const stored: OrderDocument = { ...order, _id: new ObjectId() };
      db.orders.push(stored);
      return stored;
    },
    async findOrderByReference(reference) {
      const found = db.orders.find((o) => o.reference === reference);
      return found ? { ...found, lines: found.lines.map((l) => ({ ...l })) } : null;
    },
    async setOrderSession(reference, providerSessionId) {
      const found = db.orders.find((o) => o.reference === reference);
      if (found) found.providerSessionId = providerSessionId;
    },
    async markOrderPaid(reference, now) {
      const found = db.orders.find(
        (o) => o.reference === reference && o.status === "pending",
      );
      if (!found) return null;
      found.status = "paid";
      found.paidAt = now;
      return { ...found, lines: found.lines.map((l) => ({ ...l })) };
    },
    async markOrderFailed(reference) {
      const found = db.orders.find(
        (o) => o.reference === reference && o.status === "pending",
      );
      if (!found) return null;
      found.status = "failed";
      return { ...found, lines: found.lines.map((l) => ({ ...l })) };
    },
    async markOrderNeedsReview(reference) {
      const found = db.orders.find(
        (o) => o.reference === reference && o.status === "pending",
      );
      if (found) found.status = "needs_review";
    },
    async updateOrderLines(reference, patch) {
      const found = db.orders.find((o) => o.reference === reference);
      if (found) {
        found.lines = patch.lines.map((l) => ({ ...l }));
        found.packageId = patch.packageId;
      }
    },
    async recordPaymentEvent(event) {
      if (db.paymentEvents.has(event.eventId)) return false;
      db.paymentEvents.add(event.eventId);
      return true;
    },
    async insertRefundDue(due) {
      const duplicate = db.refundDues.some(
        (d) =>
          d.orderId === due.orderId &&
          d.kind === due.kind &&
          d.productId === due.productId,
      );
      if (!duplicate) {
        db.refundDues.push({ ...due, _id: new ObjectId() });
      }
    },
    async listRefundDues(status) {
      return db.refundDues
        .filter((d) => (status ? d.status === status : true))
        .map((d) => ({ ...d }));
    },
    async listRefundDuesForOrder(orderId) {
      return db.refundDues
        .filter((d) => d.orderId === orderId)
        .map((d) => ({ ...d }));
    },
    async findRefundDue(id) {
      const found = db.refundDues.find((d) => d._id?.toHexString() === id);
      return found ? { ...found } : null;
    },
    async resolveRefundDue(id, status, now, note) {
      const found = db.refundDues.find(
        (d) => d._id?.toHexString() === id && d.status === "due",
      );
      if (!found) return false;
      found.status = status;
      found.resolvedAt = now;
      found.note = note;
      return true;
    },
    async insertReminderConsent(consent) {
      const duplicate = db.reminderConsents.some(
        (c) => c.orderId === consent.orderId,
      );
      if (!duplicate) {
        db.reminderConsents.push({ ...consent, _id: new ObjectId() });
      }
    },
  };

  return { store, db };
}

function makeFixture(overrides: {
  now?: () => Date;
  settings?: AppSettings;
  headerStatus?: "approved" | "pending" | "rejected";
} = {}) {
  const settings: AppSettings = overrides.settings ?? {
    ...DEFAULT_SETTINGS,
    serviceFeePercent: 5,
    serviceFeeMinKobo: 25_000,
  };
  let currentNow = new Date("2026-11-10T10:00:00.000Z");
  const nowFn = overrides.now ?? (() => currentNow);
  const setNow = (next: Date) => {
    currentNow = next;
  };

  const product1Id = new ObjectId();
  const product2Id = new ObjectId();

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
    city: "Lagos",
    citySlug: "lagos",
    zone: "Lekki Phase 1",
    address: {
      street: "14 Admiralty Way, Secret Apt 4B",
      area: "Lekki Phase 1",
      landmark: "By the blue gate",
    },
    waitlistedCity: null,
    headerImage: {
      url: "https://media.gumdrup.com/headers/adaeze.jpg",
      key: "headers/adaeze.jpg",
      contentType: "image/jpeg",
      sizeBytes: 42_000,
      moderationStatus: overrides.headerStatus ?? "approved",
      uploadedAt: new Date("2026-11-01T10:00:00.000Z"),
      moderatedAt: new Date("2026-11-01T10:01:00.000Z"),
    },
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    updatedAt: new Date("2026-11-01T10:00:00.000Z"),
  };

  const { store, db } = createMemoryGiftStore({
    profiles: [profile],
    wishlists: new Map([
      [
        "user-ada",
        {
          userId: "user-ada",
          items: [
            { productId: product1Id.toHexString(), addedAt: currentNow },
            { productId: product2Id.toHexString(), addedAt: currentNow },
          ],
          updatedAt: currentNow,
        },
      ],
    ]),
  });

  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () =>
        Object.entries(settings).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };

  const products = [
    {
      _id: product1Id,
      slug: "organic-pads",
      name: "Organic Cotton Pads",
      description: "Soft unscented cotton pack",
      photoUrl: "https://media.gumdrup.com/products/pads.webp",
      active: true,
      cityPricesKobo: { lagos: 320_000 },
      createdAt: currentNow,
      updatedAt: currentNow,
    },
    {
      _id: product2Id,
      slug: "heat-patch",
      name: "Warming Comfort Patch",
      description: "Soothing warmth for cosy evenings",
      photoUrl: "https://media.gumdrup.com/products/patch.webp",
      active: true,
      cityPricesKobo: { lagos: 650_000 },
      createdAt: currentNow,
      updatedAt: currentNow,
    },
  ];

  const catalogueDeps: CatalogueServiceDeps = {
    store: {
      listAll: async () => products,
      seedIfEmpty: async () => {},
      upsert: async () => products[0]!,
    },
  };

  let seq = 0;
  const provider = createFakePaymentProvider({
    secret: "test-secret",
    baseUrl: "http://localhost:3000",
  });

  const packagingOptions: PackagingOptionDocument[] = STARTER_PACKAGING_SEED.map(
    (seed) => ({
      ...seed,
      _id: new ObjectId(),
      createdAt: currentNow,
      updatedAt: currentNow,
    }),
  );

  const packagingDeps: PackagingServiceDeps = {
    store: {
      listAll: async () => packagingOptions.map((o) => ({ ...o })),
      findById: async (id) =>
        packagingOptions.find((o) => o._id?.toHexString() === id) ?? null,
      seedIfEmpty: async () => {},
      upsert: async () => packagingOptions[0]!,
      setActive: async () => packagingOptions[0]!,
    },
    now: nowFn,
  };

  const deps: GiftingDeps = {
    store,
    settingsDeps,
    catalogueDeps,
    packagingDeps,
    provider,
    now: nowFn,
    randomId: () => `ord_ref_${++seq}`,
  };

  return {
    deps,
    db,
    packagingOptions,
    setNow,
    product1Id: product1Id.toHexString(),
    product2Id: product2Id.toHexString(),
    sign: (event: Parameters<typeof signFakeEvent>[0]) =>
      signFakeEvent(event, "test-secret"),
  };
}

describe("Phase 3 gifting service", () => {
  it("allows exactly one winner when two browsers race to hold the same item", async () => {
    const { deps, product1Id } = makeFixture();

    const results = await Promise.allSettled([
      holdItem("adaeze", "token_browser_a", product1Id, deps),
      holdItem("adaeze", "token_browser_b", product1Id, deps),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(GiftingError);
    expect((err as GiftingError).status).toBe(409);
    expect((err as GiftingError).code).toBe("ITEM_UNAVAILABLE");
  });

  it("checks hold expiry on read and lets another browser claim an expired hold", async () => {
    const { deps, setNow, product1Id } = makeFixture();

    await holdItem("adaeze", "token_a", product1Id, deps);

    // While active, browser B sees "being_gifted".
    const duringHold = await getGiftPage("adaeze", "token_b", deps);
    expect(duringHold.kind).toBe("found");
    if (duringHold.kind === "found") {
      expect(duringHold.data.items[0]?.state).toBe("being_gifted");
    }

    // Advance 11 minutes (default initialMinutes = 10).
    setNow(new Date("2026-11-10T10:11:00.000Z"));

    const afterExpiry = await getGiftPage("adaeze", "token_b", deps);
    expect(afterExpiry.kind).toBe("found");
    if (afterExpiry.kind === "found") {
      expect(afterExpiry.data.items[0]?.state).toBe("available");
    }

    // Browser B can now take the hold cleanly.
    const won = await holdItem("adaeze", "token_b", product1Id, deps);
    expect(won.items[0]?.state).toBe("in_your_cart");
  });

  it("handles duplicate and concurrent signed webhooks idempotently and records consent once", async () => {
    const { deps, db, product1Id, sign } = makeFixture();

    await holdItem("adaeze", "token_a", product1Id, deps);
    const { reference } = await createCheckout(
      "adaeze",
      "token_a",
      {
        anonymous: false,
        giverName: "Tunde",
        note: "Hope this makes your week gentler",
        email: "tunde@example.com",
        remindNextCycle: true,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );

    const order = db.orders.find((o) => o.reference === reference)!;
    // Care Credits pricing: ₦3,200 item + ₦250 min service fee floor (5% of ₦3,200 = ₦160 < ₦250) + ₦0 delivery + ₦0 packaging
    expect(order.totalKobo).toBe(320_000 + 25_000);
    expect(order.deliveryFeeKobo).toBe(0);
    expect(order.packagingFeeKobo).toBe(0);
    expect(order.giver.note).toBe("Hope this makes your week gentler");

    const signed = sign({
      eventId: "evt_unique_1",
      type: "payment.succeeded",
      reference,
      amountKobo: order.totalKobo,
      providerPaymentId: "pay_1",
    });
    const headers = new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature });

    const [first, second] = await Promise.all([
      handlePaymentWebhook(signed.body, headers, deps),
      handlePaymentWebhook(signed.body, headers, deps),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(db.refundDues).toHaveLength(0);
    expect(db.reminderConsents).toHaveLength(1);
    expect(db.reminderConsents[0]?.email).toBe("tunde@example.com");

    const view = await getOrderView(reference, deps);
    expect(view?.status).toBe("paid");
    expect(view?.lines[0]?.status).toBe("gifted");
  });

  it("rejects invalid webhook signatures and keeps bachs provider fail-closed", async () => {
    const { deps, db, product1Id } = makeFixture();
    await holdItem("adaeze", "token_a", product1Id, deps);
    const { reference } = await createCheckout(
      "adaeze",
      "token_a",
      { anonymous: true, email: "anon@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );

    const bad = await handlePaymentWebhook(
      JSON.stringify({
        eventId: "evt_forged",
        type: "payment.succeeded",
        reference,
        amountKobo: 665_000,
        providerPaymentId: null,
      }),
      new Headers({ [FAKE_SIGNATURE_HEADER]: "deadbeef" }),
      deps,
    );
    expect(bad.status).toBe(401);
    expect(db.orders[0]?.status).toBe("pending");

    const bachs = createBachsPaymentProvider();
    expect(bachs.verifyWebhook("{}", new Headers()).ok).toBe(false);
    await expect(
      bachs.createCheckout({
        reference: "ref",
        amountKobo: 100_000,
        currency: "NGN",
        email: "a@b.com",
        description: "Test",
        returnUrl: "http://localhost:3000/order/ref",
        metadata: {},
      }),
    ).rejects.toBeInstanceOf(ProviderNotConfirmedError);
  });

  it("charges zero delivery and packaging fees under Care Credits pricing (5% service fee + ₦250 floor)", async () => {
    const { deps, db, product1Id, product2Id, sign } = makeFixture();

    // First giver buys item 1 (₦3,200 -> 5% = ₦160 -> floor ₦250, ₦0 delivery, ₦0 packaging).
    await holdItem("adaeze", "giver_1", product1Id, deps);
    const checkout1 = await createCheckout(
      "adaeze",
      "giver_1",
      { anonymous: true, email: "first@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const order1 = db.orders.find((o) => o.reference === checkout1.reference)!;
    expect(order1.deliveryFeeKobo).toBe(0);
    expect(order1.packagingFeeKobo).toBe(0);
    expect(order1.totalKobo).toBe(320_000 + 25_000);

    const signed1 = sign({
      eventId: "evt_g1",
      type: "payment.succeeded",
      reference: order1.reference,
      amountKobo: order1.totalKobo,
      providerPaymentId: "pay_g1",
    });
    await handlePaymentWebhook(
      signed1.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signed1.signature }),
      deps,
    );

    // Second giver visits the list and adds item 2 (₦6,500 -> 5% = ₦325).
    const page2 = await holdItem("adaeze", "giver_2", product2Id, deps);
    expect(page2.packagingOptions).toEqual([]);
    expect(page2.cart.deliveryIncluded).toBe(false);
    expect(page2.cart.deliveryFeeKobo).toBe(0);
    expect(page2.cart.packagingIncluded).toBe(false);
    expect(page2.cart.packagingFeeKobo).toBe(0);
    expect(page2.cart.totalKobo).toBe(650_000 + 32_500);

    const checkout2 = await createCheckout(
      "adaeze",
      "giver_2",
      {
        anonymous: false,
        giverName: "Bola",
        email: "bola@example.com",
        remindNextCycle: false,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const order2 = db.orders.find((o) => o.reference === checkout2.reference)!;
    expect(order2.deliveryFeeKobo).toBe(0);
    expect(order2.deliveryIncluded).toBe(false);
    expect(order2.packagingFeeKobo).toBe(0);
    expect(order2.packagingIncluded).toBe(false);
    expect(order2.totalKobo).toBe(682_500);
  });

  it("marks late payment as refund_due and lets the giver roll it to her next package", async () => {
    const { deps, db, setNow, product1Id, sign } = makeFixture();

    // Giver A holds item 1 and starts checkout (extends hold by 15 min to 10:15).
    await holdItem("adaeze", "giver_a", product1Id, deps);
    const checkoutA = await createCheckout(
      "adaeze",
      "giver_a",
      { anonymous: false, giverName: "Amaka", email: "amaka@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const orderA = db.orders.find((o) => o.reference === checkoutA.reference)!;

    // 20 minutes pass: hold expires. Giver B grabs item 1 and pays cleanly.
    setNow(new Date("2026-11-10T10:20:00.000Z"));
    await holdItem("adaeze", "giver_b", product1Id, deps);
    const checkoutB = await createCheckout(
      "adaeze",
      "giver_b",
      { anonymous: true, email: "b@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const orderB = db.orders.find((o) => o.reference === checkoutB.reference)!;
    const signedB = sign({
      eventId: "evt_b",
      type: "payment.succeeded",
      reference: orderB.reference,
      amountKobo: orderB.totalKobo,
      providerPaymentId: "pay_b",
    });
    await handlePaymentWebhook(
      signedB.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signedB.signature }),
      deps,
    );

    // Giver A's late webhook now arrives.
    const signedA = sign({
      eventId: "evt_a_late",
      type: "payment.succeeded",
      reference: orderA.reference,
      amountKobo: orderA.totalKobo,
      providerPaymentId: "pay_a",
    });
    await handlePaymentWebhook(
      signedA.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signedA.signature }),
      deps,
    );

    const viewBeforeRoll = await getOrderView(orderA.reference, deps);
    expect(viewBeforeRoll?.lines[0]?.status).toBe("refund_due");
    const itemDue = viewBeforeRoll?.refundDues.find(
      (d) => d.kind === "item_unavailable",
    );
    expect(itemDue).toBeDefined();
    expect(itemDue?.amountKobo).toBe(320_000 + 25_000);

    // Giver A chooses to roll the item into her next package.
    const rolled = await rollRefundDueToNextPackage(
      orderA.reference,
      itemDue!.id,
      deps,
    );
    expect(rolled).toEqual({ ok: true });

    const viewAfterRoll = await getOrderView(orderA.reference, deps);
    expect(viewAfterRoll?.lines[0]?.status).toBe("rolled");
    expect(
      viewAfterRoll?.refundDues.find((d) => d.id === itemDue!.id)?.status,
    ).toBe("rolled");
    // A second package for her next cycle now holds the gifted item.
    expect(db.packages.length).toBe(2);
    const nextPkg = db.packages[1]!;
    const nextSlot = db.giftItems.find(
      (i) =>
        i.packageId === nextPkg._id?.toHexString() &&
        i.productId === product1Id,
    );
    expect(nextSlot?.status).toBe("gifted");
  });

  it("places gifts paid after the cutoff automatically into her next package", async () => {
    const { deps, db, setNow, product1Id, sign } = makeFixture();

    // First cycle: lastPeriodStart 2026-11-01 + 28d = 2026-11-29.
    // Default giftingCutoffDaysBeforePeriod=2 -> cutoff is 2026-11-27.
    await holdItem("adaeze", "giver_cutoff", product1Id, deps);
    const checkout = await createCheckout(
      "adaeze",
      "giver_cutoff",
      { anonymous: true, email: "late@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const order = db.orders.find((o) => o.reference === checkout.reference)!;
    const originalPackageId = order.packageId;

    // Payment arrives after the 2-day cutoff date (Nov 28).
    setNow(new Date("2026-11-28T12:00:00.000Z"));
    const signed = sign({
      eventId: "evt_after_cutoff",
      type: "payment.succeeded",
      reference: order.reference,
      amountKobo: order.totalKobo,
      providerPaymentId: "pay_after_cutoff",
    });
    await handlePaymentWebhook(
      signed.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature }),
      deps,
    );

    const updatedOrder = db.orders.find((o) => o.reference === order.reference)!;
    expect(updatedOrder.packageId).not.toBe(originalPackageId);
    expect(updatedOrder.lines[0]?.packageId).toBe(updatedOrder.packageId);
    expect(updatedOrder.lines[0]?.status).toBe("gifted");

    // A fresh visitor after cutoff also gets nextPackageNotice: true.
    const nextVisit = await getGiftPage("adaeze", null, deps);
    expect(nextVisit.kind).toBe("found");
    if (nextVisit.kind === "found") {
      expect(nextVisit.data.nextPackageNotice).toBe(true);
    }
  });

  it("never leaks private data or unapproved header images, and rate limits public lookups", async () => {
    const { deps } = makeFixture({ headerStatus: "pending" });
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });

    const req1 = new Request("http://localhost:3000/api/gifts/adaeze", {
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    const res1 = await handleGetGiftPage("adaeze", req1, { deps, limiter });
    expect(res1.status).toBe(200);
    expect(res1.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    const body = await res1.json();
    expect(body.headerImageUrl).toBeNull();

    const serialized = JSON.stringify(body).toLowerCase();
    expect(serialized).not.toContain("admiralty");
    expect(serialized).not.toContain("blue gate");
    expect(serialized).not.toContain("2348031234567");
    expect(serialized).not.toContain("lastperiodstartdate");
    expect(serialized).not.toContain("cyclelengthdays");
    expect(serialized).not.toContain("period");

    // Second request allowed, third rate-limited (429).
    const res2 = await handleGetGiftPage("adaeze", req1, { deps, limiter });
    expect(res2.status).toBe(200);
    const res3 = await handleGetGiftPage("adaeze", req1, { deps, limiter });
    expect(res3.status).toBe(429);
    expect(res3.headers.get("Retry-After")).toBeTruthy();

    // Prices are always visible on the public page and in checkout.
    expect(body.items[0].priceKobo).toBe(320_000);
    expect(body.items[1].priceKobo).toBe(650_000);
  });

  it("stores payerType on orders and lets the checkout builder accept any set of unpaid items for owner self-buy", async () => {
    const { deps, db, product1Id, product2Id, sign } = makeFixture();

    // First, a giver buys item 1 (payerType: "giver").
    await holdItem("adaeze", "giver_token", product1Id, deps);
    const giverCheckout = await createCheckout(
      "adaeze",
      "giver_token",
      { anonymous: false, giverName: "Kemi", email: "kemi@example.com", remindNextCycle: false },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const giverOrder = db.orders.find((o) => o.reference === giverCheckout.reference)!;
    expect(giverOrder.payerType).toBe("giver");

    const signedGiver = sign({
      eventId: "evt_giver_1",
      type: "payment.succeeded",
      reference: giverOrder.reference,
      amountKobo: giverOrder.totalKobo,
      providerPaymentId: "pay_giver_1",
    });
    await handlePaymentWebhook(
      signedGiver.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signedGiver.signature }),
      deps,
    );

    // Trying to include already-gifted item 1 in owner self-buy rejects cleanly and does not hold item 2.
    await expect(
      createCheckoutForItems(
        {
          username: "adaeze",
          productIds: [product2Id, product1Id],
          payerType: "owner",
          email: "adaeze@example.com",
          returnOrigin: "http://localhost:3000",
        },
        deps,
      ),
    ).rejects.toMatchObject({ status: 409, code: "ITEM_UNAVAILABLE" });

    // Owner pays for her remaining unpaid item (item 2) directly through the shared checkout builder.
    const ownerCheckout = await createCheckoutForItems(
      {
        username: "adaeze",
        productIds: [product2Id],
        payerType: "owner",
        email: "adaeze@example.com",
        returnOrigin: "http://localhost:3000",
      },
      deps,
    );

    const ownerOrder = db.orders.find((o) => o.reference === ownerCheckout.reference)!;
    expect(ownerOrder.payerType).toBe("owner");
    expect(ownerOrder.deliveryIncluded).toBe(false);
    expect(ownerOrder.deliveryFeeKobo).toBe(0);
    expect(ownerOrder.totalKobo).toBe(650_000 + 32_500);
    expect(ownerOrder.reminderConsent).toBeNull();

    const signedOwner = sign({
      eventId: "evt_owner_1",
      type: "payment.succeeded",
      reference: ownerOrder.reference,
      amountKobo: ownerOrder.totalKobo,
      providerPaymentId: "pay_owner_1",
    });
    const outcome = await handlePaymentWebhook(
      signedOwner.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signedOwner.signature }),
      deps,
    );
    expect(outcome.status).toBe(200);

    const view = await getOrderView(ownerOrder.reference, deps);
    expect(view?.payerType).toBe("owner");
    expect(view?.status).toBe("paid");
    expect(view?.lines[0]?.status).toBe("gifted");
    expect(view?.packagingIncluded).toBe(false);
    expect(view?.packagingFeeKobo).toBe(0);
  });

  it("releases item holds cleanly on failed payments and settles concurrent checkouts with zero packaging or delivery fees", async () => {
    const { deps, db, product1Id, product2Id, sign } = makeFixture();

    await holdItem("adaeze", "tok_fail", product1Id, deps);
    const failedCheckout = await createCheckout(
      "adaeze",
      "tok_fail",
      {
        anonymous: true,
        email: "failed@example.com",
        remindNextCycle: false,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const failedOrder = db.orders.find(
      (o) => o.reference === failedCheckout.reference,
    )!;
    expect(failedOrder.packagingFeeKobo).toBe(0);
    expect(failedOrder.deliveryFeeKobo).toBe(0);
    expect(failedOrder.totalKobo).toBe(320_000 + 25_000);

    const signedFail = sign({
      eventId: "evt_fail_1",
      type: "payment.failed",
      reference: failedOrder.reference,
      amountKobo: failedOrder.totalKobo,
      providerPaymentId: null,
    });
    await handlePaymentWebhook(
      signedFail.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signedFail.signature }),
      deps,
    );

    // Failed payment releases the hold immediately so another contributor can pick the item.
    const afterFailPage = await getGiftPage("adaeze", null, deps);
    expect(afterFailPage.kind).toBe("found");
    if (afterFailPage.kind === "found") {
      expect(afterFailPage.data.items[0]?.state).toBe("available");
    }

    // Two concurrent contributors check out different items cleanly.
    await holdItem("adaeze", "tok_c1", product1Id, deps);
    await holdItem("adaeze", "tok_c2", product2Id, deps);

    const checkoutC1 = await createCheckout(
      "adaeze",
      "tok_c1",
      {
        anonymous: false,
        giverName: "Chidi",
        email: "chidi@example.com",
        remindNextCycle: false,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const checkoutC2 = await createCheckout(
      "adaeze",
      "tok_c2",
      {
        anonymous: false,
        giverName: "Dami",
        email: "dami@example.com",
        remindNextCycle: false,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );

    const orderC1 = db.orders.find((o) => o.reference === checkoutC1.reference)!;
    const orderC2 = db.orders.find((o) => o.reference === checkoutC2.reference)!;

    for (const [idx, ord] of [orderC1, orderC2].entries()) {
      const signed = sign({
        eventId: `evt_c_${idx + 1}`,
        type: "payment.succeeded",
        reference: ord.reference,
        amountKobo: ord.totalKobo,
        providerPaymentId: `pay_c_${idx + 1}`,
      });
      await handlePaymentWebhook(
        signed.body,
        new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature }),
        deps,
      );
    }

    const viewC1 = await getOrderView(orderC1.reference, deps);
    const viewC2 = await getOrderView(orderC2.reference, deps);
    expect(viewC1?.status).toBe("paid");
    expect(viewC2?.status).toBe("paid");
    expect(viewC1?.refundDues).toEqual([]);
    expect(viewC2?.refundDues).toEqual([]);
  });

  it("multiplies item prices by wishlist quantity and rolls over to next cycle when current cycle is filled", async () => {
    const { deps, db, product1Id, product2Id, sign } = makeFixture();
    const wl = db.wishlists.get("user-ada")!;
    wl.items = [
      { productId: product1Id, quantity: 5, addedAt: new Date("2026-11-10T10:00:00.000Z") },
      { productId: product2Id, quantity: 2, addedAt: new Date("2026-11-10T10:00:00.000Z") },
    ];

    const page = await getGiftPage("adaeze", null, deps);
    expect(page.kind).toBe("found");
    if (page.kind !== "found") return;
    expect(page.data.items[0]?.quantity).toBe(5);
    expect(page.data.items[0]?.unitPriceKobo).toBe(320_000);
    expect(page.data.items[0]?.priceKobo).toBe(1_600_000);
    expect(page.data.items[1]?.quantity).toBe(2);
    expect(page.data.items[1]?.unitPriceKobo).toBe(650_000);
    expect(page.data.items[1]?.priceKobo).toBe(1_300_000);

    // Hold both items and complete checkout
    await holdItem("adaeze", "tok_qty", product1Id, deps);
    const heldPage = await holdItem("adaeze", "tok_qty", product2Id, deps);
    expect(heldPage.cart.lines[0]?.name).toBe("5× Organic Cotton Pads");
    expect(heldPage.cart.lines[1]?.name).toBe("2× Warming Comfort Patch");
    expect(heldPage.cart.itemsSubtotalKobo).toBe(2_900_000);

    const checkout = await createCheckout(
      "adaeze",
      "tok_qty",
      {
        anonymous: false,
        giverName: "Tunde",
        email: "tunde@example.com",
        remindNextCycle: false,
      },
      { returnOrigin: "http://localhost:3000" },
      deps,
    );
    const order = db.orders.find((o) => o.reference === checkout.reference)!;
    expect(order.lines[0]?.quantity).toBe(5);
    expect(order.lines[0]?.name).toBe("5× Organic Cotton Pads");
    expect(order.lines[1]?.quantity).toBe(2);
    expect(order.itemsSubtotalKobo).toBe(2_900_000);

    const signed = sign({
      eventId: "evt_qty_paid",
      type: "payment.succeeded",
      reference: order.reference,
      amountKobo: order.totalKobo,
      providerPaymentId: "pay_qty_1",
    });
    await handlePaymentWebhook(
      signed.body,
      new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature }),
      deps,
    );

    // Now current cycle is 100% filled: a new visitor automatically rolls over to the next cycle
    const afterFilled = await getGiftPage("adaeze", null, deps);
    expect(afterFilled.kind).toBe("found");
    if (afterFilled.kind === "found") {
      expect(afterFilled.data.nextPackageNotice).toBe(true);
      expect(afterFilled.data.rolloverReason).toBe("cycle_filled");
      expect(afterFilled.data.items.every((item) => item.state === "available")).toBe(true);
    }
  });
});
