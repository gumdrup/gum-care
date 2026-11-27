import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { handleGetAdminPayables } from "@/app/api/admin/payables/handlers";
import { handlePostAdminTeam } from "@/app/api/admin/team/handlers";
import { handleGetAdminVendors } from "@/app/api/admin/vendors/handlers";
import type { AuthenticatedActor, AuthGuardDeps } from "@/lib/auth/guard";
import { listCatalogueForCity } from "@/lib/catalogue/service";
import type {
  AddressAccessLogDocument,
  AdminAssignmentDocument,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  VendorDocument,
  VendorPayableDocument,
} from "@/lib/db/collections";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import {
  assignVendorToPackage,
  claimPackageForActor,
  getEarningsSummaryForActor,
  getFulfilmentPackageDetail,
  listFulfilmentPackages,
  listRootVendorPayables,
  markVendorPayablePaidForRoot,
  overridePackageCommissionForRoot,
  updatePackageStatusForActor,
  type FulfilmentServiceDeps,
  type FulfilmentStore,
} from "./service";
import {
  FulfilmentError,
  saveVendorForActor,
  type VendorServiceDeps,
  type VendorStore,
} from "./vendors";

const TEST_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");

const rootActor: AuthenticatedActor = {
  userId: "root-1",
  email: "founder@gumdrup.com",
  name: "Founder",
  authProvider: "google",
  role: "root",
  assignedCities: [],
  assignedZones: [],
};

const abujaAdmin1: AuthenticatedActor = {
  userId: "admin-abj-1",
  email: "amina@gumdrup.com",
  name: "Amina",
  authProvider: "google",
  role: "location_admin",
  assignedCities: ["Abuja"],
  assignedZones: [],
};

const abujaAdmin2: AuthenticatedActor = {
  userId: "admin-abj-2",
  email: "sadiq@gumdrup.com",
  name: "Sadiq",
  authProvider: "google",
  role: "location_admin",
  assignedCities: ["Abuja"],
  assignedZones: [],
};

const lagosAdmin: AuthenticatedActor = {
  userId: "admin-lag-1",
  email: "tolu@gumdrup.com",
  name: "Tolu",
  authProvider: "google",
  role: "location_admin",
  assignedCities: ["Lagos"],
  assignedZones: [],
};

function guardFor(actor: AuthenticatedActor): AuthGuardDeps {
  return {
    getSession: async () => ({
      user: {
        id: actor.userId,
        email: actor.email,
        name: actor.name,
        authProvider: actor.authProvider,
      },
    }),
    rootAdminEmails:
      actor.role === "root" ? new Set([actor.email.toLowerCase()]) : new Set(),
    assignmentLookup: {
      findActiveAssignmentByEmail: async () =>
        actor.role === "location_admin"
          ? { cities: actor.assignedCities, zones: actor.assignedZones }
          : null,
    },
  };
}

