import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { handleDeleteOwnerAccount } from "@/app/api/me/account/handlers";
import { handleGetOwnerHistory } from "@/app/api/me/history/handlers";
import type { CatalogueServiceDeps } from "@/lib/catalogue/service";
import type {
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import {
  deleteOwnerAccountAndData,
  getOwnerHistory,
  getSelfBuyCheckoutView,
  type RecordsServiceDeps,
  type RecordsStore,
} from "./service";

function makeRecordsFixture() {
  const now = new Date("2026-11-16T10:00:00.000Z");
  const pkg1Id = new ObjectId();
  const pkg2Id = new ObjectId();
  const prod1Id = new ObjectId();
  const prod2Id = new ObjectId();

  let profile: RecipientProfileDocument | null = {
    _id: new ObjectId(),
    userId: "user-ada",
    name: "Ada",
    phone: "+2348031234567",
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    lastPeriodStartDate: "2026-11-01",
    cycleLengthDays: 28,
    city: "Lagos",
    citySlug: "lagos",
    zone: "Lekki",
    address: { street: "14 Admiralty Way", area: "Lekki" },
    waitlistedCity: null,
    headerImage: null,
    showTopCarerPublicly: false,
    selfBuyReminderConsent: null,
    createdAt: now,
    updatedAt: now,
  };

  let wishlist: WishlistDocument | null = {
    userId: "user-ada",
    items: [
      { productId: prod1Id.toHexString(), addedAt: now },
      { productId: prod2Id.toHexString(), addedAt: now },
    ],
    updatedAt: now,
  };

  let userRecord = {
    email: "ada@example.com",
    name: "Ada" as string | null,
  };

  const packages: PackageDocument[] = [
    {
      _id: pkg2Id,
      userId: "user-ada",
      cycleStartDate: "2026-11-29",
      shipDate: "2026-11-25",
      giftingCutoffDate: "2026-11-20",
      city: "Lagos",
      citySlug: "lagos",
      zone: "Lekki",
      status: "open",
      fulfilmentStatus: "collecting",
      totalValueKobo: 320_000,
      deliveryCoveredByOrderId: "ord-friend",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: pkg1Id,
      userId: "user-ada",
      cycleStartDate: "2026-10-29",
      shipDate: "2026-10-25",
      giftingCutoffDate: "2026-10-20",
      city: "Lagos",
      citySlug: "lagos",
      zone: "Lekki",
      status: "delivered",
      fulfilmentStatus: "delivered",
      totalValueKobo: 970_000,
      deliveryCoveredByOrderId: "ord-old",
      createdAt: new Date("2026-10-15T10:00:00.000Z"),
      updatedAt: new Date("2026-10-25T10:00:00.000Z"),
    },
  ];

  const giftItems: GiftItemDocument[] = [
    // Friend already paid for prod1 in current package; prod2 is still unpaid!
    {
      packageId: pkg2Id.toHexString(),
      productId: prod1Id.toHexString(),
      status: "gifted",
      holdToken: null,
      holdExpiresAt: null,
      orderId: "ord-friend",
      giftedAt: now,
      updatedAt: now,
    },
    {
      packageId: pkg2Id.toHexString(),
      productId: prod2Id.toHexString(),
      status: "free",
      holdToken: null,
      holdExpiresAt: null,
      orderId: null,
      giftedAt: null,
      updatedAt: now,
    },
  ];

  const orders: OrderDocument[] = [
    {
      _id: new ObjectId(),
      reference: "ord-friend",
      packageId: pkg2Id.toHexString(),
      ownerUserId: "user-ada",
      payerType: "giver",
      status: "paid",
      holdToken: "tok",
      giver: {
        displayName: "Tunde",
        anonymous: false,
        note: "Thinking of you",
        email: "tunde@example.com",
      },
      lines: [
        {
          productId: prod1Id.toHexString(),
          name: "Organic Pads",
          priceKobo: 320_000,
          serviceFeeKobo: 95_000,
          status: "gifted",
          packageId: pkg2Id.toHexString(),
        },
      ],
      itemsSubtotalKobo: 320_000,
      serviceFeeKobo: 95_000,
      deliveryFeeKobo: 250_000,
      deliveryIncluded: true,
      totalKobo: 665_000,
      snapshot: {
        serviceFeeTiers: DEFAULT_SETTINGS.serviceFeeTiers,
        deliveryFeeKobo: 250_000,
        itemsPerBasket: 6,
        holdMinutes: 10,
        paymentHoldMinutes: 15,
      },
      reminderConsent: null,
      provider: "fake",
      providerSessionId: "s1",
      createdAt: now,
      paidAt: now,
    },
    {
      _id: new ObjectId(),
      reference: "ord-self",
      packageId: pkg1Id.toHexString(),
      ownerUserId: "user-ada",
      payerType: "owner",
      status: "paid",
      holdToken: "tok2",
      giver: {
        displayName: "Ada",
        anonymous: false,
        note: null,
        email: "ada@example.com",
      },
      lines: [
        {
          productId: prod2Id.toHexString(),
          name: "Warming Patch",
          priceKobo: 650_000,
          serviceFeeKobo: 190_000,
          status: "gifted",
          packageId: pkg1Id.toHexString(),
        },
      ],
      itemsSubtotalKobo: 650_000,
      serviceFeeKobo: 190_000,
      deliveryFeeKobo: 0,
      deliveryIncluded: false,
      totalKobo: 840_000,
      snapshot: {
        serviceFeeTiers: DEFAULT_SETTINGS.serviceFeeTiers,
        deliveryFeeKobo: 250_000,
        itemsPerBasket: 6,
        holdMinutes: 10,
        paymentHoldMinutes: 15,
      },
      reminderConsent: null,
      provider: "fake",
      providerSessionId: "s2",
      createdAt: new Date("2026-10-18T10:00:00.000Z"),
      paidAt: new Date("2026-10-18T10:00:00.000Z"),
    },
    {
      _id: new ObjectId(),
      reference: "ord-anon",
      packageId: pkg1Id.toHexString(),
      ownerUserId: "user-ada",
      payerType: "giver",
      status: "paid",
      holdToken: "tok3",
      giver: {
        displayName: null,
        anonymous: true,
        note: "Stay cosy",
        email: "anon@example.com",
      },
      lines: [
        {
          productId: prod1Id.toHexString(),
          name: "Organic Pads",
          priceKobo: 320_000,
          serviceFeeKobo: 95_000,
          status: "gifted",
          packageId: pkg1Id.toHexString(),
        },
      ],
      itemsSubtotalKobo: 320_000,
      serviceFeeKobo: 95_000,
      deliveryFeeKobo: 250_000,
      deliveryIncluded: true,
      totalKobo: 665_000,
      snapshot: {
        serviceFeeTiers: DEFAULT_SETTINGS.serviceFeeTiers,
        deliveryFeeKobo: 250_000,
        itemsPerBasket: 6,
        holdMinutes: 10,
        paymentHoldMinutes: 15,
      },
      reminderConsent: null,
      provider: "fake",
      providerSessionId: "s3",
      createdAt: new Date("2026-10-17T10:00:00.000Z"),
      paidAt: new Date("2026-10-17T10:00:00.000Z"),
    },
  ];

  const store: RecordsStore = {
    async findProfileByUserId(userId) {
      return profile && profile.userId === userId ? profile : null;
    },
    async listPackagesForOwner(userId) {
      return packages
        .filter((p) => p.userId === userId)
        .sort((a, b) => b.shipDate.localeCompare(a.shipDate));
    },
    async listPaidOrdersForOwner(userId) {
      return orders.filter((o) => o.ownerUserId === userId && o.status === "paid");
    },
    async findWishlist(userId) {
      return wishlist && wishlist.userId === userId ? wishlist : null;
    },
    async upsertPackage(input) {
      return (
        packages.find(
          (p) => p.userId === input.userId && p.cycleStartDate === input.cycleStartDate,
        ) ?? packages[0]!
      );
    },
    async listGiftItems(packageId) {
      return giftItems.filter((i) => i.packageId === packageId);
    },
    async updateProfilePreferences(userId, patch) {
      if (profile && profile.userId === userId) {
        if (typeof patch.showTopCarerPublicly === "boolean") {
          profile.showTopCarerPublicly = patch.showTopCarerPublicly;
        }
        if (patch.selfBuyReminderConsent !== undefined) {
          profile.selfBuyReminderConsent = patch.selfBuyReminderConsent;
        }
      }
    },
    async deleteOwnerPersonalData(userId) {
      if (profile?.userId === userId) profile = null;
      if (wishlist?.userId === userId) wishlist = null;
      userRecord = {
        email: `deleted-${userId}@deleted.gumdrup.invalid`,
        name: null,
      };
    },
  };

  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () =>
        Object.entries({
          ...DEFAULT_SETTINGS,
          serviceFeePercent: 5,
          serviceFeeMinKobo: 25_000,
        }).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };

  const products = [
    {
      _id: prod1Id,
      slug: "pads",
      name: "Organic Pads",
      description: "Soft pads",
      photoUrl: "",
      active: true,
      cityPricesKobo: { lagos: 320_000 },
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: prod2Id,
      slug: "patch",
      name: "Warming Patch",
      description: "Cosy warmth",
      photoUrl: "",
      active: true,
      cityPricesKobo: { lagos: 650_000 },
      createdAt: now,
      updatedAt: now,
    },
  ];

  const catalogueDeps: CatalogueServiceDeps = {
    store: {
      listAll: async () => products,
      seedIfEmpty: async () => {},
      upsert: async () => products[0]!,
    },
  };

  const deps: RecordsServiceDeps = {
    store,
    settingsDeps,
    catalogueDeps,
    now: () => now,
  };

  return {
    deps,
    prod1Id: prod1Id.toHexString(),
    prod2Id: prod2Id.toHexString(),
    getProfile: () => profile,
    getWishlist: () => wishlist,
    getUser: () => userRecord,
    getOrders: () => orders,
  };
}

