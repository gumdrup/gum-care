import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getRootAdminEmails } from "@/lib/env";
import { normalizeEmail } from "./email-code";

export const ONBOARDING_COOKIE_NAME = "gumdrup_onboarding_ready";
export const ONBOARDING_COOKIE_MAX_AGE_SECONDS = 15 * 60; // 15 minutes

/**
 * Returns true if the email already belongs to a registered user,
 * a configured root admin, or an active invited location admin.
 * Brand-new users must complete list onboarding before signing up.
 */
export async function isExistingAccountOrAdmin(rawEmail: string): Promise<boolean> {
  const emailNormalized = normalizeEmail(rawEmail);
  if (!emailNormalized) return false;

  if (getRootAdminEmails().has(emailNormalized)) {
    return true;
  }

  const db = await getDb();
  const { users, adminAssignments } = getCollections(db);

  const [existingUser, existingAdmin] = await Promise.all([
    users.findOne({ emailNormalized }, { projection: { _id: 1 } }),
    adminAssignments.findOne(
      { emailNormalized, active: true },
      { projection: { _id: 1 } },
    ),
  ]);

  return Boolean(existingUser || existingAdmin);
}
