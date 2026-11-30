import { describe, expect, it } from "vitest";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import type { PackageDocument, VendorDocument } from "@/lib/db/collections";
import {
  getAdminOverviewStats,
  parseOverviewDateRange,
  type OverviewStore,
} from "./overview";

const NOW = new Date("2026-11-27T12:00:00.000Z");

const ROOT_ACTOR: AuthenticatedActor = {
  userId: "u-root",
  email: "root@gumdrup.com",
  name: "Root Admin",
  authProvider: "email-code",
  role: "root",
  assignedCities: [],
  assignedZones: [],
};

const ABUJA_ADMIN: AuthenticatedActor = {
  userId: "u-abuja",
  email: "ops-abuja@gumdrup.com",
  name: "Abuja Ops",
  authProvider: "email-code",
  role: "location_admin",
  assignedCities: ["Abuja"],
  assignedZones: [],
};

const REGULAR_USER: AuthenticatedActor = {
  userId: "u-user",
  email: "ada@example.com",
  name: "Ada",
  authProvider: "email-code",
  role: "user",
  assignedCities: [],
  assignedZones: [],
};

function makePackage(overrides: Partial<PackageDocument>): PackageDocument {
  return {
    userId: "u1",
    cycleStartDate: "2026-11-01",
    shipDate: "2026-11-27",
    giftingCutoffDate: "2026-11-23",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Maitama",
    status: "open",
    fulfilmentStatus: "open",
    totalValueKobo: 1_500_000,
    createdAt: new Date("2026-11-20T10:00:00.000Z"),
    updatedAt: new Date("2026-11-20T10:00:00.000Z"),
    ...overrides,
  };
}

function makeVendor(overrides: Partial<VendorDocument>): VendorDocument {
  return {
    ownerAdminEmail: "ops-abuja@gumdrup.com",
    city: "Abuja",
    citySlug: "abuja",
    name: "Maitama Care",
    address: "Plot 1",
    phone: "+2348011111111",
    bankDetailsEncrypted: "enc",
    bankName: "GTBank",
    bankLast4: "1234",
    itemPricesKobo: { p1: 300_000, p2: 200_000 },
    active: true,
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    updatedAt: new Date("2026-11-01T10:00:00.000Z"),
    ...overrides,
  };
}


const breakdown = (deliveryCostKobo: number) => ({
  goodsKobo: 0,
  conciergeFeeKobo: 0,
  conciergeStoreShareKobo: 0,
  deliveryCostKobo,
  serviceChargeKobo: 0,
  totalKobo: 0,
  storeShareKobo: 0,
  gumdrupShareKobo: 0,
});

describe("parseOverviewDateRange", () => {
  it("defaults to 30d ending today", () => {
    const r = parseOverviewDateRange({}, NOW);
    expect(r.preset).toBe("30d");
    expect(r.fromIso).toBe("2026-10-29");
    expect(r.toIso).toBe("2026-11-27");
  });

  it("handles today, 7d, month, and all", () => {
    expect(parseOverviewDateRange({ range: "today" }, NOW).fromIso).toBe(
      "2026-11-27",
    );
    expect(parseOverviewDateRange({ range: "7d" }, NOW).fromIso).toBe(
      "2026-11-21",
    );
    expect(parseOverviewDateRange({ range: "month" }, NOW).fromIso).toBe(
      "2026-11-01",
    );
    const all = parseOverviewDateRange({ range: "all" }, NOW);
    expect(all.start).toBeNull();
    expect(all.end).toBeNull();
  });

  it("normalizes inverted custom ranges and falls back on invalid dates", () => {
    const inverted = parseOverviewDateRange(
      { range: "custom", from: "2026-11-20", to: "2026-11-10" },
      NOW,
    );
    expect(inverted.preset).toBe("custom");
    expect(inverted.fromIso).toBe("2026-11-10");
    expect(inverted.toIso).toBe("2026-11-20");

    const invalid = parseOverviewDateRange(
      { range: "custom", from: "bad", to: "2026-11-20" },
      NOW,
    );
    expect(invalid.preset).toBe("30d");
  });
});