describe("Phase 5 history, self-buy view, auth isolation, and deletion", () => {
  it("shows newest-first packages with right giver labels ('From you', 'Someone kind', named) and NEVER exposes amounts", async () => {
    const { deps } = makeRecordsFixture();

    const history = await getOwnerHistory("user-ada", deps);
    expect(history.packages).toHaveLength(2);
    expect(history.packages[0]?.shipDate).toBe("2026-11-25");
    expect(history.packages[1]?.shipDate).toBe("2026-10-25");

    expect(history.packages[0]?.items[0]?.giverLabel).toBe("Tunde");
    const olderLabels = history.packages[1]?.items.map((i) => i.giverLabel).sort();
    expect(olderLabels).toEqual(["From you", "Someone kind"]);

    // Top Carer counts Tunde (1 cycle) and excludes Ada's self-purchase & anonymous giver.
    expect(history.topCarer).toEqual({ displayName: "Tunde", cyclesCount: 1 });

    // Privacy check: history payload contains ZERO prices or amounts.
    const serialized = JSON.stringify(history).toLowerCase();
    expect(serialized).not.toContain("320000");
    expect(serialized).not.toContain("650000");
    expect(serialized).not.toContain("665000");
    expect(serialized).not.toContain("kobo");
    expect(serialized).not.toContain("price");
  });

  it("shows only unpaid items in self-buy checkout (dropping friend-paid items) with prices visible and delivery covered once", async () => {
    const { deps, prod2Id } = makeRecordsFixture();

    const view = await getSelfBuyCheckoutView(
      { ownerUserId: "user-ada", ownerEmail: "ada@example.com" },
      deps,
    );
    expect(view).not.toBeNull();
    // prod1 was already gifted by Tunde, so ONLY prod2 appears in her self-buy checkout.
    expect(view?.unpaidItems.map((i) => i.productId)).toEqual([prod2Id]);
    expect(view?.unpaidItems[0]?.priceKobo).toBe(650_000);
    // Under Care Credits pricing: ₦6,500 item + 5% (₦325) service fee, ₦0 delivery, ₦0 packaging.
    expect(view?.deliveryCovered).toBe(true);
    expect(view?.defaultTotals.deliveryIncluded).toBe(false);
    expect(view?.defaultTotals.deliveryFeeKobo).toBe(0);
    expect(view?.defaultTotals.totalKobo).toBe(650_000 + 32_500);
  });

  it("blocks unauthenticated callers on history/deletion APIs and deletes all personal data while preserving accounting orders", async () => {
    const { deps, getProfile, getWishlist, getUser, getOrders } = makeRecordsFixture();

    const unauthHistory = await handleGetOwnerHistory({
      guard: { getSession: async () => null },
      records: deps,
    });
    expect(unauthHistory.status).toBe(401);

    const unauthDelete = await handleDeleteOwnerAccount(
      new Request("http://localhost:3000/api/me/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      }),
      {
        guard: { getSession: async () => null },
        records: deps,
      },
    );
    expect(unauthDelete.status).toBe(401);

    await deleteOwnerAccountAndData("user-ada", deps);

    expect(getProfile()).toBeNull();
    expect(getWishlist()).toBeNull();
    expect(getUser().name).toBeNull();
    expect(getUser().email).toContain("@deleted.gumdrup.invalid");
    // Accounting orders remain intact.
    expect(getOrders()).toHaveLength(3);
  });
});
