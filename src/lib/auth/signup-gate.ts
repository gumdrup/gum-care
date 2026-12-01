import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getRootAdminEmails } from "@/lib/env";
import { normalizeEmail } from "./email-code";

export const ONBOARDING_COOKIE_NAME = "gumdrup_onboarding_ready";
export const ONBOARDING_COOKIE_MAX_AGE_SECONDS = 15 * 60; // 15 minutes

export interface SignupGateLookup {
  hasUser(emailNormalized: string): Promise<boolean>;
  hasActiveAdmin(emailNormalized: string): Promise<boolean>;
  hasActivePartnerStoreAccess(emailNormalized: string): Promise<boolean>;
}

function createMongoSignupGateLookup(): SignupGateLookup {
  return {
    async hasUser(emailNormalized) {
      const db = await getDb();
      const { users } = getCollections(db);
      return Boolean(
        await users.findOne({ emailNormalized }, { projection: { _id: 1 } }),
      );
    },
    async hasActiveAdmin(emailNormalized) {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      return Boolean(
        await adminAssignments.findOne(
          { emailNormalized, active: true },
          { projection: { _id: 1 } },
        ),
      );
    },
    async hasActivePartnerStoreAccess(emailNormalized) {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return Boolean(
        await partnerStores.findOne(
          {
            $or: [
              // Staff of a live store.
              { active: true, staffEmails: emailNormalized },
              { active: true, managerEmail: emailNormalized },
              // The manager of an invited / not-yet-active store must sign in to finish setup
              // (same rule as the store app's setup access: any status except disabled).
              { managerEmail: emailNormalized, status: { $ne: "disabled" } },
            ],
          },
          { projection: { _id: 1 } },
        ),
      );
    },
  };
}

/**
 * Returns true if the email already belongs to a registered user,
 * a configured root admin, an active invited location admin, or an active
 * partner store manager/staff member.
 * Brand-new consumer users must complete list onboarding before signing up.
 */
export async function isExistingAccountOrAdmin(
  rawEmail: string,
  deps: {
    rootAdminEmails?: Set<string>;
    lookup?: SignupGateLookup;
  } = {},
): Promise<boolean> {
  const emailNormalized = normalizeEmail(rawEmail);
  if (!emailNormalized) return false;

  const rootEmails = deps.rootAdminEmails ?? getRootAdminEmails();
  if (rootEmails.has(emailNormalized)) {
    return true;
  }

  const lookup = deps.lookup ?? createMongoSignupGateLookup();

  const [existingUser, existingAdmin, existingPartner] = await Promise.all([
    lookup.hasUser(emailNormalized),
    lookup.hasActiveAdmin(emailNormalized),
    lookup.hasActivePartnerStoreAccess(emailNormalized),
  ]);

  return Boolean(existingUser || existingAdmin || existingPartner);
}
