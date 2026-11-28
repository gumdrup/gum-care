import { ObjectId } from "mongodb";
import { beforeAll, describe, expect, it } from "vitest";
import { encryptBankDetails } from "@/lib/crypto/field-encryption";
import type {
  CareCreditEntryDocument,
  CarePassDocument,
  CarePassRedemptionDocument,
  PackageDocument,
  PartnerStoreDocument,
  RecipientProfileDocument,
  StorePayoutDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import {
  getCycleCreditSummary,
  recordContributionCredit,
  type CareCreditsStore,
} from "@/lib/credits/ledger";
import {
  listAllStorePayoutsForAdmin,
  listStorePayoutOverviewForStore,
  markStorePayoutPaid,
  type StorePayoutsRepository,
} from "./payouts";
import { generateQrMatrix } from "./qr";
import {
  buildCarePassQrUrl,
  cancelRedemptionByRecipient,
  CarePassError,
  getActiveRequestForRecipient,
  getOrCreateCarePass,
  initiateRedemptionRequest,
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

  const encryptedA = encryptBankDetails({
    bankName: "GTBank",
    accountNumber: "0123456789",
    accountName: "H-Medix Wuse II Ltd",
  });

  const stores: PartnerStoreDocument[] = [
    {
      _id: storeAId,
      slug: "h-medix-wuse-ii",
      name: "H-Medix",
      branchName: "Wuse II",
      city: "Abuja",
      citySlug: "abuja",
      area: "Wuse II",
      countryCode: "NG",
      formattedAddress: "Adetokunbo Ademola Crescent, Wuse II, Abuja",
      location: { type: "Point", coordinates: [7.4793, 9.0765] },
      phone: "+2348011112222",
      whatsappPhone: "+2348011112222",
      managerEmail: "wuse@hmedix.example",
      staffEmails: ["cashier@hmedix.example"],
      bankDetailsEncrypted: encryptedA.ciphertext,
      bankName: encryptedA.bankName,
      bankLast4: encryptedA.last4,
      active: true,
      createdAt: currentNow,
      updatedAt: currentNow,
    },
    {
      _id: storeBId,
      slug: "healthplus-gwarinpa",
      name: "HealthPlus",
      branchName: "Gwarinpa",
      city: "Abuja",
      citySlug: "abuja",
      area: "Gwarinpa",
      countryCode: "NG",
      formattedAddress: "3rd Avenue, Gwarinpa, Abuja",
      location: { type: "Point", coordinates: [7.4042, 9.1092] },
      phone: "+2348022223333",
      whatsappPhone: "+2348022223333",
      managerEmail: "gwarinpa@healthplus.example",
      staffEmails: [],
      bankDetailsEncrypted: encryptedA.ciphertext,
      bankName: encryptedA.bankName,
      bankLast4: encryptedA.last4,
      active: true,
      createdAt: currentNow,
      updatedAt: currentNow,
    },
  ];

  const profile: RecipientProfileDocument = {
    userId: "user-ada",
    name: "Ada Okonkwo",
    phone: "+2348031234567",
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    lastPeriodStartDate: "2026-11-01",
    cycleLengthDays: 28,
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
  const payouts: StorePayoutDocument[] = [];
  const creditEntries: CareCreditEntryDocument[] = [];
  const creditKeys = new Set<string>();

  const creditsStore: CareCreditsStore = {
    async insertEntryIdempotent(entry) {
      if (creditKeys.has(entry.idempotencyKey)) return false;
      creditKeys.add(entry.idempotencyKey);
      creditEntries.push({ ...entry, _id: new ObjectId() });
      return true;
    },
    async listEntriesForPackage(ownerUserId, packageId) {
      return creditEntries.filter(
        (e) => e.ownerUserId === ownerUserId && e.packageId === packageId,
      );
    },
    async listEntriesForOwner(ownerUserId) {
      return creditEntries.filter((e) => e.ownerUserId === ownerUserId);
    },
    async listPackagesForOwner(ownerUserId) {
      return packages.filter((p) => p.userId === ownerUserId);
    },
  };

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
      return stores.find((s) => s._id?.toHexString() === storeId && s.active) ?? null;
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

  const payoutsRepo: StorePayoutsRepository = {
    async listCompletedRedemptions(storeId) {
      return redemptions.filter(
        (r) => r.status === "completed" && (!storeId || r.storeId === storeId),
      );
    },
    async listPayouts(storeId) {
      return payouts.filter((p) => !storeId || p.storeId === storeId);
    },
    async listPartnerStores() {
      return [...stores];
    },
    async findPartnerStoreById(storeId) {
      return stores.find((s) => s._id?.toHexString() === storeId) ?? null;
    },
    async insertPayout(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      payouts.push(inserted);
      return inserted;
    },
    async linkRedemptionsToPayout(redemptionIds, payoutId, now) {
      const set = new Set(redemptionIds);
      let count = 0;
      for (const r of redemptions) {
        if (r._id && set.has(r._id.toHexString()) && !r.payoutId) {
          r.payoutId = payoutId;
          r.updatedAt = now;
          count += 1;
        }
      }
      return count;
    },
  };

  return {
    pkgId: pkgId.toHexString(),
    storeAId: storeAId.toHexString(),
    storeBId: storeBId.toHexString(),
    repo,
    creditsStore,
    payoutsRepo,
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
    const qrUrl = buildCarePassQrUrl(pass.code, pass.tokenSecret, "https://gumdrup.com");

    expect(qrUrl).toBe(`https://gumdrup.com/partner?pass=${rawToken}`);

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
    expect(longMatrix.length).toBe(41);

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

  it("enforces store binding, 2-min PIN expiry, max 3 wrong attempts, atomic double-spend prevention & cross-store notice", async () => {
    const f = createCarePassFixture();
    await recordContributionCredit(
      {
        ownerUserId: "user-ada",
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        amountKobo: 1_000_000, // ₦10,000
        orderReference: "ord-1",
        payerType: "giver",
      },
      { store: f.creditsStore, now: f.now },
    );

    const pass = await getOrCreateCarePass("user-ada", { repo: f.repo, now: f.now });

    // 1. Shopping at Store B (basket was curated at Store A) -> sets crossStoreNotice: true
    const reqAtB = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeBId, amountKobo: 400_000 },
      "cashier@healthplus.example",
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore, now: f.now },
        now: f.now,
        randomPin: () => "4829",
      },
    );
    expect(reqAtB.status).toBe("awaiting_pin");
    if (reqAtB.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    expect(reqAtB.crossStoreNotice).toBe(true);

    // Recipient polls active request -> sees 4-digit PIN & crossStoreNotice
    const recipientPrompt = await getActiveRequestForRecipient("user-ada", {
      repo: f.repo,
      now: f.now,
    });
    expect(recipientPrompt).toMatchObject({
      status: "awaiting_pin",
      pinCode: "4829",
      crossStoreNotice: true,
    });

    // Store A CANNOT verify Store B's PIN (store binding!)
    await expect(
      verifyRedemptionPin(
        { redemptionId: reqAtB.redemptionId, storeId: f.storeAId, pin: "4829" },
        { repo: f.repo, creditsDeps: { store: f.creditsStore }, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 403, code: "STORE_MISMATCH" } satisfies Partial<CarePassError>);

    // 3 wrong PIN attempts lock the PIN
    for (let i = 0; i < 2; i += 1) {
      await expect(
        verifyRedemptionPin(
          { redemptionId: reqAtB.redemptionId, storeId: f.storeBId, pin: "0000" },
          { repo: f.repo, creditsDeps: { store: f.creditsStore }, now: f.now },
        ),
      ).rejects.toMatchObject({ status: 400, code: "INVALID_PIN" });
    }
    await expect(
      verifyRedemptionPin(
        { redemptionId: reqAtB.redemptionId, storeId: f.storeBId, pin: "0000" },
        { repo: f.repo, creditsDeps: { store: f.creditsStore }, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 423, code: "PIN_LOCKED" });

    // 2. Fresh request at Store A (curated store -> crossStoreNotice: false) that expires after 2 minutes
    const expReq = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 400_000 },
      "cashier@hmedix.example",
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore, now: f.now },
        now: f.now,
        randomPin: () => "7712",
      },
    );
    expect(expReq.status).toBe("awaiting_pin");
    if (expReq.status !== "awaiting_pin") throw new Error("expected awaiting_pin");
    expect(expReq.crossStoreNotice).toBe(false);

    f.advanceMs(2 * 60 * 1000 + 1000); // > 2 minutes
    await expect(
      verifyRedemptionPin(
        { redemptionId: expReq.redemptionId, storeId: f.storeAId, pin: "7712" },
        { repo: f.repo, creditsDeps: { store: f.creditsStore }, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 410, code: "PIN_EXPIRED" });

    // 3. Valid redemption at Store A -> succeeds once, debits Care Credits, blocks replay
    const validReq = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 600_000 },
      "cashier@hmedix.example",
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore, now: f.now },
        now: f.now,
        randomPin: () => "5391",
      },
    );
    if (validReq.status !== "awaiting_pin") throw new Error("expected awaiting_pin");

    const receipt = await verifyRedemptionPin(
      { redemptionId: validReq.redemptionId, storeId: f.storeAId, pin: "5391" },
      { repo: f.repo, creditsDeps: { store: f.creditsStore, now: f.now }, now: f.now },
    );
    expect(receipt.amountKobo).toBe(600_000);
    expect(receipt.receiptCode).toMatch(/^GD-\d{6}$/);

    // Replaying the same redemption/PIN is blocked atomically
    await expect(
      verifyRedemptionPin(
        { redemptionId: validReq.redemptionId, storeId: f.storeAId, pin: "5391" },
        { repo: f.repo, creditsDeps: { store: f.creditsStore, now: f.now }, now: f.now },
      ),
    ).rejects.toMatchObject({ status: 409, code: "ALREADY_COMPLETED" });

    // Care Credits dropped from ₦10,000 to ₦4,000
    const afterSummary = await getCycleCreditSummary("user-ada", f.pkgId, {
      store: f.creditsStore,
    });
    expect(afterSummary.availableKobo).toBe(400_000);
    expect(afterSummary.redeemedKobo).toBe(600_000);

    // 4. Insufficient credits split-payment check: ZERO balance leaked to cashier!
    const shortReq = await initiateRedemptionRequest(
      { rawCodeOrQr: pass.code, storeId: f.storeAId, amountKobo: 550_000 },
      "cashier@hmedix.example",
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore, now: f.now },
        now: f.now,
      },
    );
    expect(shortReq.status).toBe("insufficient_credits");
    const serializedCashier = JSON.stringify(shortReq);
    expect(serializedCashier).not.toContain("400000");
    expect(serializedCashier).not.toContain("150000");

    // Recipient privately sees available ₦4,000 + shortfall ₦1,500
    const splitPrompt = await getActiveRequestForRecipient("user-ada", {
      repo: f.repo,
      now: f.now,
    });
    expect(splitPrompt).toMatchObject({
      status: "insufficient_credits",
      requestedAmountKobo: 550_000,
      availableKobo: 400_000,
      shortfallKobo: 150_000,
    });

    // Recipient can cancel/dismiss her prompt cleanly
    const cancelled = await cancelRedemptionByRecipient("user-ada", shortReq.redemptionId, {
      repo: f.repo,
      now: f.now,
    });
    expect(cancelled).toBe(true);

    // 5. 100% Store Payout aggregation & settlement (0% commission)
    const adminOverview = await listAllStorePayoutsForAdmin({
      repo: f.payoutsRepo,
      now: f.now,
    });
    expect(adminOverview.pendingGroups).toHaveLength(1);
    expect(adminOverview.pendingGroups[0]?.pendingTotalKobo).toBe(600_000);
    expect(adminOverview.pendingGroups[0]?.bankDetails?.accountNumber).toBe(
      "0123456789",
    );

    const paidBatch = await markStorePayoutPaid(
      { storeId: f.storeAId, bankTransferReference: "NIP-20261120-881" },
      "root@gumdrup.example",
      { repo: f.payoutsRepo, now: f.now },
    );
    expect(paidBatch.totalAmountKobo).toBe(600_000);
    expect(paidBatch.redemptionCount).toBe(1);

    const storeOverview = await listStorePayoutOverviewForStore(f.storeAId, {
      repo: f.payoutsRepo,
    });
    expect(storeOverview.pendingTotalKobo).toBe(0);
    expect(storeOverview.settledTotalKobo).toBe(600_000);
    expect(storeOverview.payoutHistory).toHaveLength(1);
  });
});
