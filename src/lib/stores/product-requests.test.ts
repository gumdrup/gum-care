import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  CareCategoryDocument,
  PartnerStoreDocument,
  ProductRequestDocument,
  RecipientProfileDocument,
  StoreProductDocument,
} from "@/lib/db/collections";
import { isSplitConfirmed } from "@/lib/payments/split-guard";
import { quoteListDelivery } from "@/lib/personal-shopper/service";
import { LEGACY_FEE_SETTINGS } from "@/lib/settings/test-fixtures";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import {
  findNearbyPartnerStores,
  formatStoreCityState,
  isStoreSelectable,
  setStoreInterstateDeliveryFee,
  type PartnerStoreRepository,
} from "./service";
import {
  listAdminProductRequests,
  resolveAdminProductRequest,
  submitProductRequest,
  type ProductRequestsStore,
} from "./product-requests";

function createFixture() {
  const now = new Date("2026-12-03T15:00:00.000Z");
  const storeId = new ObjectId();
  const catId = new ObjectId();

  const internalStore: PartnerStoreDocument = {
    ...buildActiveStore({ _id: storeId, name: "Gumdrup Care Store", branchName: "Nationwide", lat: 9.0765, lng: 7.4793 }),
    isInternal: true,
    nationwide: true,
    acceptsWalkIns: false,
    interstateDeliveryFeeKobo: 450_000,
    subaccountCode: null,
    subaccountStatus: "pending",
  };

  const profile: RecipientProfileDocument = {
    userId: "user-ada",
    name: "Ada Okonkwo",
    phone: "+2348031234567",
    whatsappPhone: "+2348031234567",
    whatsappVerified: true,
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    restockDate: "2026-12-20",
    city: "Lagos",
    citySlug: "lagos",
    zone: "Lekki",
    address: null,
    waitlistedCity: null,
    headerImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const categories: CareCategoryDocument[] = [
    { _id: catId, name: "Skincare", slug: "skincare", description: "", sortOrder: 1, active: true, createdAt: now, updatedAt: now },
  ];
  const requests: ProductRequestDocument[] = [];
  const products: StoreProductDocument[] = [];
  const emails: Array<{ to: string; subject: string }> = [];
  const whatsapps: string[] = [];
  const audits: string[] = [];

  const store: ProductRequestsStore = {
    async findStoreById(id) {
      return id === storeId.toHexString() ? internalStore : null;
    },
    async findProfileByUserId(userId) {
      return userId === profile.userId ? profile : null;
    },
    async insertRequest(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      requests.push(inserted);
      return inserted;
    },
    async findRequestById(id) {
      return requests.find((r) => r._id?.toHexString() === id) ?? null;
    },
    async listRequestsByUser(userId, sid) {
      return requests.filter((r) => r.requesterUserId === userId && (!sid || r.storeId === sid));
    },
    async listAllRequests() {
      return [...requests];
    },
    async listActiveCategories() {
      return categories;
    },
    async insertApprovedStoreProduct(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      products.push(inserted);
      return inserted;
    },
    async markRequestResolved({ id, status, addedProductId, adminNote, resolvedByEmail, notifiedAt, now: at }) {
      const found = requests.find((r) => r._id?.toHexString() === id);
      if (!found) return null;
      Object.assign(found, {
        status,
        addedProductId: addedProductId ?? null,
        adminNote: adminNote ?? null,
        resolvedByEmail,
        resolvedAt: at,
        ...(notifiedAt !== undefined ? { notifiedAt } : {}),
        updatedAt: at,
      });
      return found;
    },
    async writeAuditLog(entry) {
      audits.push(entry.action);
    },
  };

  const deps = {
    store,
    emailSender: {
      async sendEmail(p: { to: string; subject: string; text: string }) {
        emails.push({ to: p.to, subject: p.subject });
        return true;
      },
    },
    whatsapp: {
      async send(p: { toPhone: string; bodyText: string }) {
        whatsapps.push(p.toPhone);
        return { sent: true as const, provider: "meta_cloud_api" as const };
      },
    },
    now: () => now,
  };

  return { storeId: storeId.toHexString(), catId: catId.toHexString(), internalStore, products, emails, whatsapps, audits, deps };
}

describe("internal nationwide store and product requests", () => {
  it("treats internal no-subaccount stores as selectable, bypasses split confirmation, and prices interstate deliveries flat", () => {
    const f = createFixture();
    expect(isStoreSelectable(f.internalStore)).toBe(true);
    expect(isSplitConfirmed(undefined, { subaccountCode: null, storeShareKobo: 500_000 })).toBe(true);

    // Inside local radius (Abuja ~4km away) -> normal distance-based pricing + Personal Shopper concierge
    const localQuote = quoteListDelivery({
      settings: LEGACY_FEE_SETTINGS,
      store: f.internalStore,
      recipientLocation: { lat: 9.1125, lng: 7.4793 },
      listTotalKobo: 1_000_000,
    });
    expect(localQuote.eligible).toBe(true);
    expect(localQuote.deliveryCostKobo).toBe(300_000);
    expect(localQuote.conciergeFeeKobo).toBeGreaterThan(0);
    expect(localQuote.deliveryOnlyMode).toBe(false);

    // Outside local radius (Lagos ~540km away) -> delivery-only mode at flat interstate fee (₦4,500), ₦0 concierge
    const interstateQuote = quoteListDelivery({
      settings: LEGACY_FEE_SETTINGS,
      store: f.internalStore,
      recipientLocation: { lat: 6.4549, lng: 3.4246 },
      listTotalKobo: 1_000_000,
    });
    expect(interstateQuote.eligible).toBe(true);
    expect(interstateQuote.deliveryCostKobo).toBe(450_000);
    expect(interstateQuote.conciergeFeeKobo).toBe(0);
    expect(interstateQuote.conciergeStoreShareKobo).toBe(0);
    expect(interstateQuote.deliveryOnlyMode).toBe(true);
  });

  it("hides distance beyond 5x discovery radius (showing city and state) and lets nationwide stores set flat interstate rates", async () => {
    expect(formatStoreCityState({ city: "Abuja", formattedAddress: "Wuse II, Abuja" })).toBe("Abuja, FCT");
    expect(formatStoreCityState({ city: "Lagos", formattedAddress: "Victoria Island, Lagos" })).toBe("Lagos, Lagos State");
    expect(
      formatStoreCityState({ city: "Nsukka", formattedAddress: "Odenigbo, Nsukka, Enugu State, Nigeria" }),
    ).toBe("Nsukka, Enugu State");

    const abujaNationwide: PartnerStoreDocument = {
      ...buildActiveStore({ name: "Gumdrup Care Store", branchName: "Abuja", city: "Abuja", lat: 9.0765, lng: 7.4793 }),
      isInternal: true,
      nationwide: true,
      acceptsWalkIns: false,
      interstateDeliveryFeeKobo: 450_000,
    };
    // ~20 km from Lekki recipient (within 5x discovery radius = 50 km, outside 15 km local delivery radius)
    const lagosMidNationwide: PartnerStoreDocument = {
      ...buildActiveStore({ name: "Glow Republic", branchName: "Ikeja", city: "Lagos", lat: 6.6018, lng: 3.3515 }),
      nationwide: true,
      maxDeliveryRadiusKm: 15,
      interstateDeliveryFeeKobo: 350_000,
    };
    const lagosNormal: PartnerStoreDocument = {
      ...buildActiveStore({ name: "Lekki Beauty", branchName: "Phase 1", city: "Lagos", lat: 6.4474, lng: 3.4723 }),
      nationwide: false,
      maxDeliveryRadiusKm: 15,
    };

    const allStores = [abujaNationwide, lagosMidNationwide, lagosNormal];
    const storeAudits: string[] = [];
    const repo = {
      async listAll() {
        return allStores;
      },
      async findById(id: string) {
        return allStores.find((s) => s._id?.toHexString() === id) ?? null;
      },
      async update(id: string, patch: Partial<PartnerStoreDocument>) {
        const found = allStores.find((s) => s._id?.toHexString() === id);
        if (!found) return null;
        Object.assign(found, patch);
        return found;
      },
    } as unknown as PartnerStoreRepository;

    const now = new Date("2026-12-03T15:00:00.000Z");
    const settingsDeps = {
      bypassCache: true,
      store: {
        async readAll() {
          return [
            { key: "storeDiscoveryRadiusKm", value: 10, updatedAt: now, updatedByEmail: "test@gumdrup.com" },
            { key: "deliveryOnlyDiscoveryRadiusKm", value: 10, updatedAt: now, updatedByEmail: "test@gumdrup.com" },
          ];
        },
        async upsertMany() {},
        async insertAuditLogs() {},
        async listAuditLogs() {
          return [];
        },
      },
    };

    const audit = {
      async insert(entry: { action: string }) {
        storeAudits.push(entry.action);
      },
      async listForEntity() {
        return [];
      },
    };

    // Recipient in Lekki, Lagos (6.4474, 3.4723)
    const { stores } = await findNearbyPartnerStores(
      { lat: 6.4474, lng: 3.4723 },
      { store: repo, settingsDeps },
    );

    const localDto = stores.find((s) => s.id === lagosNormal._id!.toHexString())!;
    const midDto = stores.find((s) => s.id === lagosMidNationwide._id!.toHexString())!;
    const farDto = stores.find((s) => s.id === abujaNationwide._id!.toHexString())!;

    expect(localDto.hideDistance).toBe(false);
    expect(localDto.outsideLocalRadius).toBe(false);

    // ~21 km away: within 5x radius (50 km) so distance shows, but outside 15 km local delivery radius
    expect(midDto.hideDistance).toBe(false);
    expect(midDto.outsideLocalRadius).toBe(true);
    expect(midDto.cityState).toBe("Lagos, Lagos State");

    // ~530 km away: beyond 5x radius (50 km) -> hide distance, show city & state, delivery-only mode
    expect(farDto.hideDistance).toBe(true);
    expect(farDto.outsideLocalRadius).toBe(true);
    expect(farDto.cityState).toBe("Abuja, FCT");

    // Normal non-nationwide store manager CANNOT set an inter-state delivery rate
    await expect(
      setStoreInterstateDeliveryFee(
        lagosNormal._id!.toHexString(),
        { interstateDeliveryFeeKobo: 500_000 },
        { email: "manager@lekkibeauty.com" },
        { store: repo, settingsDeps, audit },
      ),
    ).rejects.toMatchObject({ status: 403, code: "NATIONWIDE_NOT_ENABLED" });

    // Nationwide-enabled store manager CAN update its flat inter-state delivery rate
    const updated = await setStoreInterstateDeliveryFee(
      lagosMidNationwide._id!.toHexString(),
      { interstateDeliveryFeeKobo: 550_000 },
      { email: "manager@glowrepublic.com" },
      { store: repo, settingsDeps, audit },
    );
    expect(updated.interstateDeliveryFeeKobo).toBe(550_000);
    expect(storeAudits).toEqual(["store.interstate_fee_updated"]);
  });

  it("validates product requests, publishes sourced items to catalogue, and notifies the requester", async () => {
    const f = createFixture();

    // Unsafe URLs are rejected
    await expect(
      submitProductRequest(
        { storeId: f.storeId, productName: "CeraVe Cleanser", referenceUrl: "javascript:alert(1)" },
        { userId: "user-ada", email: "ada@example.com", name: "Ada" },
        f.deps,
      ),
    ).rejects.toThrow();

    const created = await submitProductRequest(
      {
        storeId: f.storeId,
        productName: "CeraVe Foaming Cleanser",
        brandName: "CeraVe",
        notes: "236ml bottle",
        referenceUrl: "https://example.com/cerave",
        photoUrl: "https://cdn.gumdrup.com/store-products/req.webp",
      },
      { userId: "user-ada", email: "ada@example.com", name: "Ada" },
      f.deps,
    );
    expect(created.status).toBe("open");

    const openList = await listAdminProductRequests({ status: "open" }, f.deps);
    expect(openList.counts.open).toBe(1);

    const resolved = await resolveAdminProductRequest(
      {
        action: "add_to_catalogue",
        requestId: created.id,
        name: "CeraVe Foaming Cleanser 236ml",
        brandName: "CeraVe",
        description: "Gentle foaming cleanser for normal to oily skin.",
        categoryId: f.catId,
        priceKobo: 1_450_000,
        photoUrl: created.photoUrl ?? "",
      },
      "founder@gumdrup.com",
      f.deps,
    );

    expect(resolved.request.status).toBe("added");
    expect(resolved.addedProductId).toBeTruthy();
    expect(f.products).toHaveLength(1);
    expect(f.products[0]).toMatchObject({
      storeId: f.storeId,
      approvalStatus: "approved",
      active: true,
      priceKobo: 1_450_000,
    });
    expect(f.emails).toHaveLength(1);
    expect(f.whatsapps).toEqual(["+2348031234567"]);
    expect(f.audits).toEqual(["product_request.added_to_catalogue"]);
  });
});
