import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { createInMemoryStoreCreditStore } from "@/lib/credits/ledger";
import type { RecipientProfileDocument } from "@/lib/db/collections";
import { createMemoryGiftStore } from "@/lib/gifting/in-memory";
import { createCheckout, handlePaymentWebhook, holdItem, type GiftingDeps } from "@/lib/gifting/service";
import { createFakePaymentProvider, FAKE_SIGNATURE_HEADER, signFakeEvent } from "@/lib/payments/fake";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { buildBasket } from "@/lib/lists/test-fixtures";

/**
 * Load & concurrency test for holds, split checkout, and payment webhooks.
 * 50 concurrent givers race for a 4-item list, then every winning payment's
 * webhook is replayed 5 times concurrently.
 */
describe("Phase 6 load test: checkout, holds, and webhook concurrency", () => {
  it("handles 50 concurrent browsers racing for 4 items with exactly 4 winners, one split each, and one credit per payment", async () => {
    const now = new Date("2026-11-12T10:00:00.000Z");
    const store = buildActiveStore({ name: "Load Pharmacy", subaccountCode: "RS_LOAD" });
    const storeId = store._id!.toHexString();
    const products: StoreProductDto[] = Array.from({ length: 4 }, (_, i) => ({
      id: new ObjectId().toHexString(),
      storeId,
      storeName: "Load Pharmacy",
      categoryId: "cat",
      categoryName: "Care",
      name: `Care Item ${i + 1}`,
      description: "",
      brandName: null,
      photoUrl: "",
      priceKobo: 320_000 + i * 50_000,
      inStock: true,
      sku: null,
      photoFlagged: false,
      approvalStatus: "approved",
      rejectionReason: null,
      active: true,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }));

    const profile: RecipientProfileDocument = {
      _id: new ObjectId(),
      userId: "user-zara",
      name: "Zara",
      phone: "+2348030000000",
      whatsappPhone: "+2348030000000",
      whatsappVerified: true,
      username: "zara.load",
      usernameNormalized: "zara.load",
      usernameChangedAt: null,
      restockDate: "2026-12-03",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse",
      address: { street: "1 Test Rd", area: "Wuse" },
      waitlistedCity: null,
      headerImage: null,
      createdAt: now,
      updatedAt: now,
    };

    const basket = buildBasket({ recipientId: "user-zara", storeId, storeName: "Load Pharmacy" });
    const basketId = basket._id!.toHexString();
    const { store: giftStore, db } = createMemoryGiftStore({
      profiles: [profile],
      stores: [store],
      baskets: [basket],
      wishlists: new Map([
        [
          "user-zara",
          { userId: "user-zara", items: products.map((p) => ({ basketId, productId: p.id, storeId, addedAt: now })), updatedAt: now },
        ],
      ]),
    });

    const settingsDeps: SettingsServiceDeps = {
      store: {
        readAll: async () => Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })),
        upsertMany: async () => {},
        insertAuditLogs: async () => {},
        listAuditLogs: async () => [],
      },
      useCache: false,
    };
    const ledger = createInMemoryStoreCreditStore();
    const provider = createFakePaymentProvider({ secret: "load-test-secret", baseUrl: "http://localhost:3000" });
    let seq = 0;
    const deps: GiftingDeps = {
      store: giftStore,
      settingsDeps,
      creditsDeps: { store: ledger, now: () => now },
      findApprovedStoreProductsByIds: async (ids) => products.filter((p) => ids.includes(p.id)),
      provider,
      now: () => now,
      randomId: () => `load_ord_${++seq}`,
    };

    const startMs = Date.now();

    const holdResults = await Promise.all(
      Array.from({ length: 50 }, (_, idx) => {
        const token = `giver_tok_${idx}`;
        return holdItem("zara.load", token, products[idx % products.length]!.id, deps).then(
          () => ({ won: true as const, token, idx }),
          () => ({ won: false as const, token, idx }),
        );
      }),
    );
    const winners = holdResults.filter((r) => r.won);
    expect(winners).toHaveLength(4);

    const checkouts = await Promise.all(
      winners.map((w) =>
        createCheckout(
          "zara.load",
          w.token,
          { anonymous: false, giverName: `Giver ${w.idx}`, email: `giver${w.idx}@example.com`, remindNextCycle: true },
          { returnOrigin: "http://localhost:3000" },
          deps,
        ),
      ),
    );
    expect(checkouts).toHaveLength(4);
    // Every payment was initialised as a split to the store's subaccount.
    expect(provider.payments).toHaveLength(4);
    expect(provider.payments.every((p) => p.split?.subaccountCode === "RS_LOAD")).toBe(true);

    const webhookTasks = checkouts.flatMap((c) => {
      const order = db.orders.find((o) => o.reference === c.reference)!;
      const signed = signFakeEvent(
        { eventId: `evt_${c.reference}`, type: "payment.succeeded", reference: c.reference, amountKobo: order.totalKobo, providerPaymentId: `pay_${c.reference}`,
          split: { status: "applied", subaccountCode: order.splitSnapshot.subaccountCode, storeAmountKobo: order.storeShareKobo } },
        "load-test-secret",
      );
      const headers = new Headers({ [FAKE_SIGNATURE_HEADER]: signed.signature });
      return Array.from({ length: 5 }, () => handlePaymentWebhook(signed.body, headers, deps));
    });
    const outcomes = await Promise.all(webhookTasks);
    expect(outcomes.every((o) => o.status === 200)).toBe(true);

    expect(db.giftItems.filter((i) => i.status === "gifted")).toHaveLength(4);
    expect(db.orders.every((o) => o.status === "paid")).toBe(true);
    expect(db.reminderConsents).toHaveLength(4);
    // 20 concurrent webhook deliveries → exactly one credit per payment.
    expect(ledger.entries.filter((e) => e.type === "credit")).toHaveLength(4);
    expect(ledger.entries.reduce((s, e) => s + e.amountKobo, 0)).toBe(products.reduce((s, p) => s + p.priceKobo, 0));
    expect(db.refundDues).toHaveLength(0);

    expect(Date.now() - startMs).toBeLessThan(3_000);
  });
});
