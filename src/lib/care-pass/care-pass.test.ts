import { ObjectId } from "mongodb";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  BasketDocument,
  CarePassDocument,
  CarePassRedemptionDocument,
  GiftItemDocument,
  PackageDocument,
  PersonalShopperOrderDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import { createMemoryBasketClosureStore } from "@/lib/cycle/basket-closure";
import {
  createInMemoryStoreCreditStore,
  getBalanceKobo,
  recordPaymentCredit,
} from "@/lib/credits/ledger";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { buildBasket } from "@/lib/lists/test-fixtures";
import { generateQrMatrix } from "./qr";
import {
  buildCarePassQrUrl,
  cancelRedemptionByRecipient,
  CarePassError,
  getActiveRequestForRecipient,
  getCarePassSummaryForOwner,
  getOrCreateCarePass,
  initiateRedemptionRequest,
  isBlockingPersonalShopperOrder,
  lookupPassForCashier,
  signCarePassQrPayload,
  verifyRedemptionPin,
  type CarePassRepository,
} from "./service";

beforeAll(() => {
  if (!process.env.FIELD_ENCRYPTION_KEY) {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  }
});

function createCarePassFixture() {
  let currentNow = new Date("2026-11-20T10:00:00.000Z");
  const pkgId = new ObjectId();
  const storeAId = new ObjectId();
  const storeBId = new ObjectId();

  const stores = [
    buildActiveStore({ _id: storeAId, name: "H-Medix", branchName: "Wuse II", lat: 9.0765, lng: 7.4793 }),
    buildActiveStore({ _id: storeBId, name: "HealthPlus", branchName: "Gwarinpa", lat: 9.1092, lng: 7.4042 }),
  ];

  const profile: RecipientProfileDocument = {
    userId: "user-ada",
    name: "Ada Okonkwo",
    phone: "+2348031234567",
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    restockDate: "2026-11-29",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse II",
    address: { street: "10 Aminu Kano", area: "Wuse II" },
    waitlistedCity: null,
    headerImage: null,
    createdAt: currentNow,
    updatedAt: currentNow,
  };

  // Curated exclusively at Store A (H-Medix Wuse II)
  const wishlist: WishlistDocument = {
    userId: "user-ada",
    items: [
      {
        basketId: "basket-1",
        productId: "prod-1",
        storeId: storeAId.toHexString(),
        storeName: "H-Medix (Wuse II)",
        addedAt: currentNow,
      },
    ],
    updatedAt: currentNow,
  };

  const packages: PackageDocument[] = [
    {
      _id: pkgId,
      userId: "user-ada",
      cycleStartDate: "2026-11-29",
      shipDate: "2026-11-25",
      giftingCutoffDate: "2026-11-27",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      status: "open",
      totalValueKobo: 1_000_000,
      createdAt: currentNow,
      updatedAt: currentNow,
    },
  ];

  const passes: CarePassDocument[] = [];
  const redemptions: CarePassRedemptionDocument[] = [];
  const psOrders: PersonalShopperOrderDocument[] = [];
  const creditsStore = createInMemoryStoreCreditStore();

  const repo: CarePassRepository = {
    async findPassByUserId(userId) {
      return passes.find((p) => p.userId === userId) ?? null;
    },
    async findPassByCode(code) {
      return passes.find((p) => p.code === code) ?? null;
    },
    async insertPass(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      passes.push(inserted);
      return inserted;
    },
    async findProfileByUserId(userId) {
      return userId === profile.userId ? profile : null;
    },
    async findWishlistByUserId(userId) {
      return userId === wishlist.userId ? wishlist : null;
    },
    async findActivePackageForUser(userId) {
      return packages.find((p) => p.userId === userId) ?? null;
    },
    async findPartnerStoreById(storeId) {
      return stores.find((s) => s._id?.toHexString() === storeId) ?? null;
    },
    async findBlockingPersonalShopperOrder(ownerUserId, storeId) {
      return (
        psOrders.find(
          (o) =>
            o.ownerUserId === ownerUserId &&
            o.storeId === storeId &&
            isBlockingPersonalShopperOrder(o),
        ) ?? null
      );
    },
    async listBlockingPersonalShopperStoreIds(ownerUserId) {
      return Array.from(
        new Set(
          psOrders
            .filter((o) => o.ownerUserId === ownerUserId && isBlockingPersonalShopperOrder(o))
            .map((o) => o.storeId),
        ),
      );
    },
    async insertRedemption(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      redemptions.push(inserted);
      return inserted;
    },
    async findRedemptionById(id) {
      return redemptions.find((r) => r._id?.toHexString() === id) ?? null;
    },
    async findLatestRedemptionForOwner(ownerUserId) {
      const list = redemptions
        .map((r, index) => ({ r, index }))
        .filter(({ r }) => r.ownerUserId === ownerUserId)
        .sort(
          (a, b) =>
            b.r.createdAt.getTime() - a.r.createdAt.getTime() ||
            b.index - a.index,
        );
      return list[0]?.r ?? null;
    },
    async expireOtherPendingForOwner(ownerUserId, now) {
      for (const r of redemptions) {
        if (
          r.ownerUserId === ownerUserId &&
          (r.status === "awaiting_pin" || r.status === "insufficient_credits")
        ) {
          r.status = "expired";
          r.pinCode = null;
          r.updatedAt = now;
        }
      }
    },
    async markExpired(id, now) {
      const found = redemptions.find((r) => r._id?.toHexString() === id);
      if (found) {
        found.status = "expired";
        found.pinCode = null;
        found.updatedAt = now;
      }
    },
    async cancelByOwner(id, ownerUserId, now) {
      const found = redemptions.find(
        (r) =>
          r._id?.toHexString() === id &&
          r.ownerUserId === ownerUserId &&
          (r.status === "awaiting_pin" || r.status === "insufficient_credits"),
      );
      if (!found) return false;
      found.status = "cancelled";
      found.pinCode = null;
      found.updatedAt = now;
      return true;
    },
    async incrementWrongAttempt(id, nextAttempts, locked, now) {
      const found = redemptions.find((r) => r._id?.toHexString() === id);
      if (!found) return;
      found.attempts = nextAttempts;
      if (locked) {
        found.status = "locked";
        found.pinCode = null;
      }
      found.updatedAt = now;
    },
    async completeAtomically({ id, storeId, receiptCode, now }) {
      const found = redemptions.find(
        (r) =>
          r._id?.toHexString() === id &&
          r.storeId === storeId &&
          r.status === "awaiting_pin" &&
          r.expiresAt.getTime() > now.getTime(),
      );
      if (!found) return null;
      found.status = "completed";
      found.pinCode = null;
      found.receiptCode = receiptCode;
      found.completedAt = now;
      found.updatedAt = now;
      return found;
    },
  };

  return {
    pkgId: pkgId.toHexString(),
    storeAId: storeAId.toHexString(),
    storeBId: storeBId.toHexString(),
    repo,
    stores,
    packages,
    psOrders,
    creditsStore,
    redemptions,
    now: () => currentNow,
    advanceMs: (ms: number) => {
      currentNow = new Date(currentNow.getTime() + ms);
    },
  };
}

