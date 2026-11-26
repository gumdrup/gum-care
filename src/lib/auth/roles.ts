import { getRootAdminEmails } from "@/lib/env";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import type { AppAuthProvider } from "@/types/next-auth";

export type UserRole = "root" | "location_admin" | "user";

export interface ResolvedAccess {
  role: UserRole;
  assignedCities: string[];
  assignedZones: string[];
}

export interface AdminAssignmentLookup {
  findActiveAssignmentByEmail(emailNormalized: string): Promise<{
    cities: string[];
    zones: string[];
  } | null>;
}

export const defaultAdminAssignmentLookup: AdminAssignmentLookup = {
  async findActiveAssignmentByEmail(emailNormalized) {
    const db = await getDb();
    const { adminAssignments } = getCollections(db);
    const doc = await adminAssignments.findOne({
      emailNormalized,
      active: true,
    });
    if (!doc) {
      return null;
    }
    return {
      cities: doc.cities,
      zones: doc.zones,
    };
  },
};

export interface ResolveAccessDeps {
  rootAdminEmails?: Set<string>;
  assignmentLookup?: AdminAssignmentLookup;
}

/**
 * Resolves a signed-in account's role and assigned locations on the server.
 *
 * PRD rules:
 * - Root admin: email listed in ROOT_ADMIN_EMAILS, Google sign-in only.
 * - Location admin: invited by root in admin_assignments, Google sign-in only.
 * - User: any other signed-in account (including any email-code session).
 */
export async function resolveAccessForAccount(
  account: { email: string; authProvider: AppAuthProvider },
  deps: ResolveAccessDeps = {},
): Promise<ResolvedAccess> {
  const emailNormalized = account.email.trim().toLowerCase();

  if (account.authProvider !== "google") {
    return {
      role: "user",
      assignedCities: [],
      assignedZones: [],
    };
  }

  const rootEmails = deps.rootAdminEmails ?? getRootAdminEmails();
  if (rootEmails.has(emailNormalized)) {
    return {
      role: "root",
      assignedCities: [],
      assignedZones: [],
    };
  }

  const lookup = deps.assignmentLookup ?? defaultAdminAssignmentLookup;
  const assignment = await lookup.findActiveAssignmentByEmail(emailNormalized);

  if (assignment) {
    return {
      role: "location_admin",
      assignedCities: assignment.cities.map((c) => c.trim()).filter(Boolean),
      assignedZones: assignment.zones.map((z) => z.trim()).filter(Boolean),
    };
  }

  return {
    role: "user",
    assignedCities: [],
    assignedZones: [],
  };
}
