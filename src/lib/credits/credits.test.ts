import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  CareCreditEntryDocument,
  CatalogueProductDocument,
  CityDocument,
  PackageDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import type { CatalogueStore } from "@/lib/catalogue/service";
import type { CityStore } from "@/lib/location/cities";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import {
  ProfileDomainError,
  saveCityAndAddress,
  saveWishlistSelection,
  type ProfileServiceDeps,
  type ProfileStore,
} from "@/lib/profile/service";
import {
  computeCycleCreditSummary,
  getCycleCreditSummary,
  recordContributionCredit,
  recordRedemptionDebit,
  type CareCreditsStore,
} from "./ledger";
import {
  allocateRolloverAcrossBasket,
  ensureCycleRolloverForOwner,
} from "./rollover";

function createMemoryCreditsStore(packages: PackageDocument[] = []) {
  const entries: CareCreditEntryDocument[] = [];
  const keys = new Set<string>();

  const store: CareCreditsStore = {
    async insertEntryIdempotent(entry) {
      if (keys.has(entry.idempotencyKey)) return false;
      keys.add(entry.idempotencyKey);
      entries.push({ ...entry, _id: new ObjectId() });
      return true;
    },
    async listEntriesForPackage(ownerUserId, packageId) {
      return entries.filter(
        (e) => e.ownerUserId === ownerUserId && e.packageId === packageId,
      );
    },
    async listEntriesForOwner(ownerUserId) {
      return entries.filter((e) => e.ownerUserId === ownerUserId);
    },
    async listPackagesForOwner(ownerUserId) {
      return packages
        .filter((p) => p.userId === ownerUserId)
        .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
    },
  };

  return { store, entries };
}

