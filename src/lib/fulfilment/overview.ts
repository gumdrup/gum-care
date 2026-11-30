import type { Filter } from "mongodb";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CityDocument,
  type CityWaitlistDocument,
  type FulfilmentStatus,
  type OrderDocument,
  type PackageDocument,
  type RecipientProfileDocument,
  type RefundDueDocument,
  type UserDocument,
  type VendorDocument,
  type VendorPayableDocument,
} from "@/lib/db/collections";
import {
  normalizeAssignedCitySlugs,
  normalizeAssignedZones,
} from "./authz";
import { FulfilmentError } from "./vendors";

export type OverviewRangePreset =
  | "today"
  | "7d"
  | "30d"
  | "month"
  | "all"
  | "custom";

export interface OverviewDateRange {
  preset: OverviewRangePreset;
  fromIso: string | null;
  toIso: string | null;
  start: Date | null;
  end: Date | null;
  label: string;
}

export interface OverviewPipelineCounts {
  total: number;
  collecting: number;
  open: number;
  claimed: number;
  vendor_assigned: number;
  vendor_paid: number;
  packed: number;
  out_for_delivery: number;
  delivered: number;
  failed: number;
  inProgress: number;
}

export interface RootOverviewStatsDto {
  role: "root";
  range: OverviewDateRange;
  users: {
    newInPeriod: number;
    totalAllTime: number;
    publishedListsInPeriod: number;
    publishedListsAllTime: number;
  };
  revenue: {
    grossKobo: number;
    paidOrdersCount: number;
    serviceFeesKobo: number;
    deliveryFeesKobo: number;
    vendorCostKobo: number;
    commissionCostKobo: number;
    netMarginKobo: number;
  };
  packages: {
    total: number;
    open: number;
    inProgress: number;
    delivered: number;
    failed: number;
  };
  liabilities: {
    unpaidPayablesCount: number;
    unpaidPayablesKobo: number;
    pendingRefundsCount: number;
    pendingRefundsKobo: number;
  };
  supply: {
    activeVendorsCount: number;
    totalVendorsCount: number;
    openCitiesCount: number;
    totalCitiesCount: number;
  };
  waitlist: {
    signupsInPeriod: number;
    totalAllTime: number;
    topCity: { name: string; count: number } | null;
  };
  givers: {
    giverOrdersCount: number;
    giverRevenueKobo: number;
    selfBuyOrdersCount: number;
    selfBuyRevenueKobo: number;
    uniqueGiversCount: number;
    repeatGiversCount: number;
  };
  actionNeeded: {
    unclaimedOpenPackagesCount: number;
    unpaidPayablesCount: number;
    unpaidPayablesKobo: number;
    pendingRefundsCount: number;
    pendingRefundsKobo: number;
  };
  pipeline: OverviewPipelineCounts;
}

export interface LocationOverviewStatsDto {
  role: "location_admin";
  range: OverviewDateRange;
  assignedCities: string[];
  packages: {
    total: number;
    open: number;
    inProgress: number;
    delivered: number;
    failed: number;
  };
  commission: {
    earnedKobo: number;
    pendingKobo: number;
    deliveredCount: number;
    activeClaimedCount: number;
  };
  fulfilledByMe: {
    deliveredInPeriodCount: number;
    activeClaimedCount: number;
    failedInPeriodCount: number;
  };
  vendors: {
    activeInMyCitiesCount: number;
    pausedInMyCitiesCount: number;
    productsCoveredCount: number;
  };
  actionNeeded: {
    unclaimedOpenPackagesCount: number;
    myActiveClaimedCount: number;
  };
  pipeline: OverviewPipelineCounts;
}

export type AdminOverviewStatsDto =
  | RootOverviewStatsDto
  | LocationOverviewStatsDto;

export interface OverviewStore {
  listUsers(): Promise<Pick<UserDocument, "createdAt">[]>;
  listRecipientProfiles(): Promise<
    Pick<
      RecipientProfileDocument,
      "usernameNormalized" | "waitlistedCity" | "createdAt"
    >[]
  >;
  listPaidOrders(): Promise<
    Pick<
      OrderDocument,
      | "payerType"
      | "totalKobo"
      | "serviceChargeKobo"
      | "lineBreakdown"
      | "giver"
      | "paidAt"
      | "createdAt"
    >[]
  >;
  listPackages(filter?: Filter<PackageDocument>): Promise<PackageDocument[]>;
  listVendors(filter?: Filter<VendorDocument>): Promise<VendorDocument[]>;
  listCities(): Promise<Pick<CityDocument, "name" | "slug" | "isOpen">[]>;
  listPayables(): Promise<
    Pick<VendorPayableDocument, "status" | "totalCostKobo" | "createdAt">[]
  >;
  listRefunds(): Promise<
    Pick<RefundDueDocument, "status" | "amountKobo" | "createdAt">[]
  >;
  listWaitlist(): Promise<
    Pick<CityWaitlistDocument, "city" | "cityNormalized" | "createdAt">[]
  >;
}

