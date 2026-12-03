import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  createInMemoryStoreCreditStore,
  getBalanceKobo,
  recordPaymentCredit,
} from "@/lib/credits/ledger";
import type {
  CarePassDocument,
  PackageDocument,
  RecipientProfileDocument,
  StoreProductDocument,
} from "@/lib/db/collections";
import { createMemoryGiftStore } from "@/lib/gifting/in-memory";
import {
  createMetaWhatsAppSender,
  normalizeWhatsAppDigits,
  WHATSAPP_TEMPLATES,
  type WhatsAppAlertPayload,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { LEGACY_FEE_SETTINGS } from "@/lib/settings/test-fixtures";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { buildBasket } from "@/lib/lists/test-fixtures";
import { escalateUnclaimedDeliveries, type DeliveryAlertsRepo } from "./alerts";
import { createMemoryPersonalShopperRepository } from "./in-memory";
import {
  advancePersonalShopperOrderStatus,
  attachTillRedemptionToDelivery,
  claimPersonalShopperOrder,
  createPersonalShopperOrderOnSettlement,
  getPartnerDeliveryAlerts,
  getRecipientActionsOverview,
  initiatePersonalShopperDispatch,
  simpleDeliveryStatus,
  listPartnerDeliveriesForStore,
  PersonalShopperError,
  quoteListDelivery,
} from "./service";

const STORE = { lat: 9.0765, lng: 7.4828 };

function fixture() {
  let now = new Date("2026-11-28T10:00:00.000Z");
  const store = buildActiveStore({
    name: "H-Medix",
    branchName: "Wuse II",
    ...STORE,
    managerEmail: "manager@hmedix.example",
    staffEmails: ["manager@hmedix.example", "concierge@hmedix.example"],
  });
  const storeId = store._id!.toHexString();
  const pkgId = new ObjectId();
  const pkg: PackageDocument = {
    _id: pkgId,
    userId: "user-zara",
    cycleStartDate: "2026-11-29",
    shipDate: "2026-11-28",
    giftingCutoffDate: "2026-11-27",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    status: "locked",
    fulfilmentStatus: "open",
    totalValueKobo: 450_000,
    createdAt: now,
    updatedAt: now,
  };
  const product: StoreProductDocument = {
    _id: new ObjectId(),
    storeId,
    categoryId: "cat",
    name: "Pads",
    description: "",
    brandName: "Always",
    photoUrl: "",
    priceKobo: 450_000,
    approvalStatus: "approved",
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  const profile: RecipientProfileDocument = {
    userId: "user-zara",
    name: "Zara Bello",
    phone: "+2348098765432",
    whatsappPhone: "+2348098765432",
    whatsappVerified: true,
    username: "zara",
    usernameNormalized: "zara",
    usernameChangedAt: null,
    restockDate: "2026-11-29",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    address: { street: "14 3rd Avenue", area: "Maitama" },
    location: {
      formattedAddress: "14 3rd Avenue, Maitama, Abuja",
      area: "Maitama",
      city: "Abuja",
      citySlug: "abuja",
      countryCode: "NG",
      lat: 9.1125, // ~4 km
      lng: STORE.lng,
    },
    waitlistedCity: null,
    headerImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const basket = buildBasket({
    recipientId: "user-zara",
    storeId,
    storeName: "H-Medix (Wuse II)",
  });
  const basketId = basket._id!.toHexString();
  const { db } = createMemoryGiftStore({
    profiles: [profile],
    stores: [store],
    baskets: [basket],
    packages: [pkg],
    wishlists: new Map([
      [
        "user-zara",
        {
          userId: "user-zara",
          items: [
            {
              basketId,
              productId: product._id!.toHexString(),
              storeId,
              addedAt: now,
            },
          ],
          updatedAt: now,
        },
      ],
    ]),
  });
  const repo = createMemoryPersonalShopperRepository(db, [product]);
  const ledger = createInMemoryStoreCreditStore();

  const sentWhatsApps: WhatsAppAlertPayload[] = [];
  const sentEmails: Array<{ to: string; subject: string }> = [];
  const whatsapp: WhatsAppSender = {
    async send(p) {
      sentWhatsApps.push(p);
      return {
        sent: true,
        provider: "meta_cloud_api",
        messageId: "wamid.test",
      };
    },
  };
  const emailSender = {
    async sendEmail(p: { to: string; subject: string; text: string }) {
      sentEmails.push({ to: p.to, subject: p.subject });
      return true;
    },
  };
  const alertsRepo: DeliveryAlertsRepo = {
    async markAlertSent(orderId, channels, at) {
      const o = repo.orders.find((x) => x._id?.toHexString() === orderId);
      if (!o || o.alertSentAt) return false;
      Object.assign(o, { alertSentAt: at, alertChannels: channels });
      return true;
    },
    async listUnclaimedForEscalation(cutoff) {
      return repo.orders.filter(
        (o) =>
          o.status === "open" &&
          !o.escalatedAt &&
          (o.dispatchedAt ?? o.createdAt) <= cutoff,
      );
    },
    async markEscalatedAtomically(orderId, at) {
      const o = repo.orders.find(
        (x) =>
          x._id?.toHexString() === orderId &&
          x.status === "open" &&
          !x.escalatedAt,
      );
      if (!o) return false;
      o.escalatedAt = at;
      return true;
    },
    async findPartnerStoreById(id) {
      return id === storeId ? store : null;
    },
  };
  const passes: CarePassDocument[] = [];
  const carePassRepo = {
    async findPassByUserId(userId: string) {
      return passes.find((p) => p.userId === userId) ?? null;
    },
    async findPassByCode(code: string) {
      return passes.find((p) => p.code === code) ?? null;
    },
    async insertPass(doc: CarePassDocument) {
      const inserted = { ...doc, _id: new ObjectId() };
      passes.push(inserted);
      return inserted;
    },
  };
  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () =>
        Object.entries(LEGACY_FEE_SETTINGS).map(([key, value]) => ({
          key,
          value,
        })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };
  const clock = () => now;
  const creditsDeps = { store: ledger, now: clock };
  const alertDeps = {
    repo: alertsRepo,
    whatsapp,
    emailSender,
    rootAdminEmails: new Set(["founder@gumdrup.com"]),
    appOrigin: "https://gumdrup.com",
    now: clock,
  };
  const deps = {
    repo,
    settingsDeps,
    creditsDeps,
    alertDeps,
    carePassDeps: { repo: carePassRepo as never, now: clock },
    now: clock,
  };

  return {
    store,
    storeId,
    pkgId: pkgId.toHexString(),
    repo,
    ledger,
    deps,
    alertDeps,
    sentWhatsApps,
    sentEmails,
    advanceMs: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    async paidOrder() {
      // A paid gift with goods + delivery lines: ₦4,500 goods, ₦1,000 concierge (floor), ₦3,000 delivery (4 km).
      await recordPaymentCredit(
        {
          recipientId: "user-zara",
          storeId,
          cycleId: pkgId.toHexString(),
          kind: "goods",
          amountKobo: 450_000,
          orderId: "ord-1",
        },
        creditsDeps,
      );
      await recordPaymentCredit(
        {
          recipientId: "user-zara",
          storeId,
          cycleId: pkgId.toHexString(),
          kind: "delivery",
          // Store's concierge share ₦750 + delivery ₦3,000, as settlement credits it.
          amountKobo: 375_000,
          orderId: "ord-1",
        },
        creditsDeps,
      );
      const created = await createPersonalShopperOrderOnSettlement(
        {
          packageId: pkgId.toHexString(),
          basketId,
          basketName: "Period care",
          cycleStartDate: "2026-11-29",
          ownerUserId: "user-zara",
          storeId,
          paidOrderReference: "ord-1",
          payerType: "giver",
          conciergeFeeKobo: 100_000,
          storeConciergeShareKobo: 75_000,
          quotedDeliveryCostKobo: 300_000,
        },
        deps,
      );
      return created.order!;
    },
    delivery: () =>
      getBalanceKobo(
        { recipientId: "user-zara", storeId, kind: "delivery" },
        creditsDeps,
      ),
  };
}

describe("Personal Shopper pricing and eligibility", () => {
  it("quotes 5% concierge (clamped) and ₦1,500 + ₦500 per started 1.5 km delivery", () => {
    const store = buildActiveStore(STORE);
    // 5% of a ₦40,000 list = ₦2,000 concierge: ₦1,500 (75%) to the store.
    const quote = quoteListDelivery({
      settings: LEGACY_FEE_SETTINGS,
      store,
      recipientLocation: { lat: 9.1125, lng: STORE.lng },
      listTotalKobo: 4_000_000,
    });
    expect(quote).toMatchObject({
      eligible: true,
      distanceKm: 4,
      conciergeFeeKobo: 200_000,
      conciergeStoreShareKobo: 150_000,
      deliveryCostKobo: 300_000,
    });
  });

  it("is unavailable without a store, a location, her shopper switch, or within range", () => {
    const store = buildActiveStore(STORE);
    const around = { lat: 9.1125, lng: STORE.lng };
    expect(
      quoteListDelivery({
        settings: LEGACY_FEE_SETTINGS,
        store: null,
        recipientLocation: around,
        listTotalKobo: 1,
      }).reason,
    ).toBe("no_store");
    expect(
      quoteListDelivery({
        settings: LEGACY_FEE_SETTINGS,
        store,
        recipientLocation: null,
        listTotalKobo: 1,
      }).reason,
    ).toBe("no_location");
    expect(
      quoteListDelivery({
        settings: LEGACY_FEE_SETTINGS,
        store,
        recipientLocation: around,
        listTotalKobo: 1,
        allowShopper: false,
      }).reason,
    ).toBe("shopper_off");
    // Every store handles deliveries now: a delivery-only store still quotes.
    expect(
      quoteListDelivery({
        settings: LEGACY_FEE_SETTINGS,
        store: { ...store, acceptsWalkIns: false },
        recipientLocation: around,
        listTotalKobo: 1,
      }).reason,
    ).toBe("eligible");
    expect(
      quoteListDelivery({
        settings: LEGACY_FEE_SETTINGS,
        store,
        recipientLocation: { lat: 9.2, lng: STORE.lng },
        listTotalKobo: 1,
      }).reason,
    ).toBe("out_of_delivery_range");
  });
});

describe("WhatsApp alerts", () => {
  it("normalizes Nigerian numbers and sends Meta WhatsApp Cloud API template payloads", async () => {
    expect(normalizeWhatsAppDigits("+234 801 234 5678")).toBe("2348012345678");
    expect(normalizeWhatsAppDigits("08012345678")).toBe("2348012345678");
    const unconfigured = createMetaWhatsAppSender({ config: null });
    expect(
      await unconfigured.send({ toPhone: "08012345678", bodyText: "Test" }),
    ).toEqual({
      sent: false,
      provider: "meta_cloud_api",
      reason: "not_configured",
    });
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const sender = createMetaWhatsAppSender({
      config: {
        accessToken: "t",
        phoneNumberId: "10987654321",
        apiVersion: "v21.0",
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({ messages: [{ id: "wamid.abc123" }] }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    const res = await sender.send({
      toPhone: "+234 801 111 2222",
      templateName: WHATSAPP_TEMPLATES.newDelivery,
      templateLang: "en",
      bodyText: "Fallback",
      templateParams: [
        "H-Medix (Wuse II)",
        "Gwarinpa",
        "₦10,500",
        "https://gumdrup.com/partner/deliveries",
      ],
    });
    expect(res).toEqual({
      sent: true,
      provider: "meta_cloud_api",
      messageId: "wamid.abc123",
    });
    expect(calls[0]?.url).toBe(
      "https://graph.facebook.com/v21.0/10987654321/messages",
    );
    expect(JSON.parse(String(calls[0]?.init?.body)).to).toBe("2348011112222");
  });
});

describe("Personal Shopper partner workflow", () => {
  it("waits for her, dispatches with alerts, hides private data until claimed, escalates once, and moves through statuses", async () => {
    const f = fixture();
    const order = await f.paidOrder();
    expect(order.status).toBe("awaiting_recipient");
    expect((await listPartnerDeliveriesForStore(f.storeId, f.deps)).deliveries).toHaveLength(0);

    const orderId = order._id!.toHexString();
    const dispatched = await initiatePersonalShopperDispatch(
      "user-zara",
      { orderId },
      f.deps,
    );
    expect(dispatched.status).toBe("dispatched");
    expect(f.sentWhatsApps.length).toBeGreaterThan(0);
    // ₦3,750 delivery credit spent: ₦750 store concierge share + ₦3,000 delivery; nothing left over.
    expect(await f.delivery()).toBe(0);

    const poll = await getPartnerDeliveryAlerts(f.storeId, f.deps);
    expect(poll.unclaimedCount).toBe(1);
    // Store earns 75% concierge + 100% delivery.
    expect(poll.unclaimedOrders[0]!.storeShareKobo).toBe(75_000 + 300_000);

    const before = (await listPartnerDeliveriesForStore(f.storeId, f.deps)).deliveries;
    expect(before[0]?.recipientPhone).toBeNull();
    expect(before[0]?.deliveryAddress).toBeNull();

    f.advanceMs(25 * 60 * 1000);
    expect(await escalateUnclaimedDeliveries(f.alertDeps)).toEqual({
      checkedCount: 1,
      escalatedCount: 1,
    });
    expect(await escalateUnclaimedDeliveries(f.alertDeps)).toEqual({
      checkedCount: 0,
      escalatedCount: 0,
    });

    const claimed = await claimPersonalShopperOrder(
      orderId,
      f.storeId,
      "concierge@hmedix.example",
      f.deps,
    );
    expect(claimed).toMatchObject({
      status: "claimed",
      recipientPhone: "+2348098765432",
      availableCreditsKobo: 450_000,
    });
    expect(claimed.deliveryAddress).toBe("14 3rd Avenue, Maitama, Abuja");
    await expect(
      claimPersonalShopperOrder(
        orderId,
        f.storeId,
        "manager@hmedix.example",
        f.deps,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: "ALREADY_CLAIMED",
    } satisfies Partial<PersonalShopperError>);

    await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "shopping" },
      f.storeId,
      f.deps,
    );
    const linked = await attachTillRedemptionToDelivery(
      { orderId, redemptionId: "r-1", tillAmountKobo: 450_000 },
      f.storeId,
      f.deps,
    );
    expect(linked.redemptionId).toBe("r-1");
    await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "out_for_delivery" },
      f.storeId,
      f.deps,
    );
    const delivered = await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "delivered" },
      f.storeId,
      f.deps,
    );
    expect(delivered.status).toBe("delivered");
    expect(delivered).not.toHaveProperty("payoutId");
  });

  it("if she picks up instead, nothing is charged and delivery credit stays on her balance", async () => {
    const f = fixture();
    await f.paidOrder();
    const overview = await getRecipientActionsOverview("user-zara", f.deps);
    expect(overview.canWalkInRedeem).toBe(true);
    expect(overview.personalShopperOrders[0]?.deliveryCreditKobo).toBe(375_000);
    expect(f.ledger.entries.filter((e) => e.type === "debit")).toHaveLength(0);
  });

  it("dispatch records a tracking link and note, and she sees Paid -> Dispatched -> Delivered", async () => {
    const f = fixture();
    const order = await f.paidOrder();
    const orderId = order._id!.toHexString();
    await initiatePersonalShopperDispatch("user-zara", { orderId }, f.deps);
    let mine = (await getRecipientActionsOverview("user-zara", f.deps)).personalShopperOrders[0]!;
    expect(mine.simpleStatus).toBe("paid");

    await claimPersonalShopperOrder(orderId, f.storeId, "concierge@hmedix.example", f.deps);
    await expect(
      advancePersonalShopperOrderStatus(
        { orderId, nextStatus: "out_for_delivery", trackingUrl: "javascript:alert(1)" },
        f.storeId,
        f.deps,
      ),
    ).rejects.toThrow();
    const sent = await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "out_for_delivery", trackingUrl: "https://bolt.eu/track/abc", trackingNote: "Rider Musa, white Corolla" },
      f.storeId,
      f.deps,
    );
    expect(sent).toMatchObject({ trackingUrl: "https://bolt.eu/track/abc", trackingNote: "Rider Musa, white Corolla" });
    mine = (await getRecipientActionsOverview("user-zara", f.deps)).personalShopperOrders[0]!;
    expect(mine).toMatchObject({ simpleStatus: "dispatched", trackingUrl: "https://bolt.eu/track/abc" });
  });

  it("maps every store step to the simple status", () => {
    expect(simpleDeliveryStatus("awaiting_recipient")).toBe("paid");
    expect(simpleDeliveryStatus("open")).toBe("paid");
    expect(simpleDeliveryStatus("claimed")).toBe("paid");
    expect(simpleDeliveryStatus("shopping")).toBe("paid");
    expect(simpleDeliveryStatus("out_for_delivery")).toBe("dispatched");
    expect(simpleDeliveryStatus("delivered")).toBe("delivered");
  });

  it("computes cycleReady per basket and canCloseEarlyAndDeliver per store, and unlocks past giftingCutoffDate", async () => {
    const f = fixture();
    const storeB = buildActiveStore({ ...STORE, _id: new ObjectId(), name: "HealthPlus", branchName: "Maitama" });
    const storeBId = storeB._id!.toHexString();
    const basketAId = new ObjectId();
    const basketBId = new ObjectId();

    // Reconfigure package as still collecting before cutoff, with two baskets:
    // Basket A (Store A): 1/1 item funded (100% full) + goods credit at Store A.
    // Basket B (Store B): 0/1 items funded + ₦0 goods credit at Store B.
    const pkg = (await f.repo.findActivePackageByUserId("user-zara"))!;
    // Mutate the underlying db collections via fixture repo helper: create a dedicated multi-basket fixture.
    expect(pkg).toBeTruthy();

    // Add Store B and both baskets via a clean MemoryGiftDb setup.
    const { db } = createMemoryGiftStore();
    db.stores.push(f.store, storeB);
    const pId = new ObjectId();
    const now = new Date("2026-11-20T10:00:00.000Z");
    db.profiles.push((await f.repo.findProfileByUserId("user-zara"))!);
    db.packages.push({
      _id: pId,
      userId: "user-zara",
      cycleStartDate: "2026-11-29",
      shipDate: "2026-11-27",
      giftingCutoffDate: "2026-11-27",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Gwarinpa",
      status: "open",
      fulfilmentStatus: "collecting",
      totalValueKobo: 500_000,
      createdAt: now,
      updatedAt: now,
    });
    db.baskets.push(
      buildBasket({
        _id: basketAId,
        recipientId: "user-zara",
        name: "Skincare",
        priority: 1,
        storeId: f.storeId,
        storeName: "H-Medix (Wuse II)",
        allowShopper: true,
      }),
      buildBasket({
        _id: basketBId,
        recipientId: "user-zara",
        name: "Haircare",
        priority: 2,
        storeId: storeBId,
        storeName: "HealthPlus (Maitama)",
        allowShopper: true,
      }),
    );
    db.wishlists.set("user-zara", {
      userId: "user-zara",
      items: [
        { basketId: basketAId.toHexString(), productId: "p-a1", storeId: f.storeId, storeName: "H-Medix (Wuse II)", addedAt: now },
        { basketId: basketBId.toHexString(), productId: "p-b1", storeId: storeBId, storeName: "HealthPlus (Maitama)", addedAt: now },
      ],
      updatedAt: now,
    });
    db.giftItems.push({
      packageId: pId.toHexString(),
      productId: "p-a1",
      status: "gifted",
      amountKobo: 400_000,
      orderId: "ord-a",
      createdAt: now,
      updatedAt: now,
    } as never);

    const { createMemoryPersonalShopperRepository } = await import("./in-memory");
    const repo = createMemoryPersonalShopperRepository(db);
    const ledger = createInMemoryStoreCreditStore();
    let clockNow = now;
    const creditsDeps = { store: ledger, now: () => clockNow };
    const deps = { ...f.deps, repo, creditsDeps, now: () => clockNow };

    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: f.storeId, cycleId: pId.toHexString(), kind: "goods", amountKobo: 400_000, orderId: "ord-a" },
      creditsDeps,
    );
    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: f.storeId, cycleId: pId.toHexString(), kind: "delivery", amountKobo: 375_000, orderId: "ord-a" },
      creditsDeps,
    );
    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: storeBId, cycleId: pId.toHexString(), kind: "delivery", amountKobo: 375_000, orderId: "ord-b" },
      creditsDeps,
    );

    const orderA = (
      await createPersonalShopperOrderOnSettlement(
        {
          packageId: pId.toHexString(),
          basketId: basketAId.toHexString(),
          basketName: "Skincare",
          cycleStartDate: "2026-11-29",
          ownerUserId: "user-zara",
          storeId: f.storeId,
          paidOrderReference: "ref-a",
          payerType: "giver",
          conciergeFeeKobo: 100_000,
          storeConciergeShareKobo: 75_000,
          quotedDeliveryCostKobo: 300_000,
        },
        deps,
      )
    ).order!;
    await createPersonalShopperOrderOnSettlement(
      {
        packageId: pId.toHexString(),
        basketId: basketBId.toHexString(),
        basketName: "Haircare",
        cycleStartDate: "2026-11-29",
        ownerUserId: "user-zara",
        storeId: storeBId,
        paidOrderReference: "ref-b",
        payerType: "owner",
        conciergeFeeKobo: 100_000,
        storeConciergeShareKobo: 75_000,
        quotedDeliveryCostKobo: 300_000,
      },
      deps,
    );

    const overview = await getRecipientActionsOverview("user-zara", deps);
    const dtoA = overview.personalShopperOrders.find((o) => o.basketId === basketAId.toHexString())!;
    const dtoB = overview.personalShopperOrders.find((o) => o.basketId === basketBId.toHexString())!;

    // Basket A is 100% full -> ready immediately without closing early!
    expect(dtoA).toMatchObject({
      cycleReady: true,
      canInitiateDelivery: true,
      canCloseEarlyAndDeliver: false,
      basketGiftedItemCount: 1,
      basketListedItemCount: 1,
    });
    // Basket B has ₦0 goods credit at Store B -> cannot close early even though Store A has credit!
    expect(dtoB).toMatchObject({
      cycleReady: false,
      canInitiateDelivery: false,
      canCloseEarlyAndDeliver: false,
      goodsCreditKobo: 0,
      deliveryCreditKobo: 375_000,
    });

    // Dispatching Basket A succeeds without closeCycleEarly even while Basket B is unfilled.
    const dispatched = await initiatePersonalShopperDispatch(
      "user-zara",
      { orderId: orderA._id!.toHexString() },
      deps,
    );
    expect(dispatched.status).toBe("dispatched");

    // Advance past giftingCutoffDate (2026-11-27) WITHOUT cron updating fulfilmentStatus -> cycleReady flips true!
    clockNow = new Date("2026-11-28T10:00:00.000Z");
    const afterCutoff = await getRecipientActionsOverview("user-zara", deps);
    expect(afterCutoff.cycleReady).toBe(true);
    expect(afterCutoff.personalShopperOrders.find((o) => o.basketId === basketBId.toHexString())?.cycleReady).toBe(true);

    // Pausing Store B flags storeInactive, surfaces inactiveCreditStores, and blocks dispatch with STORE_INACTIVE.
    storeB.active = false;
    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: storeBId, cycleId: pId.toHexString(), kind: "goods", amountKobo: 200_000, orderId: "ord-b-goods" },
      creditsDeps,
    );
    const withPaused = await getRecipientActionsOverview("user-zara", deps);
    const pausedB = withPaused.personalShopperOrders.find((o) => o.basketId === basketBId.toHexString())!;
    expect(pausedB.storeInactive).toBe(true);
    expect(pausedB.canInitiateDelivery).toBe(false);
    expect(withPaused.inactiveCreditStores).toEqual([
      {
        storeId: storeBId,
        storeName: "HealthPlus (Maitama)",
        goodsKobo: 200_000,
        deliveryKobo: 375_000,
      },
    ]);
    await expect(
      initiatePersonalShopperDispatch("user-zara", { orderId: pausedB.id }, deps),
    ).rejects.toMatchObject({ status: 409, code: "STORE_INACTIVE" });
  });

  it("reuses unused rolled-over delivery credit so Personal Shopper is alreadyCovered and materializes on Actions", async () => {
    const f = fixture();
    // Seed goods + rolled-over delivery credit at Store A with NO Personal Shopper order created for this cycle.
    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: f.storeId, cycleId: f.pkgId, kind: "goods", amountKobo: 450_000, orderId: "ord-g" },
      f.deps.creditsDeps,
    );
    await recordPaymentCredit(
      { recipientId: "user-zara", storeId: f.storeId, cycleId: "older-cycle", kind: "delivery", amountKobo: 500_000, orderId: "ord-d-old" },
      f.deps.creditsDeps,
    );

    const { buildPersonalShopperSummary } = await import("./service");
    const { summary } = buildPersonalShopperSummary({
      settings: LEGACY_FEE_SETTINGS,
      store: f.store,
      recipientLocation: { lat: 9.1125, lng: STORE.lng },
      listTotalKobo: 450_000,
      existingDeliveryCreditKobo: 500_000,
    });
    expect(summary.alreadyCovered).toBe(true);
    expect(summary.eligible).toBe(false);

    // Loading Actions auto-materializes an awaiting_recipient order backed by her rolled-over delivery credit.
    const overview = await getRecipientActionsOverview("user-zara", f.deps);
    expect(overview.personalShopperOrders).toHaveLength(1);
    expect(overview.personalShopperOrders[0]).toMatchObject({
      status: "awaiting_recipient",
      canInitiateDelivery: true,
      deliveryCreditKobo: 500_000,
    });
  });
});