describe("Phase 4: Universal Care Pass, 4-digit rotating PIN, cross-store notice & 100% store payouts", () => {
  it("generates a valid QR matrix for actionable URLs and verifies signed QR URL + raw token + 6-char lookup without leaking PII or balance", async () => {
    const f = createCarePassFixture();
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });
    const rawToken = signCarePassQrPayload(pass.code, pass.tokenSecret);
    const qrUrl = buildCarePassQrUrl(pass.code, pass.tokenSecret, "https://store.gumdrup.com");

    expect(qrUrl).toBe(`https://store.gumdrup.com/?pass=${rawToken}`);
    // QR codes printed before the store app still scan (gumdrup.com/partner redirects).
    const legacy = await lookupPassForCashier(`https://gumdrup.com/partner?pass=${rawToken}`, { repo: f.repo });
    expect(legacy.passCode).toBe(pass.code);

    // Verify Versions 1-6 QR generation including longer preview URLs
    const matrix = generateQrMatrix(qrUrl);
    expect(matrix.length).toBeGreaterThanOrEqual(33);
    expect(matrix.length).toBe(matrix[0]?.length);
    // Dark module (size - 8, 8) is always set per ISO/IEC 18004
    expect(matrix[matrix.length - 8]?.[8]).toBe(true);

    const longPreviewUrl = buildCarePassQrUrl(
      pass.code,
      pass.tokenSecret,
      "https://gumdrup-care-git-main-preview.vercel.app",
    );
    const longMatrix = generateQrMatrix(longPreviewUrl);
    // Version 5 (37 modules): the store app's "/?pass=" path is shorter than the old "/partner?pass=".
    expect(longMatrix.length).toBe(37);

    // Lookup by full scanned QR URL returns ONLY first name + pass code
    const byUrl = await lookupPassForCashier(qrUrl, { repo: f.repo });
    expect(byUrl).toEqual({
      passCode: pass.code,
      recipientFirstName: "Ada",
    });

    // Lookup by raw signed token still works
    const byQr = await lookupPassForCashier(rawToken, { repo: f.repo });
    expect(byQr).toEqual({
      passCode: pass.code,
      recipientFirstName: "Ada",
    });

    // Tampered QR signature (both raw and inside URL) is rejected
    await expect(
      lookupPassForCashier(`GD-PASS:${pass.code}:deadbeef0000`, { repo: f.repo }),
    ).rejects.toMatchObject({ code: "INVALID_QR_SIGNATURE", status: 400 });
    await expect(
      lookupPassForCashier(
        `https://gumdrup.com/partner?pass=GD-PASS:${pass.code}:deadbeef0000`,
        { repo: f.repo },
      ),
    ).rejects.toMatchObject({ code: "INVALID_QR_SIGNATURE", status: 400 });
  });

  it("binds redemption to the store that holds her credit, with PIN expiry, attempt lock and replay protection", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 1_000_000, orderId: "ord-1" },
      creditsDeps,
    );
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });
    const deps = (pin?: string) => ({ repo: f.repo, creditsDeps, now: f.now, ...(pin ? { randomPin: () => pin } : {}) });

    // Store B holds none of her credit: credit is redeemable only at the store that has the money.
    const atB = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeBId, amountKobo: 400_000 },
      "cashier@healthplus.example",
      deps(),
    );
    expect(atB.status).toBe("insufficient_credits");

    const req = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 400_000 },
      "cashier@hmedix.example",
      deps("4829"),
    );
    if (req.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    expect(req.counterShortfallKobo).toBe(0);
    expect(await getActiveRequestForRecipient("user-ada", deps())).toMatchObject({ status: "awaiting_pin", pinCode: "4829" });

    // The PIN is bound to the initiating store.
    await expect(
      verifyRedemptionPin({ redemptionId: req.redemptionId, storeId: f.storeBId, pin: "4829" }, deps()),
    ).rejects.toMatchObject({ status: 403, code: "STORE_MISMATCH" } satisfies Partial<CarePassError>);

    // 3 wrong attempts lock it.
    for (let i = 0; i < 2; i += 1) {
      await expect(
        verifyRedemptionPin({ redemptionId: req.redemptionId, storeId: f.storeAId, pin: "0000" }, deps()),
      ).rejects.toMatchObject({ status: 400, code: "INVALID_PIN" });
    }
    await expect(
      verifyRedemptionPin({ redemptionId: req.redemptionId, storeId: f.storeAId, pin: "0000" }, deps()),
    ).rejects.toMatchObject({ status: 423, code: "PIN_LOCKED" });

    // Expires after 2 minutes.
    const expiring = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 400_000 },
      "cashier@hmedix.example",
      deps("7712"),
    );
    if (expiring.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    f.advanceMs(2 * 60 * 1000 + 1000);
    await expect(
      verifyRedemptionPin({ redemptionId: expiring.redemptionId, storeId: f.storeAId, pin: "7712" }, deps()),
    ).rejects.toMatchObject({ status: 410, code: "PIN_EXPIRED" });

    // A valid redemption succeeds once and debits her credit at this store.
    const valid = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 600_000 },
      "cashier@hmedix.example",
      deps("5391"),
    );
    if (valid.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    const receipt = await verifyRedemptionPin({ redemptionId: valid.redemptionId, storeId: f.storeAId, pin: "5391" }, deps());
    expect(receipt.amountKobo).toBe(600_000);
    expect(receipt.counterShortfallKobo).toBe(0);
    expect(receipt.receiptCode).toMatch(/^GD-\d{6}$/);
    await expect(
      verifyRedemptionPin({ redemptionId: valid.redemptionId, storeId: f.storeAId, pin: "5391" }, deps()),
    ).rejects.toMatchObject({ status: 409, code: "ALREADY_COMPLETED" });

    expect(await getBalanceKobo({ recipientId: "user-ada", storeId: f.storeAId, kind: "goods" }, creditsDeps)).toBe(400_000);
  });

  it("a till above her balance redeems what she has and leaves a counter shortfall; a redemption never creates a payout", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 400_000, orderId: "ord-1" },
      creditsDeps,
    );
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });

    const req = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 550_000 },
      "cashier@hmedix.example",
      { repo: f.repo, creditsDeps, now: f.now, randomPin: () => "1234" },
    );
    if (req.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    expect(req).toMatchObject({ requestedAmountKobo: 400_000, tillAmountKobo: 550_000, counterShortfallKobo: 150_000 });

    const receipt = await verifyRedemptionPin(
      { redemptionId: req.redemptionId, storeId: f.storeAId, pin: "1234" },
      { repo: f.repo, creditsDeps, now: f.now },
    );
    expect(receipt).toMatchObject({ amountKobo: 400_000, counterShortfallKobo: 150_000 });
    expect(await getBalanceKobo({ recipientId: "user-ada", storeId: f.storeAId, kind: "goods" }, creditsDeps)).toBe(0);

    // The only money record a redemption writes is one ledger debit. No payout exists to create.
    const debits = f.creditsStore.entries.filter((e) => e.type === "debit");
    expect(debits).toEqual([expect.objectContaining({ amountKobo: -400_000, redemptionId: req.redemptionId, kind: "goods" })]);
    expect(f.redemptions[0]).not.toHaveProperty("payoutId");

    // Her goods credit is untouched by delivery credit, and vice versa.
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "delivery", amountKobo: 500_000, orderId: "ord-2" },
      creditsDeps,
    );
    const noGoods = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
      "cashier@hmedix.example",
      { repo: f.repo, creditsDeps, now: f.now },
    );
    expect(noGoods.status).toBe("insufficient_credits");

    const cancelled = await cancelRedemptionByRecipient("user-ada", noGoods.redemptionId, { repo: f.repo, now: f.now });
    expect(cancelled).toBe(true);
  });
});

