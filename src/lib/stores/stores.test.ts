import { ObjectId } from "mongodb";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  CareCategoryDocument,
  StoreProductApprovalStatus,
  StoreProductDocument,
} from "@/lib/db/collections";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import type { SettingsStore } from "@/lib/settings/service";
import {
  listActiveCareCategories,
  saveCareCategory,
  type CareCategoryStore,
} from "./categories";
import {
  analyzeBasketStores,
  listApprovedProductsForStores,
  submitStoreProduct,
  updateStoreProductPrice,
  type StoreProductRepository,
} from "./products";
import { createInMemoryPartnerStoreRepository } from "./in-memory";
import {
  findNearbyPartnerStores,
  listGroupedStoreRequests,
  resolveStoreRequest,
  submitStoreRequest,
} from "./service";
import { seedActiveStore } from "./test-fixtures";

beforeAll(() => {
  if (!process.env.FIELD_ENCRYPTION_KEY) {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  }
});

function createSettingsStore(overrides: Partial<AppSettings> = {}): SettingsStore {
  const merged: AppSettings = { ...DEFAULT_SETTINGS, ...overrides };
  return {
    async readAll() {
      return Object.entries(merged).map(([key, value]) => ({ key, value }));
    },
    async upsertMany() {},
    async insertAuditLogs() {},
    async listAuditLogs() {
      return [];
    },
  };
}

