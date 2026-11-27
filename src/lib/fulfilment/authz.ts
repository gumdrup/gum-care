import type { Filter } from "mongodb";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import type {
  FulfilmentStatus,
  PackageDocument,
  VendorDocument,
} from "@/lib/db/collections";
import { slugifyCityName } from "@/lib/location/cities";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeZone(zone: string): string {
  return zone.trim().toLowerCase();
}

export function normalizeAssignedCitySlugs(cities: string[]): string[] {
  return Array.from(
    new Set(
      cities
        .map((c) => slugifyCityName(c))
        .filter((slug) => slug.length > 0),
    ),
  );
}

export function normalizeAssignedZones(zones: string[]): string[] {
  return Array.from(
    new Set(
      zones
        .map((z) => normalizeZone(z))
        .filter((z) => z.length > 0),
    ),
  );
}

export function canActorAccessCity(
  actor: Pick<AuthenticatedActor, "role" | "assignedCities">,
  citySlugOrName: string,
): boolean {
  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;
  const target = slugifyCityName(citySlugOrName);
  if (!target) return false;
  return normalizeAssignedCitySlugs(actor.assignedCities).includes(target);
}

export function matchesAssignedLocation(
  actor: Pick<AuthenticatedActor, "role" | "assignedCities" | "assignedZones">,
  target: { citySlug?: string; city?: string; zone?: string },
): boolean {
  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;

  const assignedSlugs = normalizeAssignedCitySlugs(actor.assignedCities);
  if (assignedSlugs.length === 0) return false;

  const targetSlug = target.citySlug
    ? slugifyCityName(target.citySlug)
    : target.city
      ? slugifyCityName(target.city)
      : "";
  if (!targetSlug || !assignedSlugs.includes(targetSlug)) {
    return false;
  }

  const assignedZones = normalizeAssignedZones(actor.assignedZones);
  if (assignedZones.length > 0) {
    const targetZone = target.zone ? normalizeZone(target.zone) : "";
    if (!targetZone || !assignedZones.includes(targetZone)) {
      return false;
    }
  }

  return true;
}

const IN_PROGRESS_CLAIMED_STATUSES: FulfilmentStatus[] = [
  "claimed",
  "vendor_assigned",
  "vendor_paid",
  "packed",
  "out_for_delivery",
  "failed",
];

/**
 * Builds the MongoDB filter for packages an admin is allowed to see in the queue.
 * - Root sees all non-collecting packages.
 * - Location admin sees:
 *   1. Open packages in their currently assigned cities (and zones, if scoped).
 *   2. Packages they have already claimed (until Delivered), even if that city was later removed.
 * - Regular users get an unsatisfiable filter.
 */
export function buildAdminPackageQueueFilter(
  actor: Pick<AuthenticatedActor, "role" | "email" | "assignedCities" | "assignedZones">,
  options: { includeDeliveredClaimed?: boolean } = {},
): Filter<PackageDocument> {
  if (actor.role === "root") {
    return {
      fulfilmentStatus: {
        $in: options.includeDeliveredClaimed
          ? ["open", ...IN_PROGRESS_CLAIMED_STATUSES, "delivered"]
          : ["open", ...IN_PROGRESS_CLAIMED_STATUSES],
      },
    };
  }

  if (actor.role !== "location_admin") {
    return { _id: { $exists: false } };
  }

  const email = normalizeEmail(actor.email);
  const claimedStatuses: FulfilmentStatus[] = options.includeDeliveredClaimed
    ? [...IN_PROGRESS_CLAIMED_STATUSES, "delivered"]
    : IN_PROGRESS_CLAIMED_STATUSES;

  const branches: Filter<PackageDocument>[] = [
    {
      claimedByEmail: email,
      fulfilmentStatus: { $in: claimedStatuses },
    },
  ];

  const assignedSlugs = normalizeAssignedCitySlugs(actor.assignedCities);
  if (assignedSlugs.length > 0) {
    const openBranch: Filter<PackageDocument> = {
      fulfilmentStatus: "open",
      citySlug: { $in: assignedSlugs },
    };
    const assignedZones = normalizeAssignedZones(actor.assignedZones);
    if (assignedZones.length > 0) {
      openBranch.zone = {
        $in: actor.assignedZones.map(
          (z) => new RegExp(`^${escapeRegExp(z.trim())}$`, "i"),
        ),
      };
    }
    branches.push(openBranch);
  }

  return { $or: branches };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function canActorSeePackage(
  actor: Pick<AuthenticatedActor, "role" | "email" | "assignedCities" | "assignedZones">,
  pkg: Pick<PackageDocument, "fulfilmentStatus" | "citySlug" | "city" | "zone" | "claimedByEmail">,
): boolean {
  const status = pkg.fulfilmentStatus ?? "collecting";
  if (status === "collecting") {
    return actor.role === "root";
  }

  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;

  const email = normalizeEmail(actor.email);
  if (pkg.claimedByEmail && normalizeEmail(pkg.claimedByEmail) === email) {
    // Already-claimed packages remain visible to the claiming admin even if the city was removed.
    return true;
  }

  if (status === "open") {
    return matchesAssignedLocation(actor, pkg);
  }

  return false;
}

export function canActorClaimPackage(
  actor: Pick<AuthenticatedActor, "role" | "assignedCities" | "assignedZones">,
  pkg: Pick<PackageDocument, "fulfilmentStatus" | "citySlug" | "city" | "zone">,
): boolean {
  if (pkg.fulfilmentStatus !== "open") return false;
  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;
  return matchesAssignedLocation(actor, pkg);
}

export function canActorManageClaimedPackage(
  actor: Pick<AuthenticatedActor, "role" | "email">,
  pkg: Pick<PackageDocument, "fulfilmentStatus" | "claimedByEmail">,
): boolean {
  const status = pkg.fulfilmentStatus ?? "collecting";
  if (status === "collecting" || status === "open") return false;
  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;
  if (status === "delivered") return false;
  return Boolean(
    pkg.claimedByEmail &&
      normalizeEmail(pkg.claimedByEmail) === normalizeEmail(actor.email),
  );
}

/**
 * PRD address safeguard:
 * - Location admins see delivery address & phone ONLY after claiming the package,
 *   and lose access once it reaches Delivered.
 * - Root can see everything.
 */
export function canActorViewPackageAddress(
  actor: Pick<AuthenticatedActor, "role" | "email">,
  pkg: Pick<PackageDocument, "fulfilmentStatus" | "claimedByEmail">,
): boolean {
  if (actor.role === "root") return true;
  if (actor.role !== "location_admin") return false;

  const status = pkg.fulfilmentStatus ?? "collecting";
  if (status === "collecting" || status === "open" || status === "delivered") {
    return false;
  }

  return Boolean(
    pkg.claimedByEmail &&
      normalizeEmail(pkg.claimedByEmail) === normalizeEmail(actor.email),
  );
}

export function buildAdminVendorFilter(
  actor: Pick<AuthenticatedActor, "role" | "email">,
): Filter<VendorDocument> {
  if (actor.role === "root") return {};
  if (actor.role === "location_admin") {
    return { ownerAdminEmail: normalizeEmail(actor.email) };
  }
  return { _id: { $exists: false } };
}
