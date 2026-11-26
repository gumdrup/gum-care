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
  ]);
}