describe("Phase 3: Care Credits ledger, automatic cycle rollover & paid-item locking", () => {
  it("accrues 100% of item contributions idempotently and tracks available Care Credits after redemption", async () => {
    const { store } = createMemoryCreditsStore();

    const first = await recordContributionCredit(
      {
        ownerUserId: "user-ada",
        packageId: "pkg-oct",
        cycleStartDate: "2026-10-29",
        amountKobo: 1_200_000, // ₦12,000
        orderReference: "ord-1",
        payerType: "giver",
      },
      { store },
    );
    expect(first).toBe(true);

    // Duplicate webhook replay must not double-credit
    const duplicate = await recordContributionCredit(
      {
        ownerUserId: "user-ada",
        packageId: "pkg-oct",
        cycleStartDate: "2026-10-29",
        amountKobo: 1_200_000,
        orderReference: "ord-1",
        payerType: "giver",
      },
      { store },
    );
    expect(duplicate).toBe(false);

    // Owner self-funds ("Set aside for myself") another ₦5,000
    await recordContributionCredit(
      {
        ownerUserId: "user-ada",
        packageId: "pkg-oct",
        cycleStartDate: "2026-10-29",
        amountKobo: 500_000,
        orderReference: "ord-self-1",
        payerType: "owner",
      },
      { store },
    );

    // Redeems ₦7,000 at partner store
    await recordRedemptionDebit(
      {
        ownerUserId: "user-ada",
        packageId: "pkg-oct",
        cycleStartDate: "2026-10-29",
        amountKobo: 700_000,
        redemptionRef: "red-1",
        storeId: "store-hmedix",
      },
      { store },
    );

    const summary = await getCycleCreditSummary("user-ada", "pkg-oct", { store });
    expect(summary).toEqual({
      fundedKobo: 1_700_000,
      rolledInKobo: 0,
      redeemedKobo: 700_000,
      rolledOutKobo: 0,
      refundReversedKobo: 0,
      availableKobo: 1_000_000,
    });
  });

  it("automatically rolls unspent Care Credits into the next cycle idempotently", async () => {
    const pkgOctId = new ObjectId();
    const pkgNovId = new ObjectId();
    const now = new Date("2026-11-05T10:00:00.000Z");

    const packages: PackageDocument[] = [
      {
        _id: pkgOctId,
        userId: "user-ada",
        cycleStartDate: "2026-10-29",
        shipDate: "2026-10-25",
        giftingCutoffDate: "2026-10-27",
        city: "Abuja",
        citySlug: "abuja",
        zone: "Wuse II",
        status: "open",
        totalValueKobo: 1_000_000,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: pkgNovId,
        userId: "user-ada",
        cycleStartDate: "2026-11-26",
        shipDate: "2026-11-22",
        giftingCutoffDate: "2026-11-24",
        city: "Abuja",
        citySlug: "abuja",
        zone: "Wuse II",
        status: "open",
        totalValueKobo: 1_000_000,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const { store } = createMemoryCreditsStore(packages);

    // ₦10,000 funded in Oct, ₦3,500 redeemed -> ₦6,500 unspent
    await recordContributionCredit(
      {
        ownerUserId: "user-ada",
        packageId: pkgOctId.toHexString(),
        cycleStartDate: "2026-10-29",
        amountKobo: 1_000_000,
        orderReference: "ord-oct",
        payerType: "giver",
      },
      { store, now: () => now },
    );
    await recordRedemptionDebit(
      {
        ownerUserId: "user-ada",
        packageId: pkgOctId.toHexString(),
        cycleStartDate: "2026-10-29",
        amountKobo: 350_000,
        redemptionRef: "red-oct",
        storeId: "store-1",
      },
      { store, now: () => now },
    );

    const firstRoll = await ensureCycleRolloverForOwner(
      {
        ownerUserId: "user-ada",
        activePackageId: pkgNovId.toHexString(),
        activeCycleStartDate: "2026-11-26",
      },
      { store, now: () => now },
    );
    expect(firstRoll.rolledOverKobo).toBe(650_000);
    expect(firstRoll.activeCycleSummary.rolledInKobo).toBe(650_000);
    expect(firstRoll.activeCycleSummary.availableKobo).toBe(650_000);

    // Prior cycle now has 0 available (rolled out cleanly)
    const octAfter = await getCycleCreditSummary("user-ada", pkgOctId.toHexString(), {
      store,
    });
    expect(octAfter.rolledOutKobo).toBe(650_000);
    expect(octAfter.availableKobo).toBe(0);

    // Calling rollover again is a complete no-op
    const secondRoll = await ensureCycleRolloverForOwner(
      {
        ownerUserId: "user-ada",
        activePackageId: pkgNovId.toHexString(),
        activeCycleStartDate: "2026-11-26",
      },
      { store, now: () => now },
    );
    expect(secondRoll.rolledOverKobo).toBe(0);
    expect(secondRoll.activeCycleSummary.availableKobo).toBe(650_000);
  });

  it("dynamically re-allocates rollover credits when she swaps unlocked rollover items", () => {
    const rolledInKobo = 650_000; // ₦6,500 rolled in from last cycle

    const initial = allocateRolloverAcrossBasket({
      items: [
        { productId: "pads", priceKobo: 250_000 },
        { productId: "tea", priceKobo: 300_000 },
        { productId: "bottle", priceKobo: 450_000 },
      ],
      rolledInKobo,
      paidProductIds: new Set(),
    });
    expect(initial.rolloverCoveredProductIds).toEqual(["pads", "tea"]);
    expect(initial.allocatedRolloverKobo).toBe(550_000);
    expect(initial.remainingUnallocatedRolloverKobo).toBe(100_000);

    // She removes "tea" (rollover-covered, NOT locked!) -> rollover dynamically re-allocates to "bottle" (250k + 450k = 700k > 650k, so pads covered; or if she swaps pads+tea for bottle 450k + liners 200k = 650k!)
    const swapped = allocateRolloverAcrossBasket({
      items: [
        { productId: "bottle", priceKobo: 450_000 },
        { productId: "liners", priceKobo: 200_000 },
      ],
      rolledInKobo,
      paidProductIds: new Set(),
    });
    expect(swapped.rolloverCoveredProductIds).toEqual(["bottle", "liners"]);
    expect(swapped.allocatedRolloverKobo).toBe(650_000);
    expect(swapped.remainingUnallocatedRolloverKobo).toBe(0);
  });

  it("enforces strict 409 lock on cash-paid items in the current cycle while keeping rollover/unpaid items editable", async () => {
    const profiles = new Map<string, RecipientProfileDocument>();
    const wishlists = new Map<string, WishlistDocument>();
    const now = new Date("2026-11-10T10:00:00.000Z");

    const cities: CityDocument[] = [
      {
        name: "Abuja",
        slug: "abuja",
        countryCode: "NG",
        countryName: "Nigeria",
        isOpen: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const products: CatalogueProductDocument[] = [
      {
        _id: new ObjectId(),
        slug: "paid-pads",
        name: "Paid Pads",
        description: "",
        photoUrl: "",
        active: true,
        cityPricesKobo: { abuja: 300_000 },
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: new ObjectId(),
        slug: "rollover-tea",
        name: "Rollover Tea",
        description: "",
        photoUrl: "",
        active: true,
        cityPricesKobo: { abuja: 250_000 },
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: new ObjectId(),
        slug: "new-balm",
        name: "Soothing Balm",
        description: "",
        photoUrl: "",
        active: true,
        cityPricesKobo: { abuja: 350_000 },
        createdAt: now,
        updatedAt: now,
      },
    ];

    const paidProdId = products[0]!._id!.toHexString();
    const rolloverProdId = products[1]!._id!.toHexString();
    const newBalmId = products[2]!._id!.toHexString();

    const profileStore: ProfileStore = {
      async findByUserId(userId) {
        return profiles.get(userId) ?? null;
      },
      async findByUsername() {
        return null;
      },
      async findRedirect() {
        return null;
      },
      async upsertProfile(userId, update, ts) {
        const existing = profiles.get(userId);
        const next: RecipientProfileDocument = {
          userId,
          name: existing?.name ?? "Ada",
          phone: existing?.phone ?? "+2348011112222",
          username: existing?.username ?? "ada",
          usernameNormalized: existing?.usernameNormalized ?? "ada",
          usernameChangedAt: null,
          lastPeriodStartDate: "2026-11-01",
          cycleLengthDays: 28,
          city: existing?.city ?? null,
          citySlug: existing?.citySlug ?? null,
          zone: existing?.zone ?? null,
          address: existing?.address ?? null,
          waitlistedCity: null,
          headerImage: null,
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
          ...update,
        };
        profiles.set(userId, next);
        return next;
      },
      async saveUsernameRedirect() {},
      async deleteRedirectForUsername() {},
      async findWishlist(userId) {
        return wishlists.get(userId) ?? null;
      },
      async saveWishlist(userId, rawItems, ts) {
        const doc: WishlistDocument = {
          userId,
          items: rawItems.map((entry) =>
            typeof entry === "string"
              ? { productId: entry, addedAt: ts }
              : {
                  productId: entry.productId,
                  brandId: entry.brandId ?? null,
                  brandName: entry.brandName ?? null,
                  storeId: entry.storeId ?? null,
                  storeName: entry.storeName ?? null,
                  addedAt: ts,
                },
          ),
          updatedAt: ts,
        };
        wishlists.set(userId, doc);
        return doc;
      },
      async upsertOpenPackage(params) {
        return {
          _id: new ObjectId(),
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
      },
      async findLatestOpenPackage() {
        return null;
      },
    };

    const cityStore: CityStore = {
      async listAll() {
        return cities;
      },
      async findBySlug(slug) {
        return cities.find((c) => c.slug === slug) ?? null;
      },
      async seedCities() {},
      async insertWaitlist() {},
    };

    const catalogueStore: CatalogueStore = {
      async listAll() {
        return products;
      },
      async seedIfEmpty() {},
      async upsert() {
        throw new Error("not used");
      },
    };

    const settingsDeps: SettingsServiceDeps = {
      store: {
        readAll: async () =>
          Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({
            key,
            value,
          })),
        upsertMany: async () => {},
        insertAuditLogs: async () => {},
        listAuditLogs: async () => [],
      },
      useCache: false,
    };

    const deps: ProfileServiceDeps = {
      store: profileStore,
      settingsDeps,
      cityDeps: { store: cityStore },
      catalogueDeps: { store: catalogueStore },
      // Only paidProdId was paid by cash this cycle; rolloverProdId is covered by rollover (NOT locked!)
      findLockedPaidProductIds: async () => [paidProdId],
      now: () => now,
    };

    await saveCityAndAddress(
      "user-ada",
      "ada@example.com",
      { city: "Abuja", area: "Wuse II", street: "10 Aminu Kano" },
      deps,
    );

    // Attempting to remove the cash-paid item must fail with 409 PAID_ITEM_LOCKED
    await expect(
      saveWishlistSelection("user-ada", [rolloverProdId, newBalmId], deps),
    ).rejects.toMatchObject({
      status: 409,
      code: "PAID_ITEM_LOCKED",
    } satisfies Partial<ProfileDomainError>);

    // Keeping the cash-paid item while swapping out the rollover item for a new item SUCCEEDS!
    const saved = await saveWishlistSelection(
      "user-ada",
      [paidProdId, newBalmId],
      deps,
    );
    expect(saved.items.map((i) => i.id)).toEqual([paidProdId, newBalmId]);
  });

  it("floors availableKobo at 0 if reversals exceed inflows", () => {
    const summary = computeCycleCreditSummary([
      { type: "contribution", amountKobo: 300_000 },
      { type: "refund_reversal", amountKobo: 400_000 },
    ]);
    expect(summary.availableKobo).toBe(0);
  });
});
