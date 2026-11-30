import { describe, expect, it } from "vitest";
import type {
  CatalogueProductDocument,
  PackageDocument,
  RecipientProfileDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import type { ProfileServiceDeps, ProfileStore } from "@/lib/profile/service";
import { handleGetPublicList } from "./handlers";

function createPublicFixture(moderationStatus: "approved" | "pending" | "rejected") {
  const secretAddress = "42 Secret Maitama Close";
  const secretPhone = "+2348099998888";
  const secretPeriodDate = "2026-11-01";

  const profile: RecipientProfileDocument = {
    userId: "u-ada",
    name: "Ada",
    phone: secretPhone,
    whatsappPhone: secretPhone,
    whatsappVerified: true,
    username: "ada.care",
    usernameNormalized: "ada.care",
    usernameChangedAt: new Date("2026-11-01T00:00:00Z"),
    lastPeriodStartDate: secretPeriodDate,
    cycleLengthDays: 28,
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    address: {
      street: secretAddress,
      area: "Maitama",
      landmark: "Opposite Park",
      deliveryNote: "Gate code 1234",
    },
    waitlistedCity: null,
    headerImage: {
      key: "headers/u-ada/banner.jpg",
      url: "https://media.gumdrup.test/headers/u-ada/banner.jpg",
      contentType: "image/jpeg",
      sizeBytes: 50_000,
      moderationStatus,
      uploadedAt: new Date(),
      moderatedAt: moderationStatus === "pending" ? null : new Date(),
    },
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const pkg: PackageDocument = {
    userId: "u-ada",
    cycleStartDate: "2026-11-29",
    shipDate: "2026-11-27",
    giftingCutoffDate: "2026-11-22",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    status: "open",
    totalValueKobo: 320_000,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const wishlist: WishlistDocument = {
    userId: "u-ada",
    items: [{ basketId: "basket-1", productId: "dark-chocolate", addedAt: new Date() }],
    updatedAt: new Date(),
  };

  const products: CatalogueProductDocument[] = [
    {
      slug: "dark-chocolate",
      name: "Dark chocolate",
      description: "70% dark chocolate",
      photoUrl: "",
      active: true,
      cityPricesKobo: { abuja: 320_000 },
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const store: ProfileStore = {
    async findByUserId() { return profile; },
    async findByUsername(name) { return name === "ada.care" ? profile : null; },
    async findRedirect(oldName) { return oldName === "ada.old" ? "ada.care" : null; },
    async upsertProfile() { return profile; },
    async saveUsernameRedirect() {},
    async deleteRedirectForUsername() {},
    async findWishlist() { return wishlist; },
    async saveWishlist() { return wishlist; },
    async upsertOpenPackage() { return pkg; },
    async findLatestOpenPackage() { return pkg; },
  };

  const deps: ProfileServiceDeps = {
    store,
    catalogueDeps: {
      store: {
        async listAll() { return products; },
        async seedIfEmpty() {},
        async upsert() { throw new Error("unused"); },
      },
    },
  };

  return { deps, secretAddress, secretPhone, secretPeriodDate };
}

function collectAllKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectAllKeys(item, keys);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      keys.push(k.toLowerCase());
      collectAllKeys(v, keys);
    }
  }
  return keys;
}

describe("public list API privacy and header image moderation checks", () => {
  it("never exposes address, cycle dates, period terms, or phone numbers in public responses", async () => {
    const { deps, secretAddress, secretPhone, secretPeriodDate } =
      createPublicFixture("approved");

    const response = await handleGetPublicList("ada.care", deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");

    const payload = await response.json();
    const serialized = JSON.stringify(payload);
    const keys = collectAllKeys(payload);

    // Forbidden private field names must never appear anywhere in the public response
    const forbiddenKeys = [
      "address",
      "street",
      "landmark",
      "deliverynote",
      "phone",
      "email",
      "lastperiodstartdate",
      "cyclelengthdays",
      "predictedperiodstart",
      "cyclestartdate",
    ];
    for (const badKey of forbiddenKeys) {
      expect(keys).not.toContain(badKey);
    }

    // Forbidden private values must never appear anywhere in the serialized body
    expect(serialized).not.toContain(secretAddress);
    expect(serialized).not.toContain(secretPhone);
    expect(serialized).not.toContain(secretPeriodDate);
    expect(serialized.toLowerCase()).not.toContain("period");

    // Approved public fields ARE present
    expect(payload.zone).toBe("Maitama");
    expect(payload.shipDate).toBe("2026-11-27");
    expect(payload.headerImageUrl).toBe(
      "https://media.gumdrup.test/headers/u-ada/banner.jpg",
    );
  });

  it("never shows a pending or rejected header image in public responses", async () => {
    for (const status of ["pending", "rejected"] as const) {
      const { deps } = createPublicFixture(status);
      const response = await handleGetPublicList("ada.care", deps);
      expect(response.status).toBe(200);
      const payload = (await response.json()) as { headerImageUrl: string | null };
      expect(payload.headerImageUrl).toBeNull();
    }
  });

  it("redirects old usernames to the current username", async () => {
    const { deps } = createPublicFixture("approved");
    const response = await handleGetPublicList("ada.old", deps);
    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe("/ada.care");
  });
});
