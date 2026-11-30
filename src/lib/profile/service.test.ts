import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildBasket } from "@/lib/lists/test-fixtures";
import type {
  CatalogueProductDocument,
  CityDocument,
  PackageDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import type { CatalogueStore } from "@/lib/catalogue/service";
import type { CityStore } from "@/lib/location/cities";
import {
  claimOrChangeUsername,
  getOwnerProfileSummary,
  lookupPublicListByUsername,
  saveAccountDetails,
  saveBasketFundingPreferences,
  saveCityAndAddress,
  saveCycleDetails,
  saveWishlistSelection,
  type ProfileServiceDeps,
  type ProfileStore,
} from "./service";

const BASKET = "bbbbbbbbbbbbbbbbbbbbbbbb";

function createTestDeps() {
  const profiles = new Map<string, RecipientProfileDocument>();
  const redirects = new Map<string, { userId: string; target: string }>();
  const wishlists = new Map<string, WishlistDocument>();
  const packages = new Map<string, PackageDocument>();
  const cities: CityDocument[] = [
    { name: "Abuja", slug: "abuja", countryCode: "NG", countryName: "Nigeria", isOpen: true, createdAt: new Date(), updatedAt: new Date() },
    { name: "Lagos", slug: "lagos", countryCode: "NG", countryName: "Nigeria", isOpen: true, createdAt: new Date(), updatedAt: new Date() },
  ];
  const waitlistEntries: Array<{ email: string; city: string }> = [];
  const products: CatalogueProductDocument[] = [
    {
      slug: "dark-chocolate",
      name: "Dark chocolate",
      description: "70% cocoa",
      photoUrl: "",
      active: true,
      cityPricesKobo: { abuja: 320_000, lagos: 320_000 },
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      slug: "lagos-only-tea",
      name: "Lagos Special Tea",
      description: "Only in Lagos",
      photoUrl: "",
      active: true,
      cityPricesKobo: { lagos: 400_000 },
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const profileStore: ProfileStore = {
    async findByUserId(userId) {
      return profiles.get(userId) ?? null;
    },
    async findByUsername(usernameNormalized) {
      for (const p of profiles.values()) {
        if (p.usernameNormalized === usernameNormalized) return p;
      }
      return null;
    },
    async findRedirect(oldUsernameNormalized) {
      return redirects.get(oldUsernameNormalized)?.target ?? null;
    },
    async upsertProfile(userId, update, now) {
      const existing = profiles.get(userId);
      const next: RecipientProfileDocument = {
        userId,
        name: existing?.name ?? "",
        phone: existing?.phone ?? "",
        whatsappPhone: existing?.whatsappPhone ?? null,
        whatsappVerified: existing?.whatsappVerified ?? false,
        noWhatsappConfirmed: existing?.noWhatsappConfirmed ?? false,
        username: existing?.username ?? null,
        usernameNormalized: existing?.usernameNormalized ?? null,
        usernameChangedAt: existing?.usernameChangedAt ?? null,
        lastPeriodStartDate: existing?.lastPeriodStartDate ?? null,
        cycleLengthDays: existing?.cycleLengthDays ?? null,
        city: existing?.city ?? null,
        citySlug: existing?.citySlug ?? null,
        zone: existing?.zone ?? null,
        address: existing?.address ?? null,
        waitlistedCity: existing?.waitlistedCity ?? null,
        headerImage: existing?.headerImage ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        ...update,
      };
      profiles.set(userId, next);
      return next;
    },
    async saveUsernameRedirect({ oldUsernameNormalized, userId, targetUsernameNormalized }) {
      for (const [k, v] of redirects.entries()) {
        if (v.userId === userId) redirects.set(k, { userId, target: targetUsernameNormalized });
      }
      redirects.set(oldUsernameNormalized, { userId, target: targetUsernameNormalized });
    },
    async deleteRedirectForUsername(usernameNormalized) {
      redirects.delete(usernameNormalized);
    },
    async findWishlist(userId) {
      return wishlists.get(userId) ?? null;
    },
    async saveWishlist(userId, rawItems, now) {
      const doc: WishlistDocument = {
        userId,
        items: rawItems.map((entry) =>
          typeof entry === "string"
            ? { basketId: BASKET, productId: entry, quantity: 1, brandId: null, brandName: null, addedAt: now }
            : {
                basketId: entry.basketId,
                productId: entry.productId,
                quantity: entry.quantity ?? 1,
                brandId: entry.brandId ?? null,
                brandName: entry.brandName ?? null,
                addedAt: now,
              },
        ),
        updatedAt: now,
      };
      wishlists.set(userId, doc);
      return doc;
    },
    async upsertOpenPackage(params) {
      const doc: PackageDocument = {
        userId: params.userId,
        cycleStartDate: params.cycleStartDate,
        shipDate: params.shipDate,
        giftingCutoffDate: params.giftingCutoffDate,
        city: params.city,
        citySlug: params.citySlug,
        zone: params.zone,
        status: "open",
        totalValueKobo: params.totalValueKobo,
        createdAt: params.now,
        updatedAt: params.now,
      };
      packages.set(`${params.userId}:${params.cycleStartDate}`, doc);
      return doc;
    },
    async findLatestOpenPackage(userId) {
      for (const p of packages.values()) {
        if (p.userId === userId && p.status === "open") return p;
      }
      return null;
    },
  };

  const cityStore: CityStore = {
    async listAll() { return cities; },
    async findBySlug(slug) { return cities.find((c) => c.slug === slug) ?? null; },
    async seedCities() {},
    async insertWaitlist(entry) { waitlistEntries.push({ email: entry.email, city: entry.city }); },
  };

  const catalogueStore: CatalogueStore = {
    async listAll() { return products; },
    async seedIfEmpty() {},
    async upsert() { throw new Error("not used"); },
  };

  const settingsStore = {
    async readAll() { return []; },
    async upsertMany() {},
    async insertAuditLogs() {},
    async listAuditLogs() { return []; },
  };

  let currentTime = new Date("2026-11-26T10:00:00Z");

  // Every test user has one basket at the Abuja store; the Lagos store stocks the tea.
  const storeProduct = (id: string, storeId: string): StoreProductDto => ({
    id,
    storeId,
    storeName: storeId,
    categoryId: "cat",
    categoryName: "Care",
    name: id,
    description: "",
    brandName: null,
    photoUrl: "",
    priceKobo: 150_000,
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: "",
    updatedAt: "",
  });
  const storeProducts = [storeProduct("dark-chocolate", "store-abuja"), storeProduct("lagos-only-tea", "store-lagos")];

  const deps: ProfileServiceDeps = {
    store: profileStore,
    cityDeps: { store: cityStore },
    catalogueDeps: { store: catalogueStore },
    findApprovedStoreProductsByIds: async (ids) => storeProducts.filter((p) => ids.includes(p.id)),
    findStoreNames: async () => new Map(),
    findBaskets: async (userId) => [
      buildBasket({ _id: new ObjectId(BASKET), recipientId: userId, storeId: "store-abuja", storeName: "Abuja Store" }),
    ],
    findCurrentCycleId: async () => null,
    settingsDeps: { store: settingsStore, useCache: false },
    now: () => currentTime,
  };

  return {
    deps,
    waitlistEntries,
    redirects,
    advanceDays: (days: number) => {
      currentTime = new Date(currentTime.getTime() + days * 24 * 60 * 60 * 1000);
    },
  };
}

describe("Phase 2 profile, waitlist, username, and city-gated list flows", () => {
  it("enforces case-insensitive username uniqueness, 30-day cooldown, and old-name redirects", async () => {
    const { deps, redirects, advanceDays } = createTestDeps();

    await claimOrChangeUsername("u1", "Ada.Care", deps);
    await expect(claimOrChangeUsername("u2", "ada.care", deps)).rejects.toMatchObject({
      status: 409,
      code: "USERNAME_TAKEN",
    });

    // Blocked within 30 days
    await expect(claimOrChangeUsername("u1", "ada.new", deps)).rejects.toMatchObject({
      status: 429,
      code: "USERNAME_COOLDOWN",
    });

    // Allowed after 31 days and creates redirect from old username
    advanceDays(31);
    const changed = await claimOrChangeUsername("u1", "ada.new", deps);
    expect(changed).toEqual({ username: "ada.new", previousUsername: "ada.care" });
    expect(redirects.get("ada.care")?.target).toBe("ada.new");
  });

  it("sends women in unsupported cities to the waitlist with no share link", async () => {
    const { deps, waitlistEntries } = createTestDeps();

    await saveAccountDetails("u1", { name: "Ngozi", phone: "+2348031234567" }, deps);
    await claimOrChangeUsername("u1", "ngozi.care", deps);
    await saveCycleDetails("u1", { lastPeriodStartDate: "2026-11-01", cycleLengthDays: 28 }, deps);

    const cityResult = await saveCityAndAddress("u1", "ngozi@example.com", { city: "Enugu" }, deps);
    expect(cityResult).toEqual({
      status: "waitlisted",
      city: "Enugu",
      email: "ngozi@example.com",
    });
    expect(waitlistEntries).toEqual([{ email: "ngozi@example.com", city: "Enugu" }]);

    const summary = await getOwnerProfileSummary("u1", deps);
    expect(summary.waitlistedCity).toBe("Enugu");
    expect(summary.sharePath).toBeNull();
  });

  it("gates wishlist items to her open city and derives only her public zone", async () => {
    const { deps } = createTestDeps();

    await saveAccountDetails("u1", { name: "Ada", phone: "+2348031234567" }, deps);
    await claimOrChangeUsername("u1", "ada.abuja", deps);
    await saveCycleDetails("u1", { lastPeriodStartDate: "2026-11-01", cycleLengthDays: 28 }, deps);

    const open = await saveCityAndAddress(
      "u1",
      "ada@example.com",
      {
        city: "Abuja",
        area: "Wuse II",
        street: "14 Aminu Kano Crescent",
      },
      deps,
    );
    expect(open).toEqual({
      status: "open",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
    });

    // Rejects an item from a store her list is not pinned to
    await expect(
      saveWishlistSelection("u1", BASKET, ["lagos-only-tea"], deps),
    ).rejects.toMatchObject({ code: "ITEM_NOT_AT_STORE" });

    // Accepts an item from her pinned store
    const saved = await saveWishlistSelection("u1", BASKET, ["dark-chocolate"], deps);
    expect(saved.items).toHaveLength(1);

    // Public link stays inactive until WhatsApp is verified or opted out
    const beforeWa = await getOwnerProfileSummary("u1", deps);
    expect(beforeWa.sharePath).toBeNull();

    // Confirming WhatsApp (or no-WhatsApp) enables public sharing
    await deps.store!.upsertProfile("u1", { whatsappVerified: true, whatsappPhone: "+2348031234567" }, new Date());
    const summary = await getOwnerProfileSummary("u1", deps);
    expect(summary.sharePath).toBe("/ada.abuja");
  });

  it("keeps link private until name, phone, WhatsApp confirmation, address, cycle, and delivery are all filled, and hides public link in 'me' mode", async () => {
    const { deps } = createTestDeps();

    // Claim username, cycle, and delivery WITHOUT name, phone, or WhatsApp
    await claimOrChangeUsername("u2", "zara.abuja", deps);
    await saveCycleDetails(
      "u2",
      { lastPeriodStartDate: "2026-11-01", cycleLengthDays: 28 },
      deps,
    );
    await saveCityAndAddress(
      "u2",
      "zara@example.com",
      { city: "Abuja", area: "Maitama", street: "5 Aguiyi Ironsi" },
      deps,
    );
    await saveWishlistSelection("u2", BASKET, ["dark-chocolate"], deps);

    // Must NOT be public without name & phone
    const incompleteSummary = await getOwnerProfileSummary("u2", deps);
    expect(incompleteSummary.sharePath).toBeNull();
    expect(incompleteSummary.readyForSelfBuy).toBe(false);
    expect(await lookupPublicListByUsername("zara.abuja", deps)).toEqual({
      kind: "not_found",
    });

    // Adding name & phone unlocks self-buy, but link still waits for WhatsApp confirmation
    await saveAccountDetails(
      "u2",
      { name: "Zara", phone: "+2348090001111" },
      deps,
    );
    const beforeWaConfirm = await getOwnerProfileSummary("u2", deps);
    expect(beforeWaConfirm.sharePath).toBeNull();
    expect(beforeWaConfirm.readyForSelfBuy).toBe(true);

    // Confirming "no WhatsApp" unlocks public sharing (default fundingMode: friends_family)
    await deps.store!.upsertProfile("u2", { noWhatsappConfirmed: true }, new Date());
    const completeSummary = await getOwnerProfileSummary("u2", deps);
    expect(completeSummary.sharePath).toBe("/zara.abuja");
    expect(completeSummary.readyForSelfBuy).toBe(true);
    expect(completeSummary.basketFundingMode).toBe("friends_family");
    const publicFound = await lookupPublicListByUsername("zara.abuja", deps);
    expect(publicFound.kind).toBe("found");

    // Switching to "me" keeps public link private (404) while preserving self-buy readiness & reminder opt-in
    await saveBasketFundingPreferences(
      "u2",
      { fundingMode: "me", selfBuyReminderOptedIn: true },
      deps,
    );
    const meSummary = await getOwnerProfileSummary("u2", deps);
    expect(meSummary.basketFundingMode).toBe("me");
    expect(meSummary.selfBuyReminderOptedIn).toBe(true);
    expect(meSummary.sharePath).toBeNull();
    expect(meSummary.readyForSelfBuy).toBe(true);
    expect(await lookupPublicListByUsername("zara.abuja", deps)).toEqual({
      kind: "not_found",
    });

    // Switching to "both" restores public sharing and preserves reminder opt-in
    await saveBasketFundingPreferences(
      "u2",
      { fundingMode: "both", selfBuyReminderOptedIn: true },
      deps,
    );
    const bothSummary = await getOwnerProfileSummary("u2", deps);
    expect(bothSummary.basketFundingMode).toBe("both");
    expect(bothSummary.selfBuyReminderOptedIn).toBe(true);
    expect(bothSummary.sharePath).toBe("/zara.abuja");
    expect((await lookupPublicListByUsername("zara.abuja", deps)).kind).toBe(
      "found",
    );
  });

  it("persists per-item quantities (1..10), clamps bounds, and locks quantity changes on paid items", async () => {
    const { deps } = createTestDeps();
    await saveAccountDetails("u3", { name: "Bola", phone: "+2348031234567" }, deps);
    await claimOrChangeUsername("u3", "bola.care", deps);
    await saveCycleDetails(
      "u3",
      { lastPeriodStartDate: "2026-11-01", cycleLengthDays: 28 },
      deps,
    );
    await saveCityAndAddress(
      "u3",
      "bola@example.com",
      { city: "Abuja", area: "Maitama", street: "10 Park Lane" },
      deps,
    );

    await saveWishlistSelection("u3", BASKET,
      [{ productId: "dark-chocolate", quantity: 5 }],
      deps,
    );

    const summary = await getOwnerProfileSummary("u3", deps);
    expect(summary.selectedItems[0]?.quantity).toBe(5);

    // Clamps quantities outside 1..10
    await saveWishlistSelection("u3", BASKET,
      [{ productId: "dark-chocolate", quantity: 99 }],
      deps,
    );
    const clampedSummary = await getOwnerProfileSummary("u3", deps);
    expect(clampedSummary.selectedItems[0]?.quantity).toBe(10);

    // Paid-item lock blocks changing quantity of a paid item
    const lockedDeps: ProfileServiceDeps = {
      ...deps,
      findLockedPaidProductIds: async () => ["dark-chocolate"],
    };

    await expect(
      saveWishlistSelection("u3", BASKET,
        [{ productId: "dark-chocolate", quantity: 2 }],
        lockedDeps,
      ),
    ).rejects.toMatchObject({ status: 409, code: "PAID_ITEM_LOCKED" });

    // Keeping the locked item's quantity unchanged succeeds
    await saveWishlistSelection("u3", BASKET,
      [{ productId: "dark-chocolate", quantity: 10 }],
      lockedDeps,
    );
    const unchangedSummary = await getOwnerProfileSummary("u3", lockedDeps);
    expect(unchangedSummary.selectedItems[0]?.quantity).toBe(10);
  });
});