describe("walk-ins", () => {
  it("refuses counter redemption at a delivery-only store, and the Care Pass says it delivers only", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 400_000, orderId: "ord-1" },
      creditsDeps,
    );
    f.stores[0]!.acceptsWalkIns = false;
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });
    await expect(
      initiateRedemptionRequest(
        { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
        "cashier@hmedix.example",
        { repo: f.repo, creditsDeps, now: f.now },
      ),
    ).rejects.toMatchObject({ code: "DELIVERY_ONLY_STORE" });
    expect(f.redemptions).toHaveLength(0);
    const summary = await getCarePassSummaryForOwner("user-ada", { repo: f.repo, creditsDeps, now: f.now });
    expect(summary.credits[0]).toMatchObject({ storeId: f.storeAId, deliveryOnly: true });
  });

  it("at a walk-in store she redeems in person even with gifted delivery credit, which stays on her balance", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 400_000, orderId: "ord-1" },
      creditsDeps,
    );
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "delivery", amountKobo: 375_000, orderId: "ord-1" },
      creditsDeps,
    );
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });
    const req = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 300_000 },
      "cashier@hmedix.example",
      { repo: f.repo, creditsDeps, now: f.now, randomPin: () => "1234" },
    );
    if (req.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    await verifyRedemptionPin({ redemptionId: req.redemptionId, storeId: f.storeAId, pin: "1234" }, { repo: f.repo, creditsDeps, now: f.now });
    expect(await getBalanceKobo({ recipientId: "user-ada", storeId: f.storeAId, kind: "goods" }, creditsDeps)).toBe(100_000);
    expect(await getBalanceKobo({ recipientId: "user-ada", storeId: f.storeAId, kind: "delivery" }, creditsDeps)).toBe(375_000);
  });
});

