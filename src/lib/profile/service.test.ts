import { describe, expect, it } from "vitest";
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
  saveAccountDetails,
  saveCityAndAddress,
  saveCycleDetails,
  saveWishlistSelection,
  type ProfileServiceDeps,
  type ProfileStore,
} from "./service";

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
    async saveWishlist(userId, productIds, now) {
      const doc: WishlistDocument = {
        userId,
        items: productIds.map((productId) => ({ productId, addedAt: now })),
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

  const deps: ProfileServiceDeps = {
    store: profileStore,
    cityDeps: { store: cityStore },
    catalogueDeps: { store: catalogueStore },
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

    // Rejects item enabled only in Lagos
    await expect(
      saveWishlistSelection("u1", ["lagos-only-tea"], deps),
    ).rejects.toMatchObject({ code: "ITEM_UNAVAILABLE_IN_CITY" });

    // Accepts item enabled in Abuja
    const saved = await saveWishlistSelection("u1", ["dark-chocolate"], deps);
    expect(saved.items).toHaveLength(1);

    const summary = await getOwnerProfileSummary("u1", deps);
    expect(summary.sharePath).toBe("/ada.abuja");
  });
});
