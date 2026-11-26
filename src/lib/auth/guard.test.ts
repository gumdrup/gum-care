import { describe, expect, it } from "vitest";
import {
  AuthorizationError,
  buildLocationFilter,
  requireActor,
  type AuthGuardDeps,
} from "./guard";

const noAssignments = {
  async findActiveAssignmentByEmail() {
    return null;
  },
};

describe("shared server auth & location guard", () => {
  it("throws 401 when unauthenticated", async () => {
    const deps: AuthGuardDeps = {
      getSession: async () => null,
      rootAdminEmails: new Set(["root@gumdrup.com"]),
      assignmentLookup: noAssignments,
    };

    await expect(
      requireActor({ allowedRoles: ["root"] }, deps),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
  });

  it("grants root access when ROOT_ADMIN_EMAILS account signs in with Google", async () => {
    const deps: AuthGuardDeps = {
      getSession: async () => ({
        user: {
          id: "u1",
          email: "ROOT@gumdrup.com",
          name: "Founder",
          authProvider: "google",
        },
      }),
      rootAdminEmails: new Set(["root@gumdrup.com"]),
      assignmentLookup: noAssignments,
    };

    const actor = await requireActor(
      { allowedRoles: ["root"], city: "Abuja" },
      deps,
    );
    expect(actor.role).toBe("root");
    expect(buildLocationFilter(actor)).toEqual({});
  });

  it("rejects root email with 403 if signed in via email-code instead of Google", async () => {
    const deps: AuthGuardDeps = {
      getSession: async () => ({
        user: {
          id: "u1",
          email: "root@gumdrup.com",
          name: "Founder",
          authProvider: "email-code",
        },
      }),
      rootAdminEmails: new Set(["root@gumdrup.com"]),
      assignmentLookup: noAssignments,
    };

    await expect(
      requireActor({ allowedRoles: ["root"] }, deps),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
  });

  it("rejects non-admin user with 403", async () => {
    const deps: AuthGuardDeps = {
      getSession: async () => ({
        user: {
          id: "u2",
          email: "someone@example.com",
          name: "Ada",
          authProvider: "google",
        },
      }),
      rootAdminEmails: new Set(["root@gumdrup.com"]),
      assignmentLookup: noAssignments,
    };

    await expect(
      requireActor({ allowedRoles: ["root", "location_admin"] }, deps),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
  });

  it("enforces location admin city/zone scope and rejects root-only routes with 403", async () => {
    const deps: AuthGuardDeps = {
      getSession: async () => ({
        user: {
          id: "u3",
          email: "abuja-ops@gumdrup.com",
          name: "Chidi",
          authProvider: "google",
        },
      }),
      rootAdminEmails: new Set(["root@gumdrup.com"]),
      assignmentLookup: {
        async findActiveAssignmentByEmail(email) {
          if (email === "abuja-ops@gumdrup.com") {
            return { cities: ["Abuja"], zones: ["Wuse", "Maitama"] };
          }
          return null;
        },
      },
    };

    // Allowed in assigned city and zone
    const actor = await requireActor(
      { allowedRoles: ["root", "location_admin"], city: "Abuja", zone: "Wuse" },
      deps,
    );
    expect(actor.role).toBe("location_admin");
    expect(buildLocationFilter(actor)).toEqual({
      city: { $in: ["Abuja"] },
      zone: { $in: ["Wuse", "Maitama"] },
    });

    // Forbidden outside assigned city
    await expect(
      requireActor(
        { allowedRoles: ["root", "location_admin"], city: "Lagos" },
        deps,
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: "LOCATION_FORBIDDEN",
    });

    // Forbidden on root-only actions
    await expect(
      requireActor({ allowedRoles: ["root"] }, deps),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("returns an impossible Mongo filter when a location admin has no assigned cities", () => {
    const filter = buildLocationFilter({
      role: "location_admin",
      assignedCities: [],
      assignedZones: [],
    });
    expect(filter).toEqual({ _id: { $exists: false } });
  });
});