function createInMemoryRepos() {
  const categories: CareCategoryDocument[] = [];
  const products: StoreProductDocument[] = [];

  const categoryStore: CareCategoryStore = {
    async listAll() {
      return [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
    },
    async findById(id) {
      return categories.find((c) => c._id?.toHexString() === id) ?? null;
    },
    async seedIfEmpty(docs, now) {
      if (categories.length === 0) {
        for (const d of docs) {
          categories.push({
            ...d,
            _id: new ObjectId(),
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    },
    async upsert(input) {
      if (input.id) {
        const idx = categories.findIndex((c) => c._id?.toHexString() === input.id);
        if (idx >= 0) {
          categories[idx] = {
            ...categories[idx]!,
            slug: input.slug,
            name: input.name,
            description: input.description,
            sortOrder: input.sortOrder,
            active: input.active,
            updatedAt: input.now,
          };
          return categories[idx]!;
        }
      }
      const inserted: CareCategoryDocument = {
        _id: new ObjectId(),
        slug: input.slug,
        name: input.name,
        description: input.description,
        sortOrder: input.sortOrder,
        active: input.active,
        createdAt: input.now,
        updatedAt: input.now,
      };
      categories.push(inserted);
      return inserted;
    },
    async setActive(id, active, now) {
      const found = categories.find((c) => c._id?.toHexString() === id);
      if (!found) return null;
      found.active = active;
      found.updatedAt = now;
      return found;
    },
  };

  const partnerStoreRepo = createInMemoryPartnerStoreRepository();
  const stores = partnerStoreRepo.stores;
  const requests = partnerStoreRepo.requests;

  const productStore: StoreProductRepository = {
    async listByStore(storeId) {
      return products.filter((p) => p.storeId === storeId);
    },
    async listByStoresApproved(storeIds) {
      const set = new Set(storeIds);
      return products.filter(
        (p) => set.has(p.storeId) && p.active && p.approvalStatus === "approved",
      );
    },
    async listAll(status?: StoreProductApprovalStatus) {
      return status
        ? products.filter((p) => p.approvalStatus === status)
        : [...products];
    },
    async findById(id) {
      return products.find((p) => p._id?.toHexString() === id) ?? null;
    },
    async insert(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      products.push(inserted);
      return inserted;
    },
    async update(id, patch) {
      const idx = products.findIndex((p) => p._id?.toHexString() === id);
      if (idx < 0) return null;
      products[idx] = { ...products[idx]!, ...patch };
      return products[idx]!;
    },
  };

  return {
    categories,
    stores,
    requests,
    products,
    categoryStore,
    partnerStoreRepo,
    productStore,
  };
}

describe("Phase 2: Partner stores, categories, geospatial discovery & store products", () => {
  it("seeds Gumdrup care categories and supports adding new ones", async () => {
    const repos = createInMemoryRepos();
    const initial = await listActiveCareCategories({ store: repos.categoryStore });
    expect(initial.length).toBeGreaterThanOrEqual(5);

    const added = await saveCareCategory(
      {
        name: "Herbal Teas",
        description: "Chamomile, ginger, and raspberry leaf infusions.",
        sortOrder: 90,
      },
      { store: repos.categoryStore },
    );
    expect(added.slug).toBe("herbal-teas");
    expect(added.active).toBe(true);
  });

  it("discovers only selectable stores within the configurable radius, closest first", async () => {
    const repos = createInMemoryRepos();
    const settingsDeps = {
      store: createSettingsStore({ storeDiscoveryRadiusKm: 12 }),
    };
    seedActiveStore(repos.partnerStoreRepo, { name: "H-Medix", branchName: "Wuse II", lat: 9.0765, lng: 7.4828 });
    seedActiveStore(repos.partnerStoreRepo, { name: "HealthPlus", branchName: "Lokogoma", lat: 8.9721, lng: 7.4567 });
    // Inside the radius, but its subaccount failed: never selectable.
    seedActiveStore(repos.partnerStoreRepo, {
      name: "Pending Pharmacy",
      lat: 9.1,
      lng: 7.41,
      subaccountStatus: "failed",
    });

    // From Gwarinpa (9.1086, 7.4052): Wuse II (~9.2 km) is inside 12 km, Lokogoma (~16 km) is outside
    const within12 = await findNearbyPartnerStores(
      { lat: 9.1086, lng: 7.4052 },
      { store: repos.partnerStoreRepo, settingsDeps },
    );
    expect(within12.radiusKm).toBe(12);
    expect(within12.stores).toHaveLength(1);
    expect(within12.stores[0]?.displayName).toBe("H-Medix (Wuse II)");

    const within30 = await findNearbyPartnerStores(
      { lat: 9.1086, lng: 7.4052, maxKm: 30 },
      { store: repos.partnerStoreRepo, settingsDeps },
    );
    expect(within30.stores).toHaveLength(2);
    expect(within30.stores[0]?.distanceKm).toBeLessThan(within30.stores[1]!.distanceKm);
  });

  it("consolidates repeated store requests strictly by placeId and marks them onboarded", async () => {
    const repos = createInMemoryRepos();

    await submitStoreRequest(
      {
        placeId: "ChIJ_ebeano_gwarinpa",
        storeName: "Prince Ebeano Supermarket",
        formattedAddress: "3rd Avenue, Gwarinpa, Abuja",
        area: "Gwarinpa",
        city: "Abuja",
        lat: 9.1092,
        lng: 7.4042,
      },
      "user-1",
      { store: repos.partnerStoreRepo },
    );
    await submitStoreRequest(
      {
        placeId: "ChIJ_ebeano_gwarinpa",
        storeName: "Ebeano Supermarket Gwarinpa",
        formattedAddress: "3rd Avenue, Gwarinpa, Abuja",
        area: "Gwarinpa Estate",
        city: "Abuja",
        lat: 9.1092,
        lng: 7.4042,
      },
      "user-2",
      { store: repos.partnerStoreRepo },
    );
    await submitStoreRequest(
      {
        placeId: "ChIJ_medplus_wuse2",
        storeName: "MedPlus Pharmacy",
        formattedAddress: "Aminu Kano Crescent, Wuse II, Abuja",
        area: "Wuse II",
        city: "Abuja",
        lat: 9.0765,
        lng: 7.4793,
      },
      null,
      { store: repos.partnerStoreRepo },
    );

    const grouped = await listGroupedStoreRequests({
      store: repos.partnerStoreRepo,
    });
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.placeId).toBe("ChIJ_ebeano_gwarinpa");
    expect(grouped[0]?.count).toBe(2);

    const resolvedCount = await resolveStoreRequest(
      { placeId: grouped[0]!.placeId },
      "onboarded",
      { store: repos.partnerStoreRepo },
    );
    expect(resolvedCount).toBe(2);

    const remaining = await listGroupedStoreRequests({
      store: repos.partnerStoreRepo,
    });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.placeId).toBe("ChIJ_medplus_wuse2");
  });

  it("has no product slot cap, keeps stock and SKU, review approval, and free price updates", async () => {
    const repos = createInMemoryRepos();
    const settingsDeps = { store: createSettingsStore({}) };

    const categories = await listActiveCareCategories({
      store: repos.categoryStore,
    });
    const categoryId = categories[0]!.id;

    const storeA = seedActiveStore(repos.partnerStoreRepo, {
      name: "H-Medix",
      branchName: "Gwarinpa",
      lat: 9.1086,
      lng: 7.4052,
    });

    const productDeps = {
      productStore: repos.productStore,
      partnerStoreRepo: repos.partnerStoreRepo,
      categoryDeps: { store: repos.categoryStore },
      settingsDeps,
    };

    const p1 = await submitStoreProduct(
      {
        storeId: storeA.id,
        categoryId,
        name: "Always Ultra Night Pads",
        priceKobo: 250_000,
        sku: "AUN-01",
      },
      productDeps,
    );
    // No review step: live straight away.
    expect(p1.approvalStatus).toBe("approved");
    expect(p1).toMatchObject({ inStock: true, sku: "AUN-01" });

    // Well past any old slot cap: every product is accepted.
    for (let i = 0; i < 60; i += 1) {
      await submitStoreProduct(
        { storeId: storeA.id, categoryId, name: `Serum ${i}`, priceKobo: 100_000 + i, inStock: i % 2 === 0 },
        productDeps,
      );
    }
    const stored = await repos.productStore.listByStore(storeA.id);
    expect(stored).toHaveLength(61);
    expect(stored.find((p) => p.name === "Serum 1")?.inStock).toBe(false);
    expect(stored.find((p) => p.name === "Serum 1")?.matchKey).toBe("serum 1|");

    const liveProducts = await listApprovedProductsForStores(
      [storeA.id],
      productDeps,
    );
    expect(liveProducts.map((p) => p.id)).toContain(p1.id);

    // Store updates shelf price freely WITHOUT reverting approvalStatus to pending
    const repriced = await updateStoreProductPrice(
      { productId: p1.id, storeId: storeA.id, priceKobo: 280_000 },
      productDeps,
    );
    expect(repriced.priceKobo).toBe(280_000);
    expect(repriced.approvalStatus).toBe("approved");
  });

  it("analyzes single-store vs multi-store baskets for Personal Shopper eligibility", () => {
    const single = analyzeBasketStores([
      { storeId: "store-a" },
      { storeId: "store-a" },
    ]);
    expect(single.isMultiStore).toBe(false);
    expect(single.singleStoreId).toBe("store-a");
    expect(single.personalShopperEligible).toBe(true);

    const multi = analyzeBasketStores([
      { storeId: "store-a" },
      { storeId: "store-b" },
    ]);
    expect(multi.isMultiStore).toBe(true);
    expect(multi.singleStoreId).toBeNull();
    expect(multi.personalShopperEligible).toBe(false);
  });
});