describe("redemption safeguards", () => {
  function samplePsOrder(overrides: Partial<PersonalShopperOrderDocument> = {}): PersonalShopperOrderDocument {
    const now = new Date("2026-11-20T10:00:00.000Z");
    return {
      _id: new ObjectId(),
      packageId: "pkg-1",
      basketId: "basket-1",
      basketName: "Skincare",
      cycleStartDate: "2026-11-29",
      ownerUserId: "user-ada",
      recipientName: "Ada Okonkwo",
      recipientPhone: "+2348031234567",
      deliveryAddress: "10 Aminu Kano",
      deliveryArea: "Wuse II",
      deliveryCity: "Abuja",
      storeId: "store-a",
      storeName: "H-Medix (Wuse II)",
      distanceKm: 3,
      paidOrderReference: "ref-1",
      payerType: "giver",
      feePaidKobo: 375_000,
      conciergeFeeKobo: 100_000,
      storeConciergeShareKobo: 75_000,
      quotedDeliveryCostKobo: 300_000,
      dispatchDeliveryCostKobo: 300_000,
      deliveryCreditSpentKobo: 375_000,
      status: "open",
      claimedByEmail: null,
      claimedAt: null,
      shoppingStartedAt: null,
      redemptionId: null,
      tillAmountKobo: null,
      tillReceiptPhotoUrl: null,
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

  it("blocks walk-in at initiation and PIN verification while a Personal Shopper delivery is in flight or unapproved", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 500_000, orderId: "ord-1" },
      creditsDeps,
    );
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });

    // awaiting_recipient does NOT block walk-in.
    const order = samplePsOrder({ storeId: f.storeAId, status: "awaiting_recipient" });
    f.psOrders.push(order);
    const allowedReq = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
      "cashier@hmedix.example",
      { repo: f.repo, creditsDeps, now: f.now, randomPin: () => "2468" },
    );
    expect(allowedReq.status).toBe("awaiting_pin");

    // If she dispatches the Personal Shopper while the 2-min PIN is open, PIN verification blocks & expires it.
    order.status = "open";
    await expect(
      verifyRedemptionPin(
        { redemptionId: allowedReq.redemptionId, storeId: f.storeAId, pin: "2468" },
        { repo: f.repo, creditsDeps, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 409, code: "PERSONAL_SHOPPER_IN_FLIGHT" });

    // New walk-in initiation is also blocked while delivered with pending or declined till spend.
    order.status = "delivered";
    order.tillSpend = {
      amountKobo: 200_000,
      receiptPhotoUrl: "https://example.com/r.jpg",
      status: "pending",
      submittedByEmail: "staff@hmedix.example",
      submittedAt: f.now(),
      notifiedChannels: [],
      decidedAt: null,
      declineReason: null,
      redemptionId: null,
      receiptCode: null,
      escalatedAt: f.now(),
    };
    await expect(
      initiateRedemptionRequest(
        { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
        "cashier@hmedix.example",
        { repo: f.repo, creditsDeps, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 409, code: "PERSONAL_SHOPPER_IN_FLIGHT" });

    const summaryDuring = await getCarePassSummaryForOwner("user-ada", { repo: f.repo, creditsDeps, now: f.now });
    expect(summaryDuring.credits[0]?.deliveryInFlight).toBe(true);

    // Once she approves the till spend, walk-in at that store unblocks.
    order.tillSpend.status = "approved";
    order.redemptionId = "red-123";
    const afterApproval = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
      "cashier@hmedix.example",
      { repo: f.repo, creditsDeps, now: f.now, randomPin: () => "1357" },
    );
    expect(afterApproval.status).toBe("awaiting_pin");
  });

  it("flags early basket closure and stranded delivery credit on the recipient's active PIN request", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 300_000, orderId: "ord-1" },
      creditsDeps,
    );
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "delivery", amountKobo: 375_000, orderId: "ord-1" },
      creditsDeps,
    );

    const basketId = new ObjectId();
    const baskets: BasketDocument[] = [
      buildBasket({
        _id: basketId,
        recipientId: "user-ada",
        name: "Glow Essentials",
        priority: 1,
        storeId: f.storeAId,
        storeName: "H-Medix (Wuse II)",
      }),
    ];
    const wishlist: WishlistDocument = {
      userId: "user-ada",
      items: [
        { basketId: basketId.toHexString(), productId: "prod-1", storeId: f.storeAId, storeName: "H-Medix (Wuse II)", addedAt: f.now() },
        { basketId: basketId.toHexString(), productId: "prod-2", storeId: f.storeAId, storeName: "H-Medix (Wuse II)", addedAt: f.now() },
      ],
      updatedAt: f.now(),
    };
    const giftItems: GiftItemDocument[] = [
      {
        packageId: f.pkgId,
        productId: "prod-1",
        status: "gifted",
        orderId: "ord-1",
        holdToken: null,
        holdExpiresAt: null,
        giftedAt: f.now(),
        updatedAt: f.now(),
      },
    ];
    const basketClosure = createMemoryBasketClosureStore({
      packages: f.packages,
      baskets,
      wishlists: new Map([["user-ada", wishlist]]),
      giftItems,
    });

    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });
    // Spending the full ₦3,000 goods credit while only 1 of 2 items is funded and ₦3,750 delivery credit exists.
    await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 300_000 },
      "cashier@hmedix.example",
      { repo: f.repo, basketClosure, creditsDeps, now: f.now, randomPin: () => "9012" },
    );
    const active = await getActiveRequestForRecipient("user-ada", { repo: f.repo, now: f.now });
    expect(active).toMatchObject({
      status: "awaiting_pin",
      closesBasketEarly: true,
      earlyCloseBasketName: "Glow Essentials",
      earlyCloseGiftedCount: 1,
      earlyCloseListedCount: 2,
      earlyCloseCutoffDate: "2026-11-27",
      willStrandDeliveryCredit: true,
      strandedDeliveryCreditKobo: 375_000,
    });
  });

  it("returns STORE_INACTIVE on walk-in for a paused store and surfaces storeInactive on Care Pass summary", async () => {
    const f = createCarePassFixture();
    const creditsDeps = { store: f.creditsStore, now: f.now };
    await recordPaymentCredit(
      { recipientId: "user-ada", storeId: f.storeAId, cycleId: f.pkgId, kind: "goods", amountKobo: 250_000, orderId: "ord-1" },
      creditsDeps,
    );
    f.stores[0]!.active = false;
    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });

    await expect(
      initiateRedemptionRequest(
        { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 100_000 },
        "cashier@hmedix.example",
        { repo: f.repo, creditsDeps, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 409, code: "STORE_INACTIVE" });

    const summary = await getCarePassSummaryForOwner("user-ada", { repo: f.repo, creditsDeps, now: f.now });
    expect(summary.credits[0]).toMatchObject({
      storeId: f.storeAId,
      storeName: "H-Medix (Wuse II)",
      storeInactive: true,
      goodsKobo: 250_000,
    });
  });
});