export interface OverviewServiceDeps {
  store?: OverviewStore;
  now?: () => Date;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function endOfUtcDay(isoDate: string): Date {
  return new Date(`${isoDate}T23:59:59.999Z`);
}

function formatShortDate(isoDate: string): string {
  const date = startOfUtcDay(isoDate);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function parseOverviewDateRange(
  input: { range?: string; from?: string; to?: string },
  now: Date = new Date(),
): OverviewDateRange {
  const todayIso = toIsoDateUtc(now);
  const rawPreset = (input.range ?? "30d").toLowerCase();

  if (rawPreset === "all") {
    return {
      preset: "all",
      fromIso: null,
      toIso: null,
      start: null,
      end: null,
      label: "All time",
    };
  }

  if (rawPreset === "today") {
    return {
      preset: "today",
      fromIso: todayIso,
      toIso: todayIso,
      start: startOfUtcDay(todayIso),
      end: endOfUtcDay(todayIso),
      label: `Today (${formatShortDate(todayIso)})`,
    };
  }

  if (rawPreset === "7d") {
    const startDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6),
    );
    const fromIso = toIsoDateUtc(startDate);
    return {
      preset: "7d",
      fromIso,
      toIso: todayIso,
      start: startOfUtcDay(fromIso),
      end: endOfUtcDay(todayIso),
      label: `Last 7 days (${formatShortDate(fromIso)} – ${formatShortDate(todayIso)})`,
    };
  }

  if (rawPreset === "month") {
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const fromIso = toIsoDateUtc(monthStart);
    return {
      preset: "month",
      fromIso,
      toIso: todayIso,
      start: startOfUtcDay(fromIso),
      end: endOfUtcDay(todayIso),
      label: `This month (${formatShortDate(fromIso)} – ${formatShortDate(todayIso)})`,
    };
  }

  if (
    rawPreset === "custom" &&
    input.from &&
    input.to &&
    ISO_DATE_RE.test(input.from) &&
    ISO_DATE_RE.test(input.to)
  ) {
    const startCheck = startOfUtcDay(input.from);
    const endCheck = endOfUtcDay(input.to);
    if (!Number.isNaN(startCheck.getTime()) && !Number.isNaN(endCheck.getTime())) {
      const [fromIso, toIso] =
        input.from <= input.to
          ? [input.from, input.to]
          : [input.to, input.from];
      return {
        preset: "custom",
        fromIso,
        toIso,
        start: startOfUtcDay(fromIso),
        end: endOfUtcDay(toIso),
        label:
          fromIso === toIso
            ? formatShortDate(fromIso)
            : `${formatShortDate(fromIso)} – ${formatShortDate(toIso)}`,
      };
    }
  }

  // Default: Last 30 days
  const startDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29),
  );
  const fromIso = toIsoDateUtc(startDate);
  return {
    preset: "30d",
    fromIso,
    toIso: todayIso,
    start: startOfUtcDay(fromIso),
    end: endOfUtcDay(todayIso),
    label: `Last 30 days (${formatShortDate(fromIso)} – ${formatShortDate(todayIso)})`,
  };
}

function isInRange(date: Date | null | undefined, range: OverviewDateRange): boolean {
  if (!range.start && !range.end) return true;
  if (!date) return false;
  const ms = date.getTime();
  if (range.start && ms < range.start.getTime()) return false;
  if (range.end && ms > range.end.getTime()) return false;
  return true;
}

function effectiveCommissionKobo(pkg: PackageDocument): number {
  if (typeof pkg.commissionOverrideKobo === "number") {
    return pkg.commissionOverrideKobo;
  }
  return pkg.commissionKobo ?? 0;
}

const IN_PROGRESS_STATUSES = new Set<FulfilmentStatus>([
  "claimed",
  "vendor_assigned",
  "vendor_paid",
  "packed",
  "out_for_delivery",
]);

