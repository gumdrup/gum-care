import { ObjectId } from "mongodb";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  CareCategoryDocument,
  PartnerStoreDocument,
  StoreProductApprovalStatus,
  StoreProductDocument,
  StoreRequestDocument,
  StoreRequestStatus,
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
  effectiveStoreSlotLimit,
  listApprovedProductsForStores,
  reviewStoreProduct,
  submitStoreProduct,
  updateStoreProductPrice,
  type StoreProductRepository,
} from "./products";
import {
  findNearbyPartnerStores,
  listGroupedStoreRequests,
  resolveStoreRequest,
  savePartnerStore,
  submitStoreRequest,
  StoreServiceError,
  type PartnerStoreRepository,
} from "./service";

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
  const stores: PartnerStoreDocument[] = [];
  const requests: StoreRequestDocument[] = [];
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

  const partnerStoreRepo: PartnerStoreRepository = {
    async listAll() {
      return [...stores];
    },
    async findById(id) {
      return stores.find((s) => s._id?.toHexString() === id) ?? null;
    },
    async findByStaffEmail(emailNormalized) {
      return stores.filter(
        (s) =>
          s.managerEmail === emailNormalized ||
          s.staffEmails.includes(emailNormalized),
      );
    },
    async insert(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      stores.push(inserted);
      return inserted;
    },
    async update(id, patch) {
      const idx = stores.findIndex((s) => s._id?.toHexString() === id);
      if (idx < 0) return null;
      stores[idx] = { ...stores[idx]!, ...patch };
      return stores[idx]!;
    },
    async insertStoreRequest(doc) {
      requests.push({ ...doc, _id: new ObjectId() });
    },
    async listStoreRequests(status?: StoreRequestStatus) {
      return status
        ? requests.filter((r) => r.status === status)
        : [...requests];
    },
    async resolveStoreRequestGroup(target, status, now) {
      let count = 0;
      for (const r of requests) {
        const matches = target.placeId
          ? r.placeId === target.placeId
          : r.storeNameNormalized === target.storeNameNormalized &&
            r.areaNormalized === target.areaNormalized;
        if (matches && r.status === "open") {
          r.status = status;
          r.resolvedAt = now;
          count += 1;
        }
      }
      return count;
    },
  };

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
    async countActiveForStore(storeId) {
      return products.filter(
        (p) =>
          p.storeId === storeId &&
          p.active &&
          (p.approvalStatus === "approved" || p.approvalStatus === "pending"),
      ).length;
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

  it("onboards partner stores with encrypted bank details and honors configurable discovery radius", async () => {
    const repos = createInMemoryRepos();
    const settingsDeps = {
      store: createSettingsStore({ storeDiscoveryRadiusKm: 12 }),
    };

    const wuseStore = await savePartnerStore(
      {
        name: "H-Medix",
        branchName: "Wuse II",
        city: "Abuja",
        area: "Wuse II",
        countryCode: "NG",
        formattedAddress: "Ademola Adetokunbo Crescent, Wuse II, Abuja",
        lat: 9.0765,
        lng: 7.4828,
        phone: "+2348011112222",
        whatsappPhone: "+2348011112222",
        managerEmail: "wuse@hmedix.example",
        staffEmails: ["cashier@hmedix.example"],
        bankDetails: {
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "H-Medix Pharmacy Ltd",
        },
        active: true,
      },
      { store: repos.partnerStoreRepo, settingsDeps },
    );

    // Ensure bank account number is encrypted at rest and never stored plaintext
    const rawDoc = repos.stores.find((s) => s._id?.toHexString() === wuseStore.id)!;
    expect(rawDoc.bankDetailsEncrypted).not.toContain("0123456789");
    expect(wuseStore.bankLast4).toBe("6789");

    // Add a farther store in Lokogoma (~16 km from Gwarinpa)
    await savePartnerStore(
      {
        name: "HealthPlus",
        branchName: "Lokogoma",
        city: "Abuja",
        area: "Lokogoma",
        countryCode: "NG",
        formattedAddress: "Lokogoma Expressway, Abuja",
        lat: 8.9721,
        lng: 7.4567,
        phone: "+2348033334444",
        whatsappPhone: "+2348033334444",
        managerEmail: "lokogoma@healthplus.example",
        staffEmails: [],
        bankDetails: {
          bankName: "Access Bank",
          accountNumber: "9876543210",
          accountName: "HealthPlus Ltd",
        },
        active: true,
      },
      { store: repos.partnerStoreRepo, settingsDeps },
    );

    // From Gwarinpa (9.1086, 7.4052): Wuse II (~9.2 km) is inside 12 km, Lokogoma (~16 km) is outside
    const within12 = await findNearbyPartnerStores(
      { lat: 9.1086, lng: 7.4052 },
      { store: repos.partnerStoreRepo, settingsDeps },
    );
    expect(within12.radiusKm).toBe(12);
    expect(within12.stores).toHaveLength(1);
    expect(within12.stores[0]?.displayName).toBe("H-Medix (Wuse II)");

    // Expanding radius to 30 km finds both, sorted closest-first
    const within30 = await findNearbyPartnerStores(
      { lat: 9.1086, lng: 7.4052, maxKm: 30 },
      { store: repos.partnerStoreRepo, settingsDeps },
    );
    expect(within30.stores).toHaveLength(2);
    expect(within30.stores[0]?.distanceKm).toBeLessThan(
      within30.stores[1]!.distanceKm,
    );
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

  it("enforces global & per-store product slot caps, supports replacement, review approval, and free price updates", async () => {
    const repos = createInMemoryRepos();
    const settingsDeps = {
      store: createSettingsStore({ defaultStoreProductSlots: 2 }),
    };

    const categories = await listActiveCareCategories({
      store: repos.categoryStore,
    });
    const categoryId = categories[0]!.id;

    // Store with per-store override of 2 slots
    const storeA = await savePartnerStore(
      {
        name: "H-Medix",
        branchName: "Gwarinpa",
        city: "Abuja",
        area: "Gwarinpa",
        countryCode: "NG",
        formattedAddress: "1st Avenue, Gwarinpa, Abuja",
        lat: 9.1086,
        lng: 7.4052,
        phone: "+2348011112222",
        whatsappPhone: "+2348011112222",
        managerEmail: "gwarinpa@hmedix.example",
        staffEmails: [],
        bankDetails: {
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "H-Medix Ltd",
        },
        maxProductSlotsOverride: 2,
        active: true,
      },
      { store: repos.partnerStoreRepo, settingsDeps },
    );

    expect(
      effectiveStoreSlotLimit(
        { maxProductSlotsOverride: 15 },
        { defaultStoreProductSlots: 10 },
      ),
    ).toBe(15);
    expect(
      effectiveStoreSlotLimit(
        { maxProductSlotsOverride: null },
        { defaultStoreProductSlots: 10 },
      ),
    ).toBe(10);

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
      },
      { autoApprove: false },
      productDeps,
    );
    expect(p1.approvalStatus).toBe("pending");

    const p2 = await submitStoreProduct(
      {
        storeId: storeA.id,
        categoryId,
        name: "Ibuprofen 400mg Pack",
        priceKobo: 120_000,
      },
      { autoApprove: false },
      productDeps,
    );

    // 3rd product exceeds the 2-slot cap unless replaceProductId is supplied
    await expect(
      submitStoreProduct(
        {
          storeId: storeA.id,
          categoryId,
          name: "Hot Water Bottle",
          priceKobo: 450_000,
        },
        { autoApprove: false },
        productDeps,
      ),
    ).rejects.toMatchObject({
      code: "SLOT_LIMIT_REACHED",
      status: 409,
    } satisfies Partial<StoreServiceError>);

    // Replacing p2 succeeds and deactivates p2
    const p3 = await submitStoreProduct(
      {
        storeId: storeA.id,
        categoryId,
        name: "Hot Water Bottle",
        priceKobo: 450_000,
        replaceProductId: p2.id,
      },
      { autoApprove: false },
      productDeps,
    );
    expect(p3.active).toBe(true);
    const oldP2 = await repos.productStore.findById(p2.id);
    expect(oldP2?.active).toBe(false);

    // Root Admin approves p1 -> appears in approved store products
    const approvedP1 = await reviewStoreProduct(
      { productId: p1.id, decision: "approved" },
      productDeps,
    );
    expect(approvedP1.approvalStatus).toBe("approved");

    const liveProducts = await listApprovedProductsForStores(
      [storeA.id],
      productDeps,
    );
    expect(liveProducts.map((p) => p.id)).toEqual([p1.id]);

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
