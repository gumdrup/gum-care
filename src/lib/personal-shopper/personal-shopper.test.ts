import { ObjectId } from "mongodb";
import { beforeAll, describe, expect, it } from "vitest";
import { encryptBankDetails } from "@/lib/crypto/field-encryption";
import type {
  CareCreditEntryDocument,
  CarePassDocument,
  CarePassRedemptionDocument,
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  PartnerStoreDocument,
  PersonalShopperOrderDocument,
  RecipientProfileDocument,
  RefundDueDocument,
  StorePayoutDocument,
  StoreProductDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import {
  listAllStorePayoutsForAdmin,
  markStorePayoutPaid,
  type StorePayoutsRepository,
} from "@/lib/care-pass/payouts";
import {
  recordContributionCredit,
  type CareCreditsStore,
} from "@/lib/credits/ledger";
import {
  createMetaWhatsAppSender,
  normalizeWhatsAppDigits,
  WHATSAPP_TEMPLATES,
  type WhatsAppAlertPayload,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import {
  dispatchNewDeliveryAlerts,
  escalateUnclaimedDeliveries,
  type DeliveryAlertEmailSender,
  type DeliveryAlertsRepo,
} from "./alerts";
import {
  advancePersonalShopperOrderStatus,
  attachTillRedemptionToDelivery,
  claimPersonalShopperOrder,
  completeDeliveryTopUpAndDispatch,
  createPersonalShopperOrderOnSettlement,
  evaluatePersonalShopperEligibility,
  getPartnerDeliveryAlerts,
  getRecipientActionsOverview,
  getRecipientPersonalShopperSummary,
  initiatePersonalShopperDispatch,
  listPartnerDeliveriesForStore,
  listPendingRiderAdjustmentsForAdmin,
  PersonalShopperError,
  quotePersonalShopperDropoff,
  requestRiderFareAdjustment,
  reviewRiderFareAdjustment,
  type PersonalShopperRepository,
} from "./service";
import { notifyRecipientCycleReady } from "./recipient-ready";

beforeAll(() => {
  if (!process.env.FIELD_ENCRYPTION_KEY) {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  }
});

function createPhase5Fixture() {
  let currentNow = new Date("2026-11-28T10:00:00.000Z");
  const pkgId = new ObjectId();
  const storeId = new ObjectId();
  const prod1Id = new ObjectId();

  const encryptedBank = encryptBankDetails({
    bankName: "Zenith Bank",
    accountNumber: "2001122334",
    accountName: "H-Medix Wuse II Pharmacy",
  });

  // Store located at Wuse II (9.0765, 7.4793)
  const store: PartnerStoreDocument = {
    _id: storeId,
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
    whatsappPhone: "+234 801 111 2222",
    managerEmail: "manager@hmedix.example",
    staffEmails: ["concierge@hmedix.example"],
    bankDetailsEncrypted: encryptedBank.ciphertext,
    bankName: encryptedBank.bankName,
    bankLast4: encryptedBank.last4,
    active: true,
    createdAt: currentNow,
    updatedAt: currentNow,
  };

  // Recipient located ~2.4 km away (Maitama: 9.0920, 7.4950 -> road ~3.2 km -> 3–5 km tier = ₦3,000)
  const profile: RecipientProfileDocument = {
    userId: "user-zara",
    name: "Zara Bello",
    phone: "+2348098765432",
    whatsappPhone: "+2348098765432",
    whatsappVerified: true,
    username: "zara",
    usernameNormalized: "zara",
    usernameChangedAt: null,
    lastPeriodStartDate: "2026-11-01",
    cycleLengthDays: 28,
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    address: { street: "14 3rd Avenue", area: "Maitama" },
    location: {
      formattedAddress: "14 3rd Avenue, Maitama, Abuja",
      city: "Abuja",
      citySlug: "abuja",
      area: "Maitama",
      countryCode: "NG",
      lat: 9.092,
      lng: 7.495,
    },
    waitlistedCity: null,
    headerImage: null,
    createdAt: currentNow,
    updatedAt: currentNow,
  };

  const storeProduct: StoreProductDocument = {
    _id: prod1Id,
    storeId: storeId.toHexString(),
    categoryId: "cat-pads",
    name: "Always Ultra Night Pads",
    description: "Soft cotton wings",
    brandName: "Always",
    photoUrl: "https://media.gumdrup.com/products/always.webp",
    priceKobo: 450_000,
    approvalStatus: "approved",
    active: true,
    createdAt: currentNow,
    updatedAt: currentNow,
  };

  const wishlist: WishlistDocument = {
    userId: "user-zara",
    items: [
      {
        productId: prod1Id.toHexString(),
        storeId: storeId.toHexString(),
        storeName: "H-Medix (Wuse II)",
        addedAt: currentNow,
      },
    ],
    updatedAt: currentNow,
  };

  const pkg: PackageDocument = {
    _id: pkgId,
    userId: "user-zara",
    cycleStartDate: "2026-11-29",
    shipDate: "2026-11-25",
    giftingCutoffDate: "2026-11-27",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Gwarinpa",
    status: "open",
    totalValueKobo: 450_000,
    createdAt: currentNow,
    updatedAt: currentNow,
  };

  const giftItems: GiftItemDocument[] = [
    {
      _id: new ObjectId(),
      packageId: pkgId.toHexString(),
      productId: prod1Id.toHexString(),
      status: "gifted",
      holdToken: null,
      holdExpiresAt: null,
      orderId: "ord-gift-1",
      giftedAt: currentNow,
      updatedAt: currentNow,
    },
  ];

  const psOrders: PersonalShopperOrderDocument[] = [];
  const passes: CarePassDocument[] = [];
  const redemptions: CarePassRedemptionDocument[] = [];
  const payouts: StorePayoutDocument[] = [];
  const creditEntries: CareCreditEntryDocument[] = [];
  const creditKeys = new Set<string>();

  const sentWhatsApps: WhatsAppAlertPayload[] = [];
  const sentEmails: Array<{ to: string; subject: string; text: string }> = [];

  const whatsapp: WhatsAppSender = {
    async send(payload) {
      sentWhatsApps.push(payload);
      return {
        sent: true,
        provider: "meta_cloud_api",
        messageId: "wamid.test1",
      };
    },
  };

  const emailSender: DeliveryAlertEmailSender = {
    async sendEmail(params) {
      sentEmails.push(params);
      return true;
    },
  };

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
      return ownerUserId === pkg.userId ? [pkg] : [];
    },
  };

  const alertsRepo: DeliveryAlertsRepo = {
    async markAlertSent(orderId, channels, now) {
      const found = psOrders.find((o) => o._id?.toHexString() === orderId);
      if (!found || found.alertSentAt) return false;
      found.alertSentAt = now;
      found.alertChannels = channels;
      found.updatedAt = now;
      return true;
    },
    async listUnclaimedForEscalation(cutoffDate) {
      return psOrders.filter(
        (o) =>
          o.status === "open" &&
          !o.escalatedAt &&
          o.createdAt.getTime() <= cutoffDate.getTime(),
      );
    },
    async markEscalatedAtomically(orderId, now) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === orderId &&
          o.status === "open" &&
          !o.escalatedAt,
      );
      if (!found) return false;
      found.escalatedAt = now;
      found.updatedAt = now;
      return true;
    },
    async findPartnerStoreById(id) {
      return id === storeId.toHexString() ? store : null;
    },
  };

  const repo: PersonalShopperRepository = {
    async findByPackageId(packageId) {
      return psOrders.find((o) => o.packageId === packageId) ?? null;
    },
    async findById(id) {
      return psOrders.find((o) => o._id?.toHexString() === id) ?? null;
    },
    async insertOrder(doc) {
      if (psOrders.some((o) => o.packageId === doc.packageId)) {
        return { inserted: null, duplicate: true };
      }
      const inserted = { ...doc, _id: new ObjectId() };
      psOrders.push(inserted);
      return { inserted, duplicate: false };
    },
    async listByStoreId(sid) {
      return psOrders.filter(
        (o) => o.storeId === sid && o.status !== "awaiting_recipient",
      );
    },
    async listUnclaimedByStoreId(sid) {
      return psOrders.filter((o) => o.storeId === sid && o.status === "open");
    },
    async claimAtomically(id, sid, staffEmail, now) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.storeId === sid &&
          o.status === "open",
      );
      if (!found) return null;
      found.status = "claimed";
      found.claimedByEmail = staffEmail.toLowerCase();
      found.claimedAt = now;
      found.updatedAt = now;
      return found;
    },
    async updateStatus({
      id,
      storeId: sid,
      expectedStatuses,
      nextStatus,
      patch,
      now,
    }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.storeId === sid &&
          expectedStatuses.includes(o.status),
      );
      if (!found) return null;
      Object.assign(found, patch, { status: nextStatus, updatedAt: now });
      return found;
    },
    async attachRedemption({
      id,
      storeId: sid,
      redemptionId,
      tillAmountKobo,
      tillReceiptPhotoUrl,
      now,
    }) {
      const found = psOrders.find(
        (o) => o._id?.toHexString() === id && o.storeId === sid,
      );
      if (!found) return null;
      found.redemptionId = redemptionId;
      found.tillAmountKobo = tillAmountKobo;
      if (tillReceiptPhotoUrl !== undefined) {
        found.tillReceiptPhotoUrl = tillReceiptPhotoUrl;
      }
      found.updatedAt = now;
      return found;
    },
    async saveRiderAdjustment({ id, storeId: sid, adjustment, now }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.storeId === sid &&
          (o.status === "out_for_delivery" || o.status === "delivered") &&
          !o.payoutId,
      );
      if (!found) return null;
      found.riderAdjustment = adjustment;
      found.updatedAt = now;
      return found;
    },
    async reviewRiderAdjustment({
      id,
      decision,
      approvedTopUpKobo,
      rejectionReason,
      reviewerEmail,
      now,
    }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          !o.payoutId &&
          o.riderAdjustment?.status === "pending",
      );
      if (!found || !found.riderAdjustment) return null;
      found.riderAdjustment = {
        ...found.riderAdjustment,
        status: decision,
        approvedTopUpKobo: decision === "approved" ? approvedTopUpKobo : null,
        rejectionReason: decision === "rejected" ? rejectionReason : null,
        reviewedByEmail: reviewerEmail,
        reviewedAt: now,
      };
      found.updatedAt = now;
      return found;
    },
    async listPendingRiderAdjustments() {
      return psOrders.filter(
        (o) => !o.payoutId && o.riderAdjustment?.status === "pending",
      );
    },
    async dispatchToStoreAtomically({ id, ownerUserId, patch, now }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.ownerUserId === ownerUserId &&
          o.status === "awaiting_recipient",
      );
      if (!found) return null;
      Object.assign(found, patch, {
        status: "open",
        dispatchedAt: now,
        pendingTopUp: null,
        updatedAt: now,
      });
      return found;
    },
    async savePendingTopUp({ id, ownerUserId, pendingTopUp, now }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.ownerUserId === ownerUserId &&
          o.status === "awaiting_recipient",
      );
      if (!found) return null;
      found.pendingTopUp = pendingTopUp;
      found.updatedAt = now;
      return found;
    },
    async completeTopUpAndDispatch({ id, reference, now }) {
      const found = psOrders.find(
        (o) =>
          o._id?.toHexString() === id &&
          o.status === "awaiting_recipient" &&
          o.pendingTopUp?.reference === reference,
      );
      if (!found?.pendingTopUp) return null;
      const topUp = found.pendingTopUp;
      found.status = "open";
      found.deliveryAddress = topUp.deliveryAddress;
      found.deliveryArea = topUp.deliveryArea;
      found.deliveryCity = topUp.deliveryCity;
      found.distanceKm = topUp.distanceKm;
      found.deliveryAllowanceKobo = topUp.newDeliveryAllowanceKobo;
      found.feePaidKobo += topUp.deltaKobo;
      found.customLocationUsed = true;
      found.dispatchedAt = now;
      found.pendingTopUp = null;
      found.updatedAt = now;
      return found;
    },
    async markPackageClosedIfCollecting(packageId, now) {
      if (pkg._id?.toHexString() === packageId) {
        pkg.fulfilmentStatus = "open";
        pkg.status = "locked";
        pkg.openedAt = now;
      }
    },
    async findProfileByUserId(uid) {
      return uid === profile.userId ? profile : null;
    },
    async findWishlistByUserId(uid) {
      return uid === wishlist.userId ? wishlist : null;
    },
    async findActivePackageByUserId(uid) {
      return uid === pkg.userId ? pkg : null;
    },
    async findPartnerStoreById(sid) {
      return sid === storeId.toHexString() ? store : null;
    },
    async listGiftItemsForPackage(pid) {
      return giftItems.filter((g) => g.packageId === pid);
    },
    async listStoreProductsByIds(ids) {
      return ids.includes(prod1Id.toHexString()) ? [storeProduct] : [];
    },
  };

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

  const payoutsRepo: StorePayoutsRepository = {
    async listCompletedRedemptions(sid) {
      return redemptions.filter(
        (r) => r.status === "completed" && (!sid || r.storeId === sid),
      );
    },
    async listDeliveredPersonalShopperOrders(sid) {
      return psOrders.filter(
        (o) => o.status === "delivered" && (!sid || o.storeId === sid),
      );
    },
    async listPayouts(sid) {
      return payouts.filter((p) => !sid || p.storeId === sid);
    },
    async listPartnerStores() {
      return [store];
    },
    async findPartnerStoreById(sid) {
      return sid === storeId.toHexString() ? store : null;
    },
    async insertPayout(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      payouts.push(inserted);
      return inserted;
    },
    async linkRedemptionsToPayout(ids, payoutId, now) {
      const set = new Set(ids);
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
    async linkPersonalShopperOrdersToPayout(ids, payoutId, now) {
      const set = new Set(ids);
      let count = 0;
      for (const o of psOrders) {
        if (o._id && set.has(o._id.toHexString()) && !o.payoutId) {
          o.payoutId = payoutId;
          o.updatedAt = now;
          count += 1;
        }
      }
      return count;
    },
  };

  const settingsDeps = {
    store: {
      async readAll() {
        return [];
      },
      async upsertMany() {},
      async insertAuditLogs() {},
      async listAuditLogs() {
        return [];
      },
    },
  };

  // Unused types kept referenced cleanly
  const _orders: OrderDocument[] = [];
  const _refunds: RefundDueDocument[] = [];
  void _orders;
  void _refunds;

  return {
    pkgId: pkgId.toHexString(),
    storeId: storeId.toHexString(),
    store,
    psOrders,
    redemptions,
    sentWhatsApps,
    sentEmails,
    repo,
    alertsRepo,
    whatsapp,
    emailSender,
    creditsStore,
    carePassRepo,
    payoutsRepo,
    settingsDeps,
    now: () => currentNow,
    advanceMs: (ms: number) => {
      currentNow = new Date(currentNow.getTime() + ms);
    },
  };
}