function packageActivityDate(pkg: PackageDocument): Date {
  const status = pkg.fulfilmentStatus ?? "collecting";
  if (status === "delivered" && pkg.deliveredAt) return pkg.deliveredAt;
  if (status === "failed" && pkg.failedAt) return pkg.failedAt;
  return pkg.openedAt ?? pkg.createdAt ?? pkg.updatedAt;
}

function buildPipelineCounts(packages: PackageDocument[]): OverviewPipelineCounts {
  const counts: OverviewPipelineCounts = {
    total: packages.length,
    collecting: 0,
    open: 0,
    claimed: 0,
    vendor_assigned: 0,
    vendor_paid: 0,
    packed: 0,
    out_for_delivery: 0,
    delivered: 0,
    failed: 0,
    inProgress: 0,
  };

  for (const pkg of packages) {
    const status: FulfilmentStatus = pkg.fulfilmentStatus ?? "collecting";
    counts[status] += 1;
    if (IN_PROGRESS_STATUSES.has(status)) {
      counts.inProgress += 1;
    }
  }

  return counts;
}

function createMongoOverviewStore(): OverviewStore {
  return {
    async listUsers() {
      const db = await getDb();
      const { users } = getCollections(db);
      return users
        .find({}, { projection: { createdAt: 1 } })
        .toArray();
    },
    async listRecipientProfiles() {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles
        .find(
          {},
          {
            projection: {
              usernameNormalized: 1,
              waitlistedCity: 1,
              createdAt: 1,
            },
          },
        )
        .toArray();
    },
    async listPaidOrders() {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders
        .find(
          { status: "paid" },
          {
            projection: {
              payerType: 1,
              totalKobo: 1,
              serviceChargeKobo: 1,
              lineBreakdown: 1,
              giver: 1,
              paidAt: 1,
              createdAt: 1,
            },
          },
        )
        .toArray();
    },
    async listPackages(filter = {}) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.find(filter).toArray();
    },
    async listVendors(filter = {}) {
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.find(filter).toArray();
    },
    async listCities() {
      const db = await getDb();
      const { cities } = getCollections(db);
      return cities
        .find({}, { projection: { name: 1, slug: 1, isOpen: 1 } })
        .toArray();
    },
    async listPayables() {
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      return vendorPayables
        .find(
          {},
          { projection: { status: 1, totalCostKobo: 1, createdAt: 1 } },
        )
        .toArray();
    },
    async listRefunds() {
      const db = await getDb();
      const { refundDues } = getCollections(db);
      return refundDues
        .find(
          {},
          { projection: { status: 1, amountKobo: 1, createdAt: 1 } },
        )
        .toArray();
    },
    async listWaitlist() {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      return cityWaitlist
        .find(
          {},
          { projection: { city: 1, cityNormalized: 1, createdAt: 1 } },
        )
        .toArray();
    },
  };
}

