import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { handleDeleteOwnerAccount } from "@/app/api/me/account/handlers";
import { handleGetOwnerHistory } from "@/app/api/me/history/handlers";
import type {
  GiftItemDocument,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import { buildPaidOrder } from "@/lib/gifting/test-fixtures";
import { buildBasket } from "@/lib/lists/test-fixtures";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { StoreProductDto } from "@/lib/stores/products";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import {
  deleteOwnerAccountAndData,
  getOwnerHistory,
  getSelfBuyCheckoutView,
  type RecordsServiceDeps,
  type RecordsStore,
} from "./service";

const BASKET_HEX = "aaaaaaaaaaaaaaaaaaaaaaaa";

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
    restockDate: "2026-11-29",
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

  const storeId = "store-lekki";
  let wishlist: WishlistDocument | null = {
    userId: "user-ada",
    items: [
      { basketId: BASKET_HEX, productId: prod1Id.toHexString(), addedAt: now },
      { basketId: BASKET_HEX, productId: prod2Id.toHexString(), addedAt: now },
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

  const line = (productId: ObjectId, name: string, priceKobo: number, packageId: ObjectId) => ({
    productId: productId.toHexString(),
    name,
    priceKobo,
    status: "gifted" as const,
    packageId: packageId.toHexString(),
  });
  const orders: OrderDocument[] = [
    buildPaidOrder({
      reference: "ord-friend",
      packageId: pkg2Id.toHexString(),
      ownerUserId: "user-ada",
      goodsKobo: 320_000,
      serviceChargeKobo: 27_200,
      giver: { displayName: "Tunde", anonymous: false, note: "Thinking of you", email: "tunde@example.com" },
      lines: [line(prod1Id, "Organic Pads", 320_000, pkg2Id)],
      createdAt: now,
      paidAt: now,
    }),
    buildPaidOrder({
      reference: "ord-self",
      packageId: pkg1Id.toHexString(),
      ownerUserId: "user-ada",
      payerType: "owner",
      goodsKobo: 650_000,
      serviceChargeKobo: 55_250,
      giver: { displayName: "Ada", anonymous: false, note: null, email: "ada@example.com" },
      lines: [line(prod2Id, "Warming Patch", 650_000, pkg1Id)],
      createdAt: new Date("2026-10-18T10:00:00.000Z"),
      paidAt: new Date("2026-10-18T10:00:00.000Z"),
    }),
    buildPaidOrder({
      reference: "ord-anon",
      packageId: pkg1Id.toHexString(),
      ownerUserId: "user-ada",
      goodsKobo: 320_000,
      serviceChargeKobo: 27_200,
      giver: { displayName: null, anonymous: true, note: "Stay cosy", email: "anon@example.com" },
      lines: [line(prod1Id, "Organic Pads", 320_000, pkg1Id)],
      createdAt: new Date("2026-10-17T10:00:00.000Z"),
      paidAt: new Date("2026-10-17T10:00:00.000Z"),
    }),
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

  const product = (id: ObjectId, name: string, priceKobo: number): StoreProductDto => ({
    id: id.toHexString(),
    storeId,
    storeName: "Lekki Pharmacy",
    categoryId: "cat",
    categoryName: "Care",
    name,
    description: name,
    brandName: null,
    photoUrl: "",
    priceKobo,
    inStock: true,
    sku: null,
    photoFlagged: false,
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  const products = [product(prod1Id, "Organic Pads", 320_000), product(prod2Id, "Warming Patch", 650_000)];

  const deps: RecordsServiceDeps = {
    store,
    settingsDeps,
    findApprovedStoreProductsByIds: async (ids) => products.filter((p) => ids.includes(p.id)),
    findBaskets: async () => [
      buildBasket({ _id: new ObjectId(BASKET_HEX), recipientId: "user-ada", storeId, storeName: "Lekki Pharmacy" }),
    ],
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

  it("shows only unpaid items from her pinned store in self-buy checkout, with prices visible", async () => {
    const { deps, prod2Id } = makeRecordsFixture();

    const view = await getSelfBuyCheckoutView(
      { ownerUserId: "user-ada", ownerEmail: "ada@example.com" },
      deps,
    );
    expect(view).not.toBeNull();
    // prod1 was already gifted by Tunde, so ONLY prod2 appears in her self-buy checkout.
    expect(view?.unpaidItems.map((i) => i.productId)).toEqual([prod2Id]);
    expect(view?.unpaidItems[0]?.priceKobo).toBe(650_000);
    // ₦6,500 of goods + 5% (₦325) service charge (fixture settings) + 7.5% VAT on it
    // (₦24.38), no delivery.
    expect(view?.deliveryCovered).toBe(true);
    expect(view?.defaultTotals.deliveryIncluded).toBe(false);
    expect(view?.defaultTotals.deliveryFeeKobo).toBe(0);
    expect(view?.defaultTotals.totalKobo).toBe(650_000 + 32_500 + 2_438);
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
