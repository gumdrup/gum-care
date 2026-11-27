import { describe, expect, it } from "vitest";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import {
  buildAdminPackageQueueFilter,
  canActorAccessCity,
  canActorClaimPackage,
  canActorManageClaimedPackage,
  canActorSeePackage,
  canActorViewPackageAddress,
} from "./authz";

const rootActor: AuthenticatedActor = {
  userId: "root-1",
  email: "founder@gumdrup.com",
  name: "Founder",
  authProvider: "google",
  role: "root",
  assignedCities: [],
  assignedZones: [],
};

const multiCityAdmin: AuthenticatedActor = {
  userId: "admin-1",
  email: "chidi@gumdrup.com",
  name: "Chidi",
  authProvider: "google",
  role: "location_admin",
  assignedCities: ["Abuja", "Port Harcourt"],
  assignedZones: [],
};

const zoneScopedAdmin: AuthenticatedActor = {
  userId: "admin-2",
  email: "tolu@gumdrup.com",
  name: "Tolu",
  authProvider: "google",
  role: "location_admin",
  assignedCities: ["Lagos"],
  assignedZones: ["Lekki Phase 1"],
};

const regularUser: AuthenticatedActor = {
  userId: "user-1",
  email: "ada@example.com",
  name: "Ada",
  authProvider: "email-code",
  role: "user",
  assignedCities: [],
  assignedZones: [],
};

describe("Phase 4 fulfilment location authorisation", () => {
  it("allows multi-city admin to see and claim open packages in all assigned cities and nowhere else", () => {
    const abujaOpen = {
      fulfilmentStatus: "open" as const,
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse 2",
      claimedByEmail: null,
    };
    const phOpen = {
      fulfilmentStatus: "open" as const,
      city: "Port Harcourt",
      citySlug: "port-harcourt",
      zone: "GRA",
      claimedByEmail: null,
    };
    const lagosOpen = {
      fulfilmentStatus: "open" as const,
      city: "Lagos",
      citySlug: "lagos",
      zone: "Lekki Phase 1",
      claimedByEmail: null,
    };

    expect(canActorSeePackage(multiCityAdmin, abujaOpen)).toBe(true);
    expect(canActorSeePackage(multiCityAdmin, phOpen)).toBe(true);
    expect(canActorSeePackage(multiCityAdmin, lagosOpen)).toBe(false);

    expect(canActorClaimPackage(multiCityAdmin, abujaOpen)).toBe(true);
    expect(canActorClaimPackage(multiCityAdmin, phOpen)).toBe(true);
    expect(canActorClaimPackage(multiCityAdmin, lagosOpen)).toBe(false);

    expect(canActorAccessCity(multiCityAdmin, "port-harcourt")).toBe(true);
    expect(canActorAccessCity(multiCityAdmin, "lagos")).toBe(false);
  });

  it("enforces zone scoping when zones are assigned", () => {
    const lekkiPkg = {
      fulfilmentStatus: "open" as const,
      city: "Lagos",
      citySlug: "lagos",
      zone: "Lekki Phase 1",
      claimedByEmail: null,
    };
    const ikejaPkg = {
      fulfilmentStatus: "open" as const,
      city: "Lagos",
      citySlug: "lagos",
      zone: "Ikeja",
      claimedByEmail: null,
    };

    expect(canActorSeePackage(zoneScopedAdmin, lekkiPkg)).toBe(true);
    expect(canActorSeePackage(zoneScopedAdmin, ikejaPkg)).toBe(false);
    expect(canActorClaimPackage(zoneScopedAdmin, ikejaPkg)).toBe(false);
  });

  it("hides unclaimed packages immediately when a city is removed, while keeping already-claimed packages visible until Delivered", () => {
    const adminAfterCityRemoved: AuthenticatedActor = {
      ...multiCityAdmin,
      assignedCities: ["Abuja"], // Port Harcourt removed by root
    };

    const phUnclaimed = {
      fulfilmentStatus: "open" as const,
      city: "Port Harcourt",
      citySlug: "port-harcourt",
      zone: "GRA",
      claimedByEmail: null,
    };
    const phAlreadyClaimed = {
      fulfilmentStatus: "vendor_assigned" as const,
      city: "Port Harcourt",
      citySlug: "port-harcourt",
      zone: "GRA",
      claimedByEmail: "chidi@gumdrup.com",
    };

    expect(canActorSeePackage(adminAfterCityRemoved, phUnclaimed)).toBe(false);
    expect(canActorClaimPackage(adminAfterCityRemoved, phUnclaimed)).toBe(false);

    // Already-claimed package remains visible and manageable until Delivered.
    expect(canActorSeePackage(adminAfterCityRemoved, phAlreadyClaimed)).toBe(true);
    expect(canActorManageClaimedPackage(adminAfterCityRemoved, phAlreadyClaimed)).toBe(
      true,
    );
  });

  it("restricts delivery address visibility to after-claim and hides it again after Delivered", () => {
    const openPkg = {
      fulfilmentStatus: "open" as const,
      claimedByEmail: null,
    };
    const claimedBySelf = {
      fulfilmentStatus: "claimed" as const,
      claimedByEmail: "chidi@gumdrup.com",
    };
    const claimedByOther = {
      fulfilmentStatus: "claimed" as const,
      claimedByEmail: "tolu@gumdrup.com",
    };
    const deliveredPkg = {
      fulfilmentStatus: "delivered" as const,
      claimedByEmail: "chidi@gumdrup.com",
    };

    expect(canActorViewPackageAddress(multiCityAdmin, openPkg)).toBe(false);
    expect(canActorViewPackageAddress(multiCityAdmin, claimedBySelf)).toBe(true);
    expect(canActorViewPackageAddress(multiCityAdmin, claimedByOther)).toBe(false);
    expect(canActorViewPackageAddress(multiCityAdmin, deliveredPkg)).toBe(false);

    // Root retains visibility; regular users never have visibility.
    expect(canActorViewPackageAddress(rootActor, deliveredPkg)).toBe(true);
    expect(canActorViewPackageAddress(regularUser, claimedBySelf)).toBe(false);
  });

  it("builds server-side MongoDB filters that never expose out-of-scope packages", () => {
    const userFilter = buildAdminPackageQueueFilter(regularUser);
    expect(userFilter).toEqual({ _id: { $exists: false } });

    const adminFilter = buildAdminPackageQueueFilter(multiCityAdmin);
    expect(adminFilter.$or).toHaveLength(2);
    expect(JSON.stringify(adminFilter)).toContain("port-harcourt");
    expect(JSON.stringify(adminFilter)).toContain("abuja");
    expect(JSON.stringify(adminFilter)).not.toContain("lagos");
  });
});