export async function getAdminOverviewStats(
  actor: AuthenticatedActor,
  rangeInput: { range?: string; from?: string; to?: string } = {},
  deps: OverviewServiceDeps = {},
): Promise<AdminOverviewStatsDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoOverviewStore();
  const now = (deps.now ?? (() => new Date()))();
  const range = parseOverviewDateRange(rangeInput, now);

  if (actor.role === "root") {
    const [
      users,
      profiles,
      paidOrders,
      allPackages,
      allVendors,
      allCities,
      allPayables,
      allRefunds,
      allWaitlist,
    ] = await Promise.all([
      store.listUsers(),
      store.listRecipientProfiles(),
      store.listPaidOrders(),
      store.listPackages({}),
      store.listVendors({}),
      store.listCities(),
      store.listPayables(),
      store.listRefunds(),
      store.listWaitlist(),
    ]);

    const newUsersInPeriod = users.filter((u) =>
      isInRange(u.createdAt, range),
    ).length;

    const publishedProfiles = profiles.filter(
      (p) => Boolean(p.usernameNormalized) && !p.waitlistedCity,
    );
    const publishedListsInPeriod = publishedProfiles.filter((p) =>
      isInRange(p.createdAt, range),
    ).length;

    // Orders & givers (filtered by paidAt ?? createdAt)
    const periodOrders = paidOrders.filter((o) =>
      isInRange(o.paidAt ?? o.createdAt, range),
    );
    let grossKobo = 0;
    let serviceFeesKobo = 0;
    let deliveryFeesKobo = 0;
    let giverOrdersCount = 0;
    let giverRevenueKobo = 0;
    let selfBuyOrdersCount = 0;
    let selfBuyRevenueKobo = 0;
    const giverCounts = new Map<string, number>();

    for (const order of periodOrders) {
      grossKobo += order.totalKobo;
      serviceFeesKobo += order.serviceChargeKobo;
      deliveryFeesKobo += order.lineBreakdown.deliveryCostKobo;

      if (order.payerType === "owner") {
        selfBuyOrdersCount += 1;
        selfBuyRevenueKobo += order.totalKobo;
      } else {
        giverOrdersCount += 1;
        giverRevenueKobo += order.totalKobo;
        const giverEmail = order.giver?.email?.trim().toLowerCase();
        if (giverEmail) {
          giverCounts.set(giverEmail, (giverCounts.get(giverEmail) ?? 0) + 1);
        }
      }
    }

    let repeatGiversCount = 0;
    for (const count of giverCounts.values()) {
      if (count >= 2) repeatGiversCount += 1;
    }

    // Packages (period-filtered for pipeline & count; live for actionNeeded)
    const periodPackages = allPackages.filter((pkg) =>
      isInRange(packageActivityDate(pkg), range),
    );
    const pipeline = buildPipelineCounts(periodPackages);

    const unclaimedOpenPackagesCount = allPackages.filter(
      (pkg) => (pkg.fulfilmentStatus ?? "collecting") === "open",
    ).length;

    // Costs in period (vendor costs from payables + commissions on delivered packages)
    let vendorCostKobo = 0;
    for (const payable of allPayables) {
      if (isInRange(payable.createdAt, range)) {
        vendorCostKobo += payable.totalCostKobo;
      }
    }

    let commissionCostKobo = 0;
    for (const pkg of allPackages) {
      if (pkg.fulfilmentStatus === "delivered") {
        const refDate = pkg.deliveredAt ?? pkg.commissionEarnedAt ?? pkg.updatedAt;
        if (isInRange(refDate, range)) {
          commissionCostKobo += effectiveCommissionKobo(pkg);
        }
      }
    }

    const netMarginKobo = grossKobo - vendorCostKobo - commissionCostKobo;

    // Live liabilities (currently unpaid / due)
    let unpaidPayablesCount = 0;
    let unpaidPayablesKobo = 0;
    for (const payable of allPayables) {
      if (payable.status === "unpaid") {
        unpaidPayablesCount += 1;
        unpaidPayablesKobo += payable.totalCostKobo;
      }
    }

    let pendingRefundsCount = 0;
    let pendingRefundsKobo = 0;
    for (const refund of allRefunds) {
      if (refund.status === "due") {
        pendingRefundsCount += 1;
        pendingRefundsKobo += refund.amountKobo;
      }
    }

    // Supply
    const activeVendorsCount = allVendors.filter((v) => v.active).length;
    const openCitiesCount = allCities.filter((c) => c.isOpen).length;

    // Waitlist
    const periodWaitlist = allWaitlist.filter((w) =>
      isInRange(w.createdAt, range),
    );
    const waitlistByCity = new Map<string, { name: string; count: number }>();
    const waitlistSource =
      periodWaitlist.length > 0 ? periodWaitlist : allWaitlist;
    for (const entry of waitlistSource) {
      const key = entry.cityNormalized || entry.city.trim().toLowerCase();
      if (!key) continue;
      const existing = waitlistByCity.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        waitlistByCity.set(key, { name: entry.city, count: 1 });
      }
    }
    let topCity: { name: string; count: number } | null = null;
    for (const candidate of waitlistByCity.values()) {
      if (!topCity || candidate.count > topCity.count) {
        topCity = candidate;
      }
    }

    return {
      role: "root",
      range,
      users: {
        newInPeriod: newUsersInPeriod,
        totalAllTime: users.length,
        publishedListsInPeriod,
        publishedListsAllTime: publishedProfiles.length,
      },
      revenue: {
        grossKobo,
        paidOrdersCount: periodOrders.length,
        serviceFeesKobo,
        deliveryFeesKobo,
        vendorCostKobo,
        commissionCostKobo,
        netMarginKobo,
      },
      packages: {
        total: pipeline.total,
        open: pipeline.open,
        inProgress: pipeline.inProgress,
        delivered: pipeline.delivered,
        failed: pipeline.failed,
      },
      liabilities: {
        unpaidPayablesCount,
        unpaidPayablesKobo,
        pendingRefundsCount,
        pendingRefundsKobo,
      },
      supply: {
        activeVendorsCount,
        totalVendorsCount: allVendors.length,
        openCitiesCount,
        totalCitiesCount: allCities.length,
      },
      waitlist: {
        signupsInPeriod: periodWaitlist.length,
        totalAllTime: allWaitlist.length,
        topCity,
      },
      givers: {
        giverOrdersCount,
        giverRevenueKobo,
        selfBuyOrdersCount,
        selfBuyRevenueKobo,
        uniqueGiversCount: giverCounts.size,
        repeatGiversCount,
      },
      actionNeeded: {
        unclaimedOpenPackagesCount,
        unpaidPayablesCount,
        unpaidPayablesKobo,
        pendingRefundsCount,
        pendingRefundsKobo,
      },
      pipeline,
    };
  }

  // Location admin: strictly scoped to assignedCities/assignedZones and own claimed packages
  const emailLower = actor.email.trim().toLowerCase();
  const assignedCitySlugs = normalizeAssignedCitySlugs(actor.assignedCities);
  const assignedZones = normalizeAssignedZones(actor.assignedZones);

  const packageBranches: Filter<PackageDocument>[] = [
    { claimedByEmail: emailLower },
  ];
  if (assignedCitySlugs.length > 0) {
    const cityBranch: Filter<PackageDocument> = {
      citySlug: { $in: assignedCitySlugs },
    };
    if (assignedZones.length > 0) {
      cityBranch.zone = { $in: actor.assignedZones };
    }
    packageBranches.push(cityBranch);
  }

  const vendorFilter: Filter<VendorDocument> =
    assignedCitySlugs.length > 0
      ? { citySlug: { $in: assignedCitySlugs } }
      : { _id: { $exists: false } };

  const [scopedPackages, scopedVendors] = await Promise.all([
    store.listPackages({ $or: packageBranches }),
    store.listVendors(vendorFilter),
  ]);

  const periodPackages = scopedPackages.filter((pkg) =>
    isInRange(packageActivityDate(pkg), range),
  );
  const pipeline = buildPipelineCounts(periodPackages);

  let unclaimedOpenPackagesCount = 0;
  let myActiveClaimedCount = 0;
  let earnedKobo = 0;
  let pendingKobo = 0;
  let deliveredInPeriodCount = 0;
  let failedInPeriodCount = 0;

  for (const pkg of scopedPackages) {
    const status: FulfilmentStatus = pkg.fulfilmentStatus ?? "collecting";
    const isMine = (pkg.claimedByEmail ?? "").trim().toLowerCase() === emailLower;

    if (status === "open" && assignedCitySlugs.includes(pkg.citySlug)) {
      unclaimedOpenPackagesCount += 1;
    }

    if (isMine) {
      if (IN_PROGRESS_STATUSES.has(status)) {
        myActiveClaimedCount += 1;
        pendingKobo += effectiveCommissionKobo(pkg);
      } else if (status === "delivered") {
        const refDate = pkg.deliveredAt ?? pkg.commissionEarnedAt ?? pkg.updatedAt;
        if (isInRange(refDate, range)) {
          deliveredInPeriodCount += 1;
          earnedKobo += effectiveCommissionKobo(pkg);
        }
      } else if (status === "failed") {
        const refDate = pkg.failedAt ?? pkg.updatedAt;
        if (isInRange(refDate, range)) {
          failedInPeriodCount += 1;
        }
      }
    }
  }

  let activeInMyCitiesCount = 0;
  let pausedInMyCitiesCount = 0;
  const coveredProductIds = new Set<string>();
  for (const vendor of scopedVendors) {
    if (vendor.active) {
      activeInMyCitiesCount += 1;
      for (const productId of Object.keys(vendor.itemPricesKobo)) {
        coveredProductIds.add(productId);
      }
    } else {
      pausedInMyCitiesCount += 1;
    }
  }

  return {
    role: "location_admin",
    range,
    assignedCities: actor.assignedCities,
    packages: {
      total: pipeline.total,
      open: pipeline.open,
      inProgress: pipeline.inProgress,
      delivered: pipeline.delivered,
      failed: pipeline.failed,
    },
    commission: {
      earnedKobo,
      pendingKobo,
      deliveredCount: deliveredInPeriodCount,
      activeClaimedCount: myActiveClaimedCount,
    },
    fulfilledByMe: {
      deliveredInPeriodCount,
      activeClaimedCount: myActiveClaimedCount,
      failedInPeriodCount,
    },
    vendors: {
      activeInMyCitiesCount,
      pausedInMyCitiesCount,
      productsCoveredCount: coveredProductIds.size,
    },
    actionNeeded: {
      unclaimedOpenPackagesCount,
      myActiveClaimedCount,
    },
    pipeline,
  };
}
