import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { CatalogueServiceDeps } from "@/lib/catalogue/service";
import type {
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  RefundDueDocument,
  ReminderConsentDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import {
  createCheckout,
  handlePaymentWebhook,
  holdItem,
  type GiftingDeps,
} from "@/lib/gifting/service";
import type { GiftStore } from "@/lib/gifting/store";
import {
  createFakePaymentProvider,
  FAKE_SIGNATURE_HEADER,
  signFakeEvent,
} from "@/lib/payments/fake";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";

/**
 * Phase 6 load & concurrency test for holds, checkout, and payment webhooks.
 * Simulates 50 concurrent givers racing for a 4-item list, then concurrently
 * replaying webhooks for every winning checkout.
 */
describe("Phase 6 load test: checkout, holds, and webhook concurrency", () => {
  it("handles 50 concurrent browsers racing for 4 items with exactly 4 winners, zero double-gifts, and delivery charged once", async () => {
    const now = new Date("2026-11-12T10:00:00.000Z");
    const productIds = [
      new ObjectId(),
      new ObjectId(),
      new ObjectId(),
      new ObjectId(),
    ];

    const profile: RecipientProfileDocument = {
      _id: new ObjectId(),
      userId: "user-load",
      name: "Zara",
      phone: "+2348031234567",
      username: "zara.load",
      usernameNormalized: "zara.load",
      usernameChangedAt: null,
      lastPeriodStartDate: "2026-11-01",
      cycleLengthDays: 28,
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      address: { street: "10 Crescent", area: "Wuse II" },
      waitlistedCity: null,
      headerImage: null,
      createdAt: now,
      updatedAt: now,
    };

    const wishlist: WishlistDocument = {
      userId: "user-load",
      items: productIds.map((id) => ({ productId: id.toHexString(), addedAt: now })),
      updatedAt: now,
    };

    const packages: PackageDocument[] = [];
    const giftItems: GiftItemDocument[] = [];
    const orders: OrderDocument[] = [];
    const paymentEvents = new Set<string>();
    const refundDues: RefundDueDocument[] = [];
    const reminderConsents: ReminderConsentDocument[] = [];

    const store: GiftStore = {
      async findProfileByUsername(u) {
        return u === profile.usernameNormalized ? profile : null;
      },
      async findProfileByUserId(id) {
        return id === profile.userId ? profile : null;
      },
      async findRedirect() {
        return null;
      },
      async findWishlist() {
        return wishlist;
      },
      async upsertPackage(input) {
        let pkg = packages.find(
          (p) => p.userId === input.userId && p.cycleStartDate === input.cycleStartDate,
        );
        if (!pkg) {
          pkg = {
            _id: new ObjectId(),
            userId: input.userId,
            cycleStartDate: input.cycleStartDate,
            shipDate: input.shipDate,
            giftingCutoffDate: input.giftingCutoffDate,
            city: input.city,
            citySlug: input.citySlug,
            zone: input.zone,
            status: "open",
            fulfilmentStatus: "collecting",
            totalValueKobo: 0,
            deliveryCoveredByOrderId: null,
            createdAt: input.now,
            updatedAt: input.now,
          };
          packages.push(pkg);
        }
        return pkg;
      },
      async findPackageById(id) {
        return packages.find((p) => p._id?.toHexString() === id) ?? null;
      },
      async claimDelivery(packageId, orderId, ts) {
        const pkg = packages.find((p) => p._id?.toHexString() === packageId);
        if (!pkg) return false;
        if (
          pkg.deliveryCoveredByOrderId &&
          pkg.deliveryCoveredByOrderId !== orderId
        ) {
          return false;
        }
        pkg.deliveryCoveredByOrderId = orderId;
        pkg.updatedAt = ts;
        return true;
      },
      async claimPackaging({
        packageId,
        orderId,
        packagingOptionId,
        packagingOptionName,
        packagingPriceKobo,
        packagingImageUrl,
        now: ts,
      }) {
        const pkg = packages.find((p) => p._id?.toHexString() === packageId);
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
        pkg.updatedAt = ts;
        return true;
      },
      async ensureItems(packageId, ids, ts) {
        for (const productId of ids) {
          if (!giftItems.some((i) => i.packageId === packageId && i.productId === productId)) {
            giftItems.push({
              _id: new ObjectId(),
              packageId,
              productId,
              status: "free",
              holdToken: null,
              holdExpiresAt: null,
              orderId: null,
              giftedAt: null,
              updatedAt: ts,
            });
          }
        }
      },
      async listItems(packageId) {
        return giftItems.filter((i) => i.packageId === packageId).map((i) => ({ ...i }));
      },
      async claimHold({ packageId, productId, token, now: ts, expiresAt }) {
        const slot = giftItems.find(
          (i) => i.packageId === packageId && i.productId === productId,
        );
        if (!slot) return false;
        const free =
          slot.status === "free" ||
          (slot.status === "held" &&
            slot.holdExpiresAt !== null &&
            slot.holdExpiresAt.getTime() <= ts.getTime()) ||
          (slot.status === "held" && slot.holdToken === token);
        if (!free) return false;
        slot.status = "held";
        slot.holdToken = token;
        slot.holdExpiresAt = expiresAt;
        slot.updatedAt = ts;
        return true;
      },
      async releaseHold(packageId, productId, token) {
        const slot = giftItems.find(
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
        for (const slot of giftItems) {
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
      async extendHolds({ packageId, token, now: ts, expiresAt }) {
        for (const slot of giftItems) {
          if (
            slot.packageId === packageId &&
            slot.status === "held" &&
            slot.holdToken === token &&
            slot.holdExpiresAt !== null &&
            slot.holdExpiresAt.getTime() > ts.getTime()
          ) {
            slot.holdExpiresAt = expiresAt;
            slot.updatedAt = ts;
          }
        }
      },
      async markGifted({ packageId, productId, token, orderId, now: ts }) {
        const slot = giftItems.find(
          (i) => i.packageId === packageId && i.productId === productId,
        );
        if (!slot) return false;
        const ok =
          (slot.status === "gifted" && slot.orderId === orderId) ||
          slot.status === "free" ||
          (slot.status === "held" &&
            slot.holdExpiresAt !== null &&
            slot.holdExpiresAt.getTime() <= ts.getTime()) ||
          (token !== null && slot.status === "held" && slot.holdToken === token);
        if (!ok) return false;
        slot.status = "gifted";
        slot.orderId = orderId;
        slot.giftedAt = ts;
        slot.holdToken = null;
        slot.holdExpiresAt = null;
        slot.updatedAt = ts;
        return true;
      },
      async insertOrder(order) {
        const stored = { ...order, _id: new ObjectId() };
        orders.push(stored);
        return stored;
      },
      async findOrderByReference(ref) {
        const found = orders.find((o) => o.reference === ref);
        return found ? { ...found, lines: found.lines.map((l) => ({ ...l })) } : null;
      },
      async setOrderSession(ref, sess) {
        const found = orders.find((o) => o.reference === ref);
        if (found) found.providerSessionId = sess;
      },
      async markOrderPaid(ref, ts) {
        const found = orders.find((o) => o.reference === ref && o.status === "pending");
        if (!found) return null;
        found.status = "paid";
        found.paidAt = ts;
        return { ...found, lines: found.lines.map((l) => ({ ...l })) };
      },
      async markOrderFailed(ref) {
        const found = orders.find((o) => o.reference === ref && o.status === "pending");
        if (!found) return null;
        found.status = "failed";
        return found;
      },
      async markOrderNeedsReview(ref) {
        const found = orders.find((o) => o.reference === ref && o.status === "pending");
        if (found) found.status = "needs_review";
      },
      async updateOrderLines(ref, patch) {
        const found = orders.find((o) => o.reference === ref);
        if (found) {
          found.lines = patch.lines.map((l) => ({ ...l }));
          found.packageId = patch.packageId;
        }
      },
      async recordPaymentEvent(evt) {
        if (paymentEvents.has(evt.eventId)) return false;
        paymentEvents.add(evt.eventId);
        return true;
      },
      async insertRefundDue(due) {
        const dup = refundDues.some(
          (d) =>
            d.orderId === due.orderId &&
            d.kind === due.kind &&
            d.productId === due.productId,
        );
        if (!dup) refundDues.push({ ...due, _id: new ObjectId() });
      },
      async listRefundDues() {
        return refundDues;
      },
      async listRefundDuesForOrder(orderId) {
        return refundDues.filter((d) => d.orderId === orderId);
      },
      async findRefundDue() {
        return null;
      },
      async resolveRefundDue() {
        return false;
      },
      async insertReminderConsent(c) {
        if (!reminderConsents.some((x) => x.orderId === c.orderId)) {
          reminderConsents.push(c);
        }
      },
    };

    const settingsDeps: SettingsServiceDeps = {
      store: {
        readAll: async () =>
          Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })),
        upsertMany: async () => {},
        insertAuditLogs: async () => {},
        listAuditLogs: async () => [],
      },
      useCache: false,
    };

    const catalogueDocs = productIds.map((id, i) => ({
      _id: id,
      slug: `item-${i}`,
      name: `Care Item ${i + 1}`,
      description: "Care item",
      photoUrl: "",
      active: true,
      cityPricesKobo: { abuja: 320_000 + i * 50_000 },
      createdAt: now,
      updatedAt: now,
    }));

    const catalogueDeps: CatalogueServiceDeps = {
      store: {
        listAll: async () => catalogueDocs,
        seedIfEmpty: async () => {},
        upsert: async () => catalogueDocs[0]!,
      },
    };

    let seq = 0;
    const provider = createFakePaymentProvider({
      secret: "load-test-secret",
      baseUrl: "http://localhost:3000",
    });

    const deps: GiftingDeps = {
      store,
      settingsDeps,
      catalogueDeps,
      provider,
      now: () => now,
      randomId: () => `load_ord_${++seq}`,
    };

    const startMs = Date.now();

    // 50 concurrent givers racing across the 4 items (12-13 racing per item).
    const holdAttempts = Array.from({ length: 50 }, (_, idx) => {
      const token = `giver_tok_${idx}`;
      const productId = productIds[idx % productIds.length]!.toHexString();
      return holdItem("zara.load", token, productId, deps).then(
        () => ({ won: true as const, token, idx }),
        () => ({ won: false as const, token, idx }),
      );
    });

    const holdResults = await Promise.all(holdAttempts);
    const winners = holdResults.filter((r) => r.won);
    const losers = holdResults.filter((r) => !r.won);

    expect(winners).toHaveLength(4);
    expect(losers).toHaveLength(46);

    // All 4 winners start checkout concurrently.
    const checkouts = await Promise.all(
      winners.map((w) =>
        createCheckout(
          "zara.load",
          w.token,
          {
            anonymous: false,
            giverName: `Giver ${w.idx}`,
            email: `giver${w.idx}@example.com`,
            remindNextCycle: true,
          },
          { returnOrigin: "http://localhost:3000" },
          deps,
        ),
      ),
    );
    expect(checkouts).toHaveLength(4);

    // Replay each winning webhook 5 times concurrently (20 concurrent webhook deliveries).
    const webhookTasks = checkouts.flatMap((c) => {
      const order = orders.find((o) => o.reference === c.reference)!;
      const signed = signFakeEvent(
        {
          eventId: `evt_${c.reference}`,
          type: "payment.succeeded",
          reference: c.reference,
          amountKobo: order.totalKobo,
          providerPaymentId: `pay_${c.reference}`,
        },
        "load-test-secret",
      );
      const headers = new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature });
      return Array.from({ length: 5 }, () =>
        handlePaymentWebhook(signed.body, headers, deps),
      );
    });

    const webhookOutcomes = await Promise.all(webhookTasks);
    expect(webhookOutcomes.every((o) => o.status === 200)).toBe(true);

    // Every single one of the 4 items is gifted exactly once.
    expect(giftItems.filter((i) => i.status === "gifted")).toHaveLength(4);
    expect(orders.every((o) => o.status === "paid")).toBe(true);
    expect(reminderConsents).toHaveLength(4);

    // Exactly ONE order claimed delivery on the package; the other 3 concurrent checkouts
    // that also paid delivery cleanly recorded a single delivery_not_needed refund due each.
    expect(packages[0]?.deliveryCoveredByOrderId).toBeTruthy();
    const deliveryRefunds = refundDues.filter(
      (d) => d.kind === "delivery_not_needed",
    );
    expect(deliveryRefunds).toHaveLength(3);
    const packagingRefunds = refundDues.filter(
      (d) => d.kind === "packaging_not_needed",
    );
    expect(packagingRefunds).toHaveLength(3);
    expect(packages[0]?.packagingCoveredByOrderId).toBeTruthy();
    expect(
      refundDues.filter((d) => d.kind === "item_unavailable"),
    ).toHaveLength(0);

    // Sanity latency check: entire 50-user burst + 20 webhook replays completes quickly.
    expect(Date.now() - startMs).toBeLessThan(3_000);
  });
});
