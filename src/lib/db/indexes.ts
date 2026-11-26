import type { Db } from "mongodb";
import { getCollections } from "./collections";

let indexesPromise: Promise<void> | null = null;

/**
 * Ensures all MongoDB indexes required by the application exist.
 * Idempotent and memoized per process so it runs once on startup.
 */
export function ensureIndexes(db: Db): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = createAllIndexes(db).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  return indexesPromise;
}

export function resetIndexCacheForTests(): void {
  indexesPromise = null;
}

async function createAllIndexes(db: Db): Promise<void> {
  const {
    users,
    adminAssignments,
    emailLoginCodes,
    settings,
    settingsAuditLogs,
    cities,
    recipientProfiles,
    usernameRedirects,
    cityWaitlist,
    catalogueProducts,
    wishlists,
    packages,
  } = getCollections(db);

  await Promise.all([
    users.createIndex(
      { emailNormalized: 1 },
      { unique: true, name: "users_email_normalized_unique" },
    ),
    adminAssignments.createIndex(
      { emailNormalized: 1 },
      { unique: true, name: "admin_assignments_email_unique" },
    ),
    adminAssignments.createIndex(
      { active: 1, cities: 1 },
      { name: "admin_assignments_active_cities" },
    ),
    emailLoginCodes.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "email_login_codes_ttl" },
    ),
    emailLoginCodes.createIndex(
      { emailNormalized: 1, consumedAt: 1, createdAt: -1 },
      { name: "email_login_codes_lookup" },
    ),
    settings.createIndex(
      { key: 1 },
      { unique: true, name: "settings_key_unique" },
    ),
    settingsAuditLogs.createIndex(
      { changedAt: -1 },
      { name: "settings_audit_logs_changed_at_desc" },
    ),
    settingsAuditLogs.createIndex(
      { settingKey: 1, changedAt: -1 },
      { name: "settings_audit_logs_key_changed_at" },
    ),
    cities.createIndex(
      { slug: 1 },
      { unique: true, name: "cities_slug_unique" },
    ),
    cities.createIndex(
      { isOpen: 1 },
      { name: "cities_is_open" },
    ),
    recipientProfiles.createIndex(
      { userId: 1 },
      { unique: true, name: "recipient_profiles_user_id_unique" },
    ),
    recipientProfiles.createIndex(
      { usernameNormalized: 1 },
      {
        unique: true,
        partialFilterExpression: { usernameNormalized: { $type: "string" } },
        name: "recipient_profiles_username_unique",
      },
    ),
    usernameRedirects.createIndex(
      { oldUsernameNormalized: 1 },
      { unique: true, name: "username_redirects_old_unique" },
    ),
    usernameRedirects.createIndex(
      { userId: 1 },
      { name: "username_redirects_user_id" },
    ),
    cityWaitlist.createIndex(
      { emailNormalized: 1, cityNormalized: 1 },
      { unique: true, name: "city_waitlist_email_city_unique" },
    ),
    cityWaitlist.createIndex(
      { cityNormalized: 1 },
      { name: "city_waitlist_city" },
    ),
    catalogueProducts.createIndex(
      { slug: 1 },
      { unique: true, name: "catalogue_products_slug_unique" },
    ),
    catalogueProducts.createIndex(
      { active: 1 },
      { name: "catalogue_products_active" },
    ),
    wishlists.createIndex(
      { userId: 1 },
      { unique: true, name: "wishlists_user_id_unique" },
    ),
    packages.createIndex(
      { userId: 1, cycleStartDate: 1 },
      { unique: true, name: "packages_user_cycle_unique" },
    ),
    packages.createIndex(
      { citySlug: 1, status: 1 },
      { name: "packages_city_status" },
    ),
  ]);
}