function makeFixture() {
  const now = new Date("2026-11-18T10:00:00.000Z");
  const pkgAbjId = new ObjectId();
  const pkgLagId = new ObjectId();
  const prod1Id = new ObjectId().toHexString();
  const prod2Id = new ObjectId().toHexString();

  const packages: PackageDocument[] = [
    {
      _id: pkgAbjId,
      userId: "user-zara",
      cycleStartDate: "2026-11-28",
      shipDate: "2026-11-25",
      giftingCutoffDate: "2026-11-20",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      status: "locked",
      fulfilmentStatus: "open",
      openedAt: now,
      claimedByEmail: null,
      totalValueKobo: 970_000,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: pkgLagId,
      userId: "user-ada",
      cycleStartDate: "2026-11-29",
      shipDate: "2026-11-26",
      giftingCutoffDate: "2026-11-21",
      city: "Lagos",
      citySlug: "lagos",
      zone: "Lekki",
      status: "locked",
      fulfilmentStatus: "open",
      openedAt: now,
      claimedByEmail: null,
      totalValueKobo: 320_000,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const profiles: RecipientProfileDocument[] = [
    {
      _id: new ObjectId(),
      userId: "user-zara",
      name: "Zara",
      phone: "+2348039990001",
      username: "zara",
      usernameNormalized: "zara",
      usernameChangedAt: null,
      lastPeriodStartDate: "2026-10-31",
      cycleLengthDays: 28,
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      address: {
        street: "22 Aminu Kano Crescent, Flat 3",
        area: "Wuse II",
        landmark: "Opposite Banex",
      },
      waitlistedCity: null,
      headerImage: null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const orders: OrderDocument[] = [
    {
      _id: new ObjectId(),
      reference: "ord-abj-1",
      packageId: pkgAbjId.toHexString(),
      ownerUserId: "user-zara",
      payerType: "giver",
      status: "paid",
      holdToken: "tok",
      giver: {
        displayName: "Secret Giver Name",
        anonymous: false,
        note: "Hope this brightens your week!",
        email: "giver@example.com",
      },
      lines: [
        {
          productId: prod1Id,
          name: "Organic Pads",
          priceKobo: 320_000,
          serviceFeeKobo: 95_000,
          status: "gifted",
          packageId: pkgAbjId.toHexString(),
        },
        {
          productId: prod2Id,
          name: "Heat Patches",
          priceKobo: 650_000,
          serviceFeeKobo: 190_000,
          status: "gifted",
          packageId: pkgAbjId.toHexString(),
        },
      ],
      itemsSubtotalKobo: 970_000,
      serviceFeeKobo: 285_000,
      deliveryFeeKobo: 250_000,
      deliveryIncluded: true,
      totalKobo: 1_505_000,
      snapshot: {
        serviceFeeTiers: DEFAULT_SETTINGS.serviceFeeTiers,
        deliveryFeeKobo: 250_000,
        itemsPerBasket: 6,
        holdMinutes: 10,
        paymentHoldMinutes: 15,
      },
      reminderConsent: null,
      provider: "fake",
      providerSessionId: "sess-1",
      createdAt: now,
      paidAt: now,
    },
  ];

  const assignments: AdminAssignmentDocument[] = [
    {
      _id: new ObjectId(),
      email: abujaAdmin1.email,
      emailNormalized: abujaAdmin1.email,
      role: "location_admin",
      cities: ["Abuja"],
      zones: [],
      defaultCommissionKobo: 90_000, // ₦900 per delivered package
      active: true,
      invitedByEmail: rootActor.email,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const vendors: VendorDocument[] = [];
  const payables: VendorPayableDocument[] = [];
  const addressLogs: AddressAccessLogDocument[] = [];

  const vendorStore: VendorStore = {
    async list(filter) {
      const owner = (filter as { ownerAdminEmail?: string }).ownerAdminEmail;
      return vendors
        .filter((v) => (owner ? v.ownerAdminEmail === owner : true))
        .map((v) => ({ ...v }));
    },
    async findById(id) {
      return vendors.find((v) => v._id?.toHexString() === id) ?? null;
    },
    async insert(doc) {
      const stored = { ...doc, _id: new ObjectId() };
      vendors.push(stored);
      return stored;
    },
    async update(id, patch) {
      const found = vendors.find((v) => v._id?.toHexString() === id);
      if (!found) return null;
      Object.assign(found, patch);
      return { ...found };
    },
  };

  const fulfilmentStore: FulfilmentStore = {
    async listPackages(filter) {
      return packages
        .filter((pkg) => {
          const f = filter as Record<string, unknown>;
          if (f.$or && Array.isArray(f.$or)) {
            return (f.$or as Array<Record<string, unknown>>).some((branch) => {
              if (branch.claimedByEmail) {
                const statusIn = (branch.fulfilmentStatus as { $in?: string[] })?.$in;
                return (
                  pkg.claimedByEmail === branch.claimedByEmail &&
                  (!statusIn || statusIn.includes(pkg.fulfilmentStatus ?? "collecting"))
                );
              }
              if (branch.fulfilmentStatus === "open") {
                const cityIn = (branch.citySlug as { $in?: string[] })?.$in ?? [];
                return (
                  pkg.fulfilmentStatus === "open" && cityIn.includes(pkg.citySlug)
                );
              }
              return false;
            });
          }
          if (f.claimedByEmail && pkg.claimedByEmail !== f.claimedByEmail) {
            return false;
          }
          const statusIn = (f.fulfilmentStatus as { $in?: string[] })?.$in;
          if (statusIn && !statusIn.includes(pkg.fulfilmentStatus ?? "collecting")) {
            return false;
          }
          return true;
        })
        .map((p) => ({ ...p }));
    },
    async findPackageById(id) {
      const found = packages.find((p) => p._id?.toHexString() === id);
      return found ? { ...found } : null;
    },
    async claimPackageAtomic({ packageId, adminEmail, commissionKobo, now: ts }) {
      const found = packages.find(
        (p) => p._id?.toHexString() === packageId && p.fulfilmentStatus === "open",
      );
      if (!found) return null;
      found.fulfilmentStatus = "claimed";
      found.claimedByEmail = adminEmail.toLowerCase();
      found.claimedAt = ts;
      found.commissionKobo = commissionKobo;
      found.updatedAt = ts;
      return { ...found };
    },
    async updatePackage(packageId, patch) {
      const found = packages.find((p) => p._id?.toHexString() === packageId);
      if (!found) return null;
      Object.assign(found, patch);
      return { ...found };
    },
    async findProfileByUserId(userId) {
      return profiles.find((p) => p.userId === userId) ?? null;
    },
    async listPaidOrdersForPackage(packageId) {
      return orders.filter((o) => o.packageId === packageId && o.status === "paid");
    },
    async listPaidOrdersForPackages(packageIds) {
      const set = new Set(packageIds);
      return orders.filter((o) => set.has(o.packageId) && o.status === "paid");
    },
    async findAdminAssignment(emailNormalized) {
      return (
        assignments.find((a) => a.emailNormalized === emailNormalized) ?? null
      );
    },
    async findVendorById(vendorId) {
      return vendors.find((v) => v._id?.toHexString() === vendorId) ?? null;
    },
    async listVendorsByIds(vendorIds) {
      const set = new Set(vendorIds);
      return vendors.filter((v) => v._id && set.has(v._id.toHexString()));
    },
    async upsertPayable(doc) {
      const existing = payables.find(
        (p) => p.packageId === doc.packageId && p.status === "unpaid",
      );
      if (existing) {
        Object.assign(existing, doc, { _id: existing._id });
        return { ...existing };
      }
      const created = { ...doc, _id: new ObjectId() };
      payables.push(created);
      return { ...created };
    },
    async findPayableByPackageId(packageId) {
      return payables.find((p) => p.packageId === packageId) ?? null;
    },
    async findPayableById(payableId) {
      return payables.find((p) => p._id?.toHexString() === payableId) ?? null;
    },
    async listPayables(status) {
      return payables
        .filter((p) => (status ? p.status === status : true))
        .map((p) => ({ ...p }));
    },
    async markPayablePaidAtomic({ payableId, paymentReference, paidByEmail, now: ts }) {
      const found = payables.find(
        (p) => p._id?.toHexString() === payableId && p.status === "unpaid",
      );
      if (!found) return null;
      found.status = "paid";
      found.paymentReference = paymentReference;
      found.paidByEmail = paidByEmail;
      found.paidAt = ts;
      found.updatedAt = ts;
      return { ...found };
    },
    async insertAddressAccessLog(entry) {
      addressLogs.push({ ...entry, _id: new ObjectId() });
    },
    async listAddressAccessLogs(packageId) {
      return addressLogs.filter((l) => l.packageId === packageId);
    },
  };

  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () =>
        Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };

  const vendorDeps: VendorServiceDeps = {
    store: vendorStore,
    encryptionKey: TEST_ENCRYPTION_KEY,
    cityDeps: {
      store: {
        listAll: async () => [
          {
            name: "Abuja",
            slug: "abuja",
            countryCode: "NG",
            countryName: "Nigeria",
            isOpen: true,
            createdAt: now,
            updatedAt: now,
          },
          {
            name: "Lagos",
            slug: "lagos",
            countryCode: "NG",
            countryName: "Nigeria",
            isOpen: true,
            createdAt: now,
            updatedAt: now,
          },
        ],
        findBySlug: async () => null,
        seedCities: async () => {},
        insertWaitlist: async () => {},
      },
    },
    now: () => now,
  };

  const fulfilmentDeps: FulfilmentServiceDeps = {
    store: fulfilmentStore,
    settingsDeps,
    encryptionKey: TEST_ENCRYPTION_KEY,
    now: () => now,
  };

  return {
    pkgAbjId: pkgAbjId.toHexString(),
    pkgLagId: pkgLagId.toHexString(),
    prod1Id,
    prod2Id,
    packages,
    vendors,
    payables,
    addressLogs,
    vendorDeps,
    fulfilmentDeps,
  };
}

describe("Phase 4 fulfilment, vendors, bank protection, and earnings", () => {
  it("prevents an admin from ever seeing or claiming a package outside their assigned cities", async () => {
    const { pkgAbjId, pkgLagId, fulfilmentDeps } = makeFixture();

    const abjQueue = await listFulfilmentPackages(abujaAdmin1, fulfilmentDeps);
    expect(abjQueue.map((p) => p.id)).toEqual([pkgAbjId]);

    // Lagos admin cannot view or claim Abuja's package.
    await expect(
      getFulfilmentPackageDetail(lagosAdmin, pkgAbjId, fulfilmentDeps),
    ).rejects.toMatchObject({ status: 403, code: "LOCATION_FORBIDDEN" });

    await expect(
      claimPackageForActor(lagosAdmin, pkgAbjId, fulfilmentDeps),
    ).rejects.toMatchObject({ status: 403, code: "LOCATION_FORBIDDEN" });

    // Abuja admin cannot view Lagos's package.
    await expect(
      getFulfilmentPackageDetail(abujaAdmin1, pkgLagId, fulfilmentDeps),
    ).rejects.toMatchObject({ status: 403, code: "LOCATION_FORBIDDEN" });

    // Location admin cannot edit their own assigned cities via /api/admin/team.
    const teamAttempt = await handlePostAdminTeam(
      new Request("http://localhost:3000/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: abujaAdmin1.email,
          cities: ["Abuja", "Lagos"],
        }),
      }),
      { guard: guardFor(abujaAdmin1) },
    );
    expect(teamAttempt.status).toBe(403);
  });

  it("ensures exactly one winner when two admins race to claim the same package", async () => {
    const { pkgAbjId, fulfilmentDeps } = makeFixture();

    const results = await Promise.allSettled([
      claimPackageForActor(abujaAdmin1, pkgAbjId, fulfilmentDeps),
      claimPackageForActor(abujaAdmin2, pkgAbjId, fulfilmentDeps),
    ]);

    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected");

    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const err = (lost[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(FulfilmentError);
    expect((err as FulfilmentError).status).toBe(409);
    expect((err as FulfilmentError).code).toBe("ALREADY_CLAIMED");
  });

  it("hides full vendor bank details from admin APIs and decrypts them only for root", async () => {
    const { pkgAbjId, prod1Id, prod2Id, vendors, vendorDeps, fulfilmentDeps } =
      makeFixture();

    const saved = await saveVendorForActor(
      abujaAdmin1,
      {
        city: "Abuja",
        name: "Wuse Care Pharmacy",
        address: "Plot 12 Wuse II",
        phone: "+2348035551234",
        bankDetails: {
          bankName: "Access Bank",
          accountNumber: "0099887766",
          accountName: "Wuse Care Pharmacy Ltd",
        },
        itemPricesKobo: {
          [prod1Id]: 200_000,
          [prod2Id]: 400_000,
        },
        active: true,
      },
      vendorDeps,
    );

    // Raw DB document holds ciphertext, never plaintext account number.
    expect(vendors[0]?.bankDetailsEncrypted).toMatch(/^v1:/);
    expect(vendors[0]?.bankDetailsEncrypted).not.toContain("0099887766");

    // Admin API response contains ONLY last4, never full account number or ciphertext.
    const adminVendorsRes = await handleGetAdminVendors({
      guard: guardFor(abujaAdmin1),
      vendors: vendorDeps,
    });
    expect(adminVendorsRes.status).toBe(200);
    const adminBody = JSON.stringify(await adminVendorsRes.json());
    expect(adminBody).toContain("7766");
    expect(adminBody).not.toContain("0099887766");
    expect(adminBody).not.toContain("bankDetailsEncrypted");

    // Claim + assign vendor to create a payable.
    await claimPackageForActor(abujaAdmin1, pkgAbjId, fulfilmentDeps);
    await assignVendorToPackage(abujaAdmin1, pkgAbjId, saved.id, fulfilmentDeps);

    // Location admin is blocked from root payables endpoint (403).
    const adminPayablesRes = await handleGetAdminPayables({
      guard: guardFor(abujaAdmin1),
      fulfilment: fulfilmentDeps,
    });
    expect(adminPayablesRes.status).toBe(403);

    // Root session sees decrypted full bank details.
    const rootPayablesRes = await handleGetAdminPayables({
      guard: guardFor(rootActor),
      fulfilment: fulfilmentDeps,
    });
    expect(rootPayablesRes.status).toBe(200);
    const rootPayload = await rootPayablesRes.json();
    expect(rootPayload.groups[0].bankDetails).toEqual({
      bankName: "Access Bank",
      accountNumber: "0099887766",
      accountName: "Wuse Care Pharmacy Ltd",
    });
  });

  it("logs every address view, hides address before claim and after Delivered, and updates commission on root override", async () => {
    const {
      pkgAbjId,
      prod1Id,
      prod2Id,
      addressLogs,
      vendorDeps,
      fulfilmentDeps,
    } = makeFixture();

    // Before claiming: address is hidden and no access log is recorded.
    const beforeClaim = await getFulfilmentPackageDetail(
      abujaAdmin1,
      pkgAbjId,
      fulfilmentDeps,
    );
    expect(beforeClaim.deliveryAccess.visible).toBe(false);
    expect(beforeClaim.deliveryAccess.address).toBeNull();
    expect(addressLogs).toHaveLength(0);
    // Giver name and cycle dates are never exposed to location admin.
    const serialized = JSON.stringify(beforeClaim);
    expect(serialized).not.toContain("Secret Giver Name");
    expect(serialized).not.toContain("2026-10-31");

    // After claiming: address & phone unlock and view is logged.
    const afterClaim = await claimPackageForActor(
      abujaAdmin1,
      pkgAbjId,
      fulfilmentDeps,
    );
    expect(afterClaim.deliveryAccess.visible).toBe(true);
    expect(afterClaim.deliveryAccess.address?.street).toContain("Aminu Kano");
    expect(afterClaim.deliveryAccess.recipientPhone).toBe("+2348039990001");
    expect(addressLogs).toHaveLength(1);
    expect(addressLogs[0]?.adminEmail).toBe(abujaAdmin1.email);

    // Pending earnings reflect ₦900 default commission before Delivered.
    const pendingEarnings = await getEarningsSummaryForActor(
      abujaAdmin1,
      fulfilmentDeps,
    );
    expect(pendingEarnings.allTime.earnedKobo).toBe(0);
    expect(pendingEarnings.allTime.pendingKobo).toBe(90_000);

    // Assign vendor -> WhatsApp order link + payable created.
    const vendor = await saveVendorForActor(
      abujaAdmin1,
      {
        city: "Abuja",
        name: "Wuse Care Pharmacy",
        address: "Plot 12 Wuse II",
        phone: "+2348035551234",
        bankDetails: {
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "Wuse Care Ltd",
        },
        itemPricesKobo: { [prod1Id]: 200_000, [prod2Id]: 400_000 },
        active: true,
      },
      vendorDeps,
    );
    const assigned = await assignVendorToPackage(
      abujaAdmin1,
      pkgAbjId,
      vendor.id,
      fulfilmentDeps,
    );
    expect(assigned.fulfilmentStatus).toBe("vendor_assigned");
    expect(assigned.payableTotalCostKobo).toBe(600_000);
    expect(assigned.whatsappOrderUrl).toContain("https://wa.me/2348035551234?text=");

    // Root marks payable paid manually -> package advances to vendor_paid.
    const groups = await listRootVendorPayables(rootActor, fulfilmentDeps);
    const payableId = groups[0]!.payables[0]!.id;
    await markVendorPayablePaidForRoot(
      rootActor,
      payableId,
      "GTB-TRF-9981",
      fulfilmentDeps,
    );

    // Admin moves through packed -> out_for_delivery -> delivered.
    await updatePackageStatusForActor(
      abujaAdmin1,
      pkgAbjId,
      { status: "packed" },
      fulfilmentDeps,
    );
    await updatePackageStatusForActor(
      abujaAdmin1,
      pkgAbjId,
      { status: "out_for_delivery" },
      fulfilmentDeps,
    );
    const delivered = await updatePackageStatusForActor(
      abujaAdmin1,
      pkgAbjId,
      { status: "delivered" },
      fulfilmentDeps,
    );

    // Once Delivered, delivery address & phone are hidden again from location admin!
    expect(delivered.fulfilmentStatus).toBe("delivered");
    expect(delivered.deliveryAccess.visible).toBe(false);
    expect(delivered.deliveryAccess.address).toBeNull();
    expect(delivered.deliveryAccess.recipientPhone).toBeNull();

    // Earnings now count ₦900 as earned.
    const earnedBeforeOverride = await getEarningsSummaryForActor(
      abujaAdmin1,
      fulfilmentDeps,
    );
    expect(earnedBeforeOverride.allTime.earnedKobo).toBe(90_000);
    expect(earnedBeforeOverride.allTime.pendingKobo).toBe(0);

    // Root overrides commission on this single package to ₦1,200.
    await overridePackageCommissionForRoot(
      rootActor,
      pkgAbjId,
      120_000,
      fulfilmentDeps,
    );

    const earnedAfterOverride = await getEarningsSummaryForActor(
      abujaAdmin1,
      fulfilmentDeps,
    );
    expect(earnedAfterOverride.allTime.earnedKobo).toBe(120_000);

    // Root earnings view includes vendor cost, service fee, delivery fee, and net margin.
    const rootEarnings = await getEarningsSummaryForActor(
      rootActor,
      fulfilmentDeps,
    );
    const row = rootEarnings.packages[0]!;
    expect(row.vendorCostKobo).toBe(600_000);
    expect(row.serviceFeeKobo).toBe(285_000);
    expect(row.deliveryFeeKobo).toBe(250_000);
    expect(row.commissionKobo).toBe(120_000);
    // Items (970,000) + Service fee (285,000) + Delivery (250,000) - Vendor (600,000) - Commission (120,000) = 785,000
    expect(row.netMarginKobo).toBe(785_000);
  });

  it("gates catalogue items in a city to only items supplied by an active vendor there", async () => {
    const p1 = new ObjectId();
    const p2 = new ObjectId();
    const now = new Date();
    const docs = [
      {
        _id: p1,
        slug: "pads",
        name: "Pads",
        description: "",
        photoUrl: "",
        active: true,
        cityPricesKobo: { abuja: 300_000 },
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: p2,
        slug: "tea",
        name: "Tea",
        description: "",
        photoUrl: "",
        active: true,
        cityPricesKobo: { abuja: 350_000 },
        createdAt: now,
        updatedAt: now,
      },
    ];

    const gated = await listCatalogueForCity("abuja", {
      store: {
        listAll: async () => docs,
        listSuppliedProductIdsForCity: async () => new Set([p1.toHexString()]),
        seedIfEmpty: async () => {},
        upsert: async () => docs[0]!,
      },
    });

    expect(gated.map((i) => i.slug)).toEqual(["pads"]);
  });
});