describe("Phase 5: Personal Shopper, Store Concierge Queue, Distance Payouts & Meta WhatsApp 3-Layer Alerts", () => {
  it("enforces single-store eligibility and blocks multi-store or already-covered baskets", () => {
    const single = evaluatePersonalShopperEligibility({
      wishlistItems: [
        { storeId: "store-a", storeName: "H-Medix (Wuse II)" },
        { storeId: "store-a", storeName: "H-Medix (Wuse II)" },
      ],
      feeKobo: DEFAULT_SETTINGS.personalShopperFeeKobo,
    });
    expect(single).toMatchObject({
      eligible: true,
      reason: "eligible",
      storeId: "store-a",
      feeKobo: 2_000_000,
    });

    const multi = evaluatePersonalShopperEligibility({
      wishlistItems: [
        { storeId: "store-a", storeName: "H-Medix (Wuse II)" },
        { storeId: "store-b", storeName: "HealthPlus (Gwarinpa)" },
      ],
      feeKobo: DEFAULT_SETTINGS.personalShopperFeeKobo,
    });
    expect(multi).toMatchObject({
      eligible: false,
      reason: "multi_store",
      alreadyCovered: false,
    });

    const covered = evaluatePersonalShopperEligibility({
      wishlistItems: [{ storeId: "store-a", storeName: "H-Medix (Wuse II)" }],
      personalShopperCoveredByOrderId: "order-123",
      feeKobo: DEFAULT_SETTINGS.personalShopperFeeKobo,
    });
    expect(covered).toMatchObject({
      eligible: false,
      reason: "already_covered",
      alreadyCovered: true,
    });
  });

  it("normalizes Nigerian numbers and sends Meta WhatsApp Cloud API template or text payloads", async () => {
    expect(normalizeWhatsAppDigits("+234 801 234 5678")).toBe("2348012345678");
    expect(normalizeWhatsAppDigits("08012345678")).toBe("2348012345678");

    // Unconfigured gracefully no-ops
    const unconfigured = createMetaWhatsAppSender({ config: null });
    expect(
      await unconfigured.send({ toPhone: "08012345678", bodyText: "Test" }),
    ).toEqual({
      sent: false,
      provider: "meta_cloud_api",
      reason: "not_configured",
    });

    // Configured template payload calls Meta Graph API
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const sender = createMetaWhatsAppSender({
      config: {
        accessToken: "meta-test-token",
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
    const body = JSON.parse(String(calls[0]?.init?.body));
    expect(body.to).toBe("2348011112222");
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("gumdrup_new_delivery");
  });

  it("creates order atomically, dispatches Layer 1/2/3 alerts, enforces concierge privacy & status flow, and queues distance-tiered store payout", async () => {
    const f = createPhase5Fixture();

    await recordContributionCredit(
      {
        ownerUserId: "user-zara",
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        amountKobo: 450_000,
        orderReference: "ord-gift-1",
        payerType: "giver",
      },
      { store: f.creditsStore, now: f.now },
    );

    // 0. Recipient summary computes 2-line Option A pricing (₦4,500 basket -> ₦1,000 floor + ₦3,500 road-adjusted delivery = ₦4,500)
    const summaryBefore = await getRecipientPersonalShopperSummary("user-zara", {
      repo: f.repo,
      settingsDeps: f.settingsDeps,
      now: f.now,
    });
    expect(summaryBefore).toMatchObject({
      eligible: true,
      conciergeFeeKobo: 100_000,
      deliveryFeeKobo: 350_000,
      feeKobo: 450_000,
      storeId: f.storeId,
    });

    // 1. Settlement creates Personal Shopper order in `awaiting_recipient` (does NOT alert store yet)
    const created = await createPersonalShopperOrderOnSettlement(
      {
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        ownerUserId: "user-zara",
        storeId: f.storeId,
        paidOrderReference: "ord-ps-1",
        payerType: "giver",
        feePaidKobo: 450_000,
      },
      {
        repo: f.repo,
        settingsDeps: f.settingsDeps,
        alertDeps: {
          repo: f.alertsRepo,
          whatsapp: f.whatsapp,
          emailSender: f.emailSender,
          appOrigin: "https://gumdrup.com",
        },
        now: f.now,
      },
    );
    expect(created.created).toBe(true);
    expect(created.order?.status).toBe("awaiting_recipient");
    expect(created.alertChannels).toEqual([]);
    // Wuse II -> Maitama is ~2.4 km straight (~3.6 km road -> 3–5 km tier ₦3,500) + 75% store share of ₦1,000 floor (₦750) = ₦4,250
    expect(created.order?.conciergeFeeKobo).toBe(75_000);
    expect(created.order?.deliveryAllowanceKobo).toBe(350_000);
    expect(f.sentWhatsApps).toHaveLength(0);
    expect(f.sentEmails).toHaveLength(0);
    // Partner store queue stays empty until recipient initiates delivery
    expect(
      await listPartnerDeliveriesForStore(f.storeId, {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      }),
    ).toHaveLength(0);

    // 1b. Recipient initiates delivery from /my-list/actions -> moves to `open` & fires Layer 1 store alerts!
    const orderId = created.order!._id!.toHexString();
    const dispatched = await initiatePersonalShopperDispatch(
      "user-zara",
      { orderId },
      {
        repo: f.repo,
        settingsDeps: f.settingsDeps,
        creditsDeps: { store: f.creditsStore },
        alertDeps: {
          repo: f.alertsRepo,
          whatsapp: f.whatsapp,
          emailSender: f.emailSender,
          appOrigin: "https://gumdrup.com",
        },
        now: f.now,
      },
    );
    expect(dispatched.dispatched).toBe(true);
    expect(dispatched.order.status).toBe("open");
    expect(dispatched.alertChannels).toEqual(["whatsapp", "email"]);
    expect(f.sentWhatsApps).toHaveLength(1);
    expect(f.sentEmails).toHaveLength(2); // manager + staff

    // Duplicate settlement for same package is blocked atomically (never double-created or double-alerted)
    const duplicate = await createPersonalShopperOrderOnSettlement(
      {
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        ownerUserId: "user-zara",
        storeId: f.storeId,
        paidOrderReference: "ord-ps-2",
        payerType: "owner",
        feePaidKobo: 2_000_000,
      },
      {
        repo: f.repo,
        settingsDeps: f.settingsDeps,
        alertDeps: {
          repo: f.alertsRepo,
          whatsapp: f.whatsapp,
          emailSender: f.emailSender,
        },
        now: f.now,
      },
    );
    expect(duplicate.created).toBe(false);

    // Deduplicated alert call does not resend
    const dedup = await dispatchNewDeliveryAlerts(created.order!, f.store, {
      repo: f.alertsRepo,
      whatsapp: f.whatsapp,
      emailSender: f.emailSender,
      now: f.now,
    });
    expect(dedup.dispatched).toBe(false);

    // 2. Layer 2 polling returns unclaimed delivery & masks private address/phone until claimed
    const poll = await getPartnerDeliveryAlerts(f.storeId, {
      repo: f.repo,
      now: f.now,
    });
    expect(poll.unclaimedCount).toBe(1);

    const beforeClaim = await listPartnerDeliveriesForStore(f.storeId, {
      repo: f.repo,
      creditsDeps: { store: f.creditsStore },
      carePassDeps: { repo: f.carePassRepo as never },
      now: f.now,
    });
    expect(beforeClaim[0]?.recipientPhone).toBeNull();
    expect(beforeClaim[0]?.deliveryAddress).toBeNull();

    // 3. Layer 3 Escalation fires after 20 minutes unclaimed (once only)
    f.advanceMs(25 * 60 * 1000);
    const esc = await escalateUnclaimedDeliveries({
      repo: f.alertsRepo,
      whatsapp: f.whatsapp,
      emailSender: f.emailSender,
      rootAdminEmails: new Set(["founder@gumdrup.com"]),
      appOrigin: "https://gumdrup.com",
      now: f.now,
    });
    expect(esc).toEqual({ checkedCount: 1, escalatedCount: 1 });
    expect(f.sentWhatsApps).toHaveLength(2);
    expect(f.sentEmails.some((e) => e.to === "founder@gumdrup.com")).toBe(true);

    // Running escalation again does not re-escalate
    const escAgain = await escalateUnclaimedDeliveries({
      repo: f.alertsRepo,
      whatsapp: f.whatsapp,
      emailSender: f.emailSender,
      rootAdminEmails: new Set(["founder@gumdrup.com"]),
      now: f.now,
    });
    expect(escAgain).toEqual({ checkedCount: 0, escalatedCount: 0 });

    // 4. Atomic Claim unlocks phone, WhatsApp chat link, delivery address, basket & Care Credits limit
    const claimed = await claimPersonalShopperOrder(
      orderId,
      f.storeId,
      "concierge@hmedix.example",
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(claimed.status).toBe("claimed");
    expect(claimed.recipientName).toBe("Zara Bello");
    expect(claimed.recipientPhone).toBe("+2348098765432");
    expect(claimed.recipientWhatsappUrl).toContain(
      "https://wa.me/2348098765432?text=",
    );
    expect(claimed.deliveryAddress).toBe("14 3rd Avenue, Maitama, Abuja");
    expect(claimed.availableCreditsKobo).toBe(450_000);
    expect(claimed.basketItems).toHaveLength(1);

    // Second staff member trying to claim same order gets 409 ALREADY_CLAIMED
    await expect(
      claimPersonalShopperOrder(orderId, f.storeId, "manager@hmedix.example", {
        repo: f.repo,
        now: f.now,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "ALREADY_CLAIMED",
    } satisfies Partial<PersonalShopperError>);

    // 5. Status progression: claimed -> shopping -> till verification -> out_for_delivery -> delivered
    const shopping = await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "shopping" },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(shopping.status).toBe("shopping");

    const linked = await attachTillRedemptionToDelivery(
      {
        orderId,
        redemptionId: "redemp-99",
        tillAmountKobo: 450_000,
        tillReceiptPhotoUrl: "https://media.gumdrup.com/receipts/r1.webp",
      },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(linked.redemptionId).toBe("redemp-99");
    expect(linked.tillReceiptPhotoUrl).toBe(
      "https://media.gumdrup.com/receipts/r1.webp",
    );

    const out = await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "out_for_delivery" },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(out.status).toBe("out_for_delivery");

    const delivered = await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "delivered" },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(delivered.status).toBe("delivered");

    // 6. Delivered store concierge share (₦1,500) + distance delivery allowance (₦3,000) + 100% till spend (₦4,500) queue in /admin/payouts!
    f.redemptions.push({
      _id: new ObjectId(),
      ownerUserId: "user-zara",
      recipientFirstName: "Zara",
      packageId: f.pkgId,
      cycleStartDate: "2026-11-29",
      storeId: f.storeId,
      storeName: "H-Medix (Wuse II)",
      cashierEmail: "concierge@hmedix.example",
      requestedAmountKobo: 450_000,
      availableAtRequestKobo: 450_000,
      covered: true,
      crossStoreNotice: false,
      pinHash: null,
      pinSalt: null,
      pinCode: null,
      attempts: 0,
      maxAttempts: 3,
      status: "completed",
      receiptCode: "GD-554433",
      payoutId: null,
      expiresAt: f.now(),
      completedAt: f.now(),
      createdAt: f.now(),
      updatedAt: f.now(),
    });

    const adminPayouts = await listAllStorePayoutsForAdmin({
      repo: f.payoutsRepo,
      now: f.now,
    });
    expect(adminPayouts.pendingGroups).toHaveLength(1);
    expect(adminPayouts.pendingGroups[0]?.pendingDeliveryCount).toBe(1);
    expect(adminPayouts.pendingGroups[0]?.pendingConciergeAllowanceKobo).toBe(
      425_000,
    );
    // ₦4,500 till spend + ₦750 store concierge share + ₦3,500 delivery allowance = ₦8,750 (875_000 kobo)
    expect(adminPayouts.pendingGroups[0]?.pendingTotalKobo).toBe(875_000);

    const settled = await markStorePayoutPaid(
      { storeId: f.storeId, bankTransferReference: "NIP-20261128-999" },
      "founder@gumdrup.com",
      { repo: f.payoutsRepo, now: f.now },
    );
    expect(settled.totalAmountKobo).toBe(875_000);
    expect(settled.redemptionCount).toBe(1);
    expect(settled.deliveryCount).toBe(1);
    expect(settled.conciergeAllowanceTotalKobo).toBe(425_000);
  });

  it("enforces store delivery opt-out, 5 km radius cap, custom store tiers, and capped rider fare adjustment payouts", async () => {
    const f = createPhase5Fixture();

    // 1. Walk-in only store disables Personal Shopper & Delivery
    f.store.offersDelivery = false;
    const walkInOnly = await getRecipientPersonalShopperSummary("user-zara", {
      repo: f.repo,
      settingsDeps: f.settingsDeps,
      now: f.now,
    });
    expect(walkInOnly).toMatchObject({
      eligible: false,
      reason: "store_no_delivery",
    });

    // 2. Out-of-range recipient (> store maxDeliveryRadiusKm) disables delivery
    f.store.offersDelivery = true;
    f.store.maxDeliveryRadiusKm = 2; // Zara is ~2.4 km away
    const outOfRange = await getRecipientPersonalShopperSummary("user-zara", {
      repo: f.repo,
      settingsDeps: f.settingsDeps,
      now: f.now,
    });
    expect(outOfRange).toMatchObject({
      eligible: false,
      reason: "out_of_delivery_range",
    });

    // 3. Store custom delivery tiers override Gumdrup defaults
    f.store.maxDeliveryRadiusKm = 5;
    f.store.deliveryTiersOverride = [{ maxKm: 5, allowanceKobo: 250_000 }];
    const customPriced = await getRecipientPersonalShopperSummary("user-zara", {
      repo: f.repo,
      settingsDeps: f.settingsDeps,
      now: f.now,
    });
    expect(customPriced).toMatchObject({
      eligible: true,
      conciergeFeeKobo: 100_000,
      deliveryFeeKobo: 250_000,
      feeKobo: 350_000,
    });

    // 4. Create & deliver order, then test receipt-backed rider fare top-up + cap + payout
    const created = await createPersonalShopperOrderOnSettlement(
      {
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        ownerUserId: "user-zara",
        storeId: f.storeId,
        paidOrderReference: "ord-ps-adj",
        payerType: "giver",
        feePaidKobo: 350_000,
      },
      { repo: f.repo, settingsDeps: f.settingsDeps, now: f.now },
    );
    const orderId = created.order!._id!.toHexString();
    await recordContributionCredit(
      {
        ownerUserId: "user-zara",
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        amountKobo: 450_000,
        orderReference: "ord-gift-adj",
        payerType: "giver",
      },
      { store: f.creditsStore, now: f.now },
    );
    await initiatePersonalShopperDispatch(
      "user-zara",
      { orderId },
      {
        repo: f.repo,
        settingsDeps: f.settingsDeps,
        creditsDeps: { store: f.creditsStore },
        now: f.now,
      },
    );
    await claimPersonalShopperOrder(orderId, f.storeId, "concierge@hmedix.example", {
      repo: f.repo,
      creditsDeps: { store: f.creditsStore },
      carePassDeps: { repo: f.carePassRepo as never },
      now: f.now,
    });
    await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "out_for_delivery" },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    await advancePersonalShopperOrderStatus(
      { orderId, nextStatus: "delivered" },
      f.storeId,
      {
        repo: f.repo,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );

    // Fare within allowance is rejected
    await expect(
      requestRiderFareAdjustment(
        {
          orderId,
          actualFareKobo: 250_000,
          receiptPhotoUrl: "https://media.gumdrup.com/receipts/bolt1.webp",
        },
        f.storeId,
        "concierge@hmedix.example",
        { repo: f.repo, settingsDeps: f.settingsDeps, now: f.now },
      ),
    ).rejects.toMatchObject({ code: "FARE_WITHIN_ALLOWANCE" });

    // Actual fare ₦6,000 vs ₦2,500 allowance -> ₦3,500 shortfall, capped at ₦2,000 (200_000 kobo)
    const requested = await requestRiderFareAdjustment(
      {
        orderId,
        actualFareKobo: 600_000,
        receiptPhotoUrl: "https://media.gumdrup.com/receipts/bolt2.webp",
        note: "Heavy rain surge on Bolt",
      },
      f.storeId,
      "concierge@hmedix.example",
      {
        repo: f.repo,
        settingsDeps: f.settingsDeps,
        creditsDeps: { store: f.creditsStore },
        carePassDeps: { repo: f.carePassRepo as never },
        now: f.now,
      },
    );
    expect(requested.riderAdjustment).toMatchObject({
      status: "pending",
      actualFareKobo: 600_000,
      requestedTopUpKobo: 200_000,
    });
    expect(requested.approvedRiderAdjustmentKobo).toBe(0);

    const pendingList = await listPendingRiderAdjustmentsForAdmin({
      repo: f.repo,
    });
    expect(pendingList).toHaveLength(1);
    expect(pendingList[0]?.adjustment.requestedTopUpKobo).toBe(200_000);

    // Admin approves the capped ₦2,000 adjustment -> added into pending store payout!
    const reviewed = await reviewRiderFareAdjustment(
      { orderId, decision: "approved" },
      "founder@gumdrup.com",
      { repo: f.repo, settingsDeps: f.settingsDeps, now: f.now },
    );
    expect(reviewed).toMatchObject({
      status: "approved",
      approvedTopUpKobo: 200_000,
    });

    const payoutsAfter = await listAllStorePayoutsForAdmin({
      repo: f.payoutsRepo,
      now: f.now,
    });
    // Concierge ₦750 + Delivery allowance ₦2,500 + Approved rider top-up ₦2,000 = ₦5,250 (525_000 kobo)
    expect(payoutsAfter.pendingGroups[0]?.pendingConciergeAllowanceKobo).toBe(
      525_000,
    );
    expect(payoutsAfter.pendingGroups[0]?.deliveries[0]?.approvedRiderAdjustmentKobo).toBe(
      200_000,
    );
  });

  it("quotes one-off drop-off locations, handles delta top-up settlement, and notifies recipient when cycle is ready", async () => {
    const f = createPhase5Fixture();
    f.store.maxDeliveryRadiusKm = 10;
    await recordContributionCredit(
      {
        ownerUserId: "user-zara",
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        amountKobo: 450_000,
        orderReference: "ord-gift-topup",
        payerType: "giver",
      },
      { store: f.creditsStore, now: f.now },
    );

    // Create Personal Shopper order with pre-paid ₦2,500 allowance (<=3 km tier)
    const created = await createPersonalShopperOrderOnSettlement(
      {
        packageId: f.pkgId,
        cycleStartDate: "2026-11-29",
        ownerUserId: "user-zara",
        storeId: f.storeId,
        paidOrderReference: "ord-ps-topup",
        payerType: "giver",
        feePaidKobo: 350_000,
        deliveryAllowanceKobo: 250_000,
      },
      { repo: f.repo, settingsDeps: f.settingsDeps, now: f.now },
    );
    const orderId = created.order!._id!.toHexString();

    // Actions overview shows 1 pending action (initiate delivery) since basket is full (1/1)
    const overview = await getRecipientActionsOverview("user-zara", {
      repo: f.repo,
      creditsDeps: { store: f.creditsStore },
    });
    expect(overview.canInitiateDelivery).toBe(true);
    expect(overview.pendingActionCount).toBe(1);

    // Notify recipient cycle ready -> sends both email & verified WhatsApp mentioning delivery
    let readyClaimed = false;
    const readyRes = await notifyRecipientCycleReady(f.pkgId, {
      repo: {
        async claimReadyNotification() {
          if (readyClaimed) return null;
          readyClaimed = true;
          return {
            _id: new ObjectId(f.pkgId),
            userId: "user-zara",
            cycleStartDate: "2026-11-29",
            shipDate: "2026-11-27",
            giftingCutoffDate: "2026-11-27",
            city: "Abuja",
            citySlug: "abuja",
            zone: "Maitama",
            status: "locked",
            totalValueKobo: 450_000,
            createdAt: f.now(),
            updatedAt: f.now(),
          };
        },
        async findProfileByUserId() {
          return f.repo.findProfileByUserId("user-zara");
        },
        async findUserEmailById() {
          return "zara@example.com";
        },
        async findPersonalShopperByPackageId(pid) {
          return f.repo.findByPackageId(pid);
        },
      },
      emailSender: f.emailSender,
      whatsapp: f.whatsapp,
      creditsDeps: { store: f.creditsStore },
      appOrigin: "https://gumdrup.com",
      now: f.now,
    });
    expect(readyRes).toEqual({
      notified: true,
      channels: ["email", "whatsapp"],
      hasShopper: true,
    });

    // Quote a further one-off work address (~5 km straight -> 7.5 km road -> ₦4,500 tier, +₦2,000 delta)
    const quote = await quotePersonalShopperDropoff(
      "user-zara",
      {
        orderId,
        location: {
          formattedAddress: "Plot 22 Central Business District, Abuja",
          area: "Central Area",
          city: "Abuja",
          lat: 9.0578,
          lng: 7.4951,
        },
      },
      { repo: f.repo, settingsDeps: f.settingsDeps },
    );
    expect(quote.inRange).toBe(true);
    expect(quote.deltaKobo).toBeGreaterThan(0);

    // Direct dispatch without paying delta is rejected with TOPUP_REQUIRED (402)
    await expect(
      initiatePersonalShopperDispatch(
        "user-zara",
        {
          orderId,
          customLocation: {
            formattedAddress: "Plot 22 Central Business District, Abuja",
            area: "Central Area",
            city: "Abuja",
            lat: 9.0578,
            lng: 7.4951,
          },
        },
        {
          repo: f.repo,
          settingsDeps: f.settingsDeps,
          creditsDeps: { store: f.creditsStore },
          now: f.now,
        },
      ),
    ).rejects.toMatchObject({ status: 402, code: "TOPUP_REQUIRED" });

    // Save pending top-up and complete on webhook settlement -> updates one-off address & dispatches!
    await f.repo.savePendingTopUp!({
      id: orderId,
      ownerUserId: "user-zara",
      pendingTopUp: {
        reference: "gd_topup_test1",
        deltaKobo: quote.deltaKobo,
        deliveryAddress: "Plot 22 Central Business District, Abuja",
        deliveryArea: "Central Area",
        deliveryCity: "Abuja",
        distanceKm: quote.distanceKm,
        newDeliveryAllowanceKobo: quote.newAllowanceKobo,
        createdAt: f.now(),
      },
      now: f.now(),
    });
    const completed = await completeDeliveryTopUpAndDispatch(
      orderId,
      "gd_topup_test1",
      {
        repo: f.repo,
        alertDeps: {
          repo: f.alertsRepo,
          whatsapp: f.whatsapp,
          emailSender: f.emailSender,
          appOrigin: "https://gumdrup.com",
        },
        now: f.now,
      },
    );
    expect(completed.dispatched).toBe(true);
    expect(completed.order?.status).toBe("open");
    expect(completed.order?.customLocationUsed).toBe(true);
    expect(completed.order?.deliveryArea).toBe("Central Area");
    expect(completed.order?.deliveryAllowanceKobo).toBe(quote.newAllowanceKobo);
  });
});