describe("getAdminOverviewStats", () => {
  it("rejects non-admin users", async () => {
    await expect(
      getAdminOverviewStats(REGULAR_USER, { range: "30d" }, { now: () => NOW }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("computes root overview metrics accurately for selected duration and live queues", async () => {
    const store: OverviewStore = {
      listUsers: async () => [
        { createdAt: new Date("2026-11-25T10:00:00.000Z") },
        { createdAt: new Date("2026-11-26T10:00:00.000Z") },
        { createdAt: new Date("2026-09-01T10:00:00.000Z") },
      ],
      listRecipientProfiles: async () => [
        {
          usernameNormalized: "ada",
          waitlistedCity: null,
          createdAt: new Date("2026-11-25T10:00:00.000Z"),
        },
        {
          usernameNormalized: "zara",
          waitlistedCity: null,
          createdAt: new Date("2026-09-01T10:00:00.000Z"),
        },
        {
          usernameNormalized: "kemi",
          waitlistedCity: "Enugu",
          createdAt: new Date("2026-11-26T10:00:00.000Z"),
        },
      ],
      listPaidOrders: async () => [
        {
          payerType: "giver",
          totalKobo: 1_200_000,
          serviceChargeKobo: 120_000,
          lineBreakdown: breakdown(150_000),
          giver: {
            displayName: "Tunde",
            anonymous: false,
            note: null,
            email: "tunde@example.com",
          },
          paidAt: new Date("2026-11-25T10:00:00.000Z"),
          createdAt: new Date("2026-11-25T10:00:00.000Z"),
        },
        {
          payerType: "giver",
          totalKobo: 800_000,
          serviceChargeKobo: 80_000,
          lineBreakdown: breakdown(0),
          giver: {
            displayName: "Tunde",
            anonymous: false,
            note: null,
            email: "TUNDE@example.com",
          },
          paidAt: new Date("2026-11-26T10:00:00.000Z"),
          createdAt: new Date("2026-11-26T10:00:00.000Z"),
        },
        {
          payerType: "owner",
          totalKobo: 500_000,
          serviceChargeKobo: 50_000,
          lineBreakdown: breakdown(150_000),
          giver: {
            displayName: "Ada",
            anonymous: false,
            note: null,
            email: "ada@example.com",
          },
          paidAt: new Date("2026-11-26T12:00:00.000Z"),
          createdAt: new Date("2026-11-26T12:00:00.000Z"),
        },
        // Out of 7d window
        {
          payerType: "giver",
          totalKobo: 900_000,
          serviceChargeKobo: 90_000,
          lineBreakdown: breakdown(150_000),
          giver: {
            displayName: "Old",
            anonymous: false,
            note: null,
            email: "old@example.com",
          },
          paidAt: new Date("2026-10-01T12:00:00.000Z"),
          createdAt: new Date("2026-10-01T12:00:00.000Z"),
        },
      ],
      listPackages: async () => [
        // Old unclaimed open package (still counts in LIVE actionNeeded!)
        makePackage({
          fulfilmentStatus: "open",
          openedAt: new Date("2026-10-10T10:00:00.000Z"),
        }),
        makePackage({
          fulfilmentStatus: "delivered",
          commissionKobo: 200_000,
          deliveredAt: new Date("2026-11-26T15:00:00.000Z"),
        }),
        makePackage({
          fulfilmentStatus: "packed",
          openedAt: new Date("2026-11-25T15:00:00.000Z"),
        }),
      ],
      listVendors: async () => [
        makeVendor({ active: true }),
        makeVendor({ active: false, name: "Paused Shop" }),
      ],
      listCities: async () => [
        { name: "Abuja", slug: "abuja", isOpen: true },
        { name: "Lagos", slug: "lagos", isOpen: false },
      ],
      listPayables: async () => [
        {
          status: "unpaid",
          totalCostKobo: 700_000,
          createdAt: new Date("2026-11-25T10:00:00.000Z"),
        },
        {
          status: "paid",
          totalCostKobo: 400_000,
          createdAt: new Date("2026-10-05T10:00:00.000Z"),
        },
      ],
      listRefunds: async () => [
        {
          status: "due",
          amountKobo: 150_000,
          createdAt: new Date("2026-11-24T10:00:00.000Z"),
        },
        {
          status: "refunded",
          amountKobo: 100_000,
          createdAt: new Date("2026-11-24T10:00:00.000Z"),
        },
      ],
      listWaitlist: async () => [
        {
          city: "Enugu",
          cityNormalized: "enugu",
          createdAt: new Date("2026-11-25T10:00:00.000Z"),
        },
        {
          city: "Enugu",
          cityNormalized: "enugu",
          createdAt: new Date("2026-11-26T10:00:00.000Z"),
        },
        {
          city: "Port Harcourt",
          cityNormalized: "port harcourt",
          createdAt: new Date("2026-11-26T11:00:00.000Z"),
        },
      ],
    };

    const stats = await getAdminOverviewStats(
      ROOT_ACTOR,
      { range: "7d" },
      { store, now: () => NOW },
    );

    expect(stats.role).toBe("root");
    if (stats.role !== "root") throw new Error("expected root");

    expect(stats.users).toEqual({
      newInPeriod: 2,
      totalAllTime: 3,
      publishedListsInPeriod: 1,
      publishedListsAllTime: 2,
    });
    expect(stats.revenue.grossKobo).toBe(2_500_000);
    expect(stats.revenue.paidOrdersCount).toBe(3);
    expect(stats.revenue.serviceFeesKobo).toBe(250_000);
    expect(stats.revenue.vendorCostKobo).toBe(700_000);
    expect(stats.revenue.commissionCostKobo).toBe(200_000);
    expect(stats.revenue.netMarginKobo).toBe(1_600_000);

    expect(stats.givers).toEqual({
      giverOrdersCount: 2,
      giverRevenueKobo: 2_000_000,
      selfBuyOrdersCount: 1,
      selfBuyRevenueKobo: 500_000,
      uniqueGiversCount: 1,
      repeatGiversCount: 1,
    });

    expect(stats.packages).toEqual({
      total: 2,
      open: 0,
      inProgress: 1,
      delivered: 1,
      failed: 0,
    });
    // Live actionNeeded includes the older unclaimed open package
    expect(stats.actionNeeded.unclaimedOpenPackagesCount).toBe(1);
    expect(stats.actionNeeded.unpaidPayablesCount).toBe(1);
    expect(stats.actionNeeded.unpaidPayablesKobo).toBe(700_000);
    expect(stats.actionNeeded.pendingRefundsCount).toBe(1);
    expect(stats.actionNeeded.pendingRefundsKobo).toBe(150_000);

    expect(stats.supply).toEqual({
      activeVendorsCount: 1,
      totalVendorsCount: 2,
      openCitiesCount: 1,
      totalCitiesCount: 2,
    });
    expect(stats.waitlist).toEqual({
      signupsInPeriod: 3,
      totalAllTime: 3,
      topCity: { name: "Enugu", count: 2 },
    });
  });

  it("scopes location admin stats strictly to assigned cities and own commissions", async () => {
    let seenPackageFilter: unknown = null;
    let seenVendorFilter: unknown = null;

    const store: OverviewStore = {
      listUsers: async () => {
        throw new Error("Location admin must not query users");
      },
      listRecipientProfiles: async () => {
        throw new Error("Location admin must not query recipientProfiles");
      },
      listPaidOrders: async () => {
        throw new Error("Location admin must not query orders");
      },
      listPayables: async () => {
        throw new Error("Location admin must not query payables");
      },
      listRefunds: async () => {
        throw new Error("Location admin must not query refunds");
      },
      listWaitlist: async () => {
        throw new Error("Location admin must not query waitlist");
      },
      listCities: async () => {
        throw new Error("Location admin must not query cities");
      },
      listPackages: async (filter) => {
        seenPackageFilter = filter;
        return [
          makePackage({
            citySlug: "abuja",
            fulfilmentStatus: "open",
            openedAt: new Date("2026-11-26T10:00:00.000Z"),
          }),
          makePackage({
            citySlug: "abuja",
            fulfilmentStatus: "delivered",
            claimedByEmail: "ops-abuja@gumdrup.com",
            commissionKobo: 250_000,
            deliveredAt: new Date("2026-11-25T12:00:00.000Z"),
          }),
          makePackage({
            citySlug: "abuja",
            fulfilmentStatus: "packed",
            claimedByEmail: "ops-abuja@gumdrup.com",
            commissionKobo: 200_000,
            openedAt: new Date("2026-11-26T09:00:00.000Z"),
          }),
          // Delivered by a different admin in Abuja: counts in city packages, NOT in my commission/fulfilledByMe
          makePackage({
            citySlug: "abuja",
            fulfilmentStatus: "delivered",
            claimedByEmail: "other-admin@gumdrup.com",
            commissionKobo: 250_000,
            deliveredAt: new Date("2026-11-26T12:00:00.000Z"),
          }),
        ];
      },
      listVendors: async (filter) => {
        seenVendorFilter = filter;
        return [
          makeVendor({ active: true, itemPricesKobo: { p1: 100_000, p2: 200_000 } }),
          makeVendor({ active: true, itemPricesKobo: { p2: 210_000, p3: 300_000 } }),
          makeVendor({ active: false, itemPricesKobo: { p9: 500_000 } }),
        ];
      },
    };

    const stats = await getAdminOverviewStats(
      ABUJA_ADMIN,
      { range: "7d" },
      { store, now: () => NOW },
    );

    expect(stats.role).toBe("location_admin");
    if (stats.role !== "location_admin") throw new Error("expected location_admin");

    expect(seenPackageFilter).toEqual({
      $or: [
        { claimedByEmail: "ops-abuja@gumdrup.com" },
        { citySlug: { $in: ["abuja"] } },
      ],
    });
    expect(seenVendorFilter).toEqual({ citySlug: { $in: ["abuja"] } });

    expect(stats.packages).toEqual({
      total: 4,
      open: 1,
      inProgress: 1,
      delivered: 2,
      failed: 0,
    });
    expect(stats.commission).toEqual({
      earnedKobo: 250_000,
      pendingKobo: 200_000,
      deliveredCount: 1,
      activeClaimedCount: 1,
    });
    expect(stats.fulfilledByMe).toEqual({
      deliveredInPeriodCount: 1,
      activeClaimedCount: 1,
      failedInPeriodCount: 0,
    });
    expect(stats.vendors).toEqual({
      activeInMyCitiesCount: 2,
      pausedInMyCitiesCount: 1,
      productsCoveredCount: 3,
    });
    expect(stats.actionNeeded).toEqual({
      unclaimedOpenPackagesCount: 1,
      myActiveClaimedCount: 1,
    });
  });
});
