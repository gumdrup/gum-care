import { ZodError } from "zod";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import {
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  isSettingKey,
  validateSettingValue,
  type AppSettings,
  type OpenCitySetting,
  type SettingKey,
} from "./schema";

export const SETTINGS_CACHE_TTL_MS = 30_000; // ~60 seconds

export interface SettingsAuditEntry {
  id: string;
  settingKey: SettingKey;
  actorUserId: string;
  actorEmail: string;
  changedAt: Date;
  oldValue: unknown;
  newValue: unknown;
}

export interface SettingsStore {
  readAll(): Promise<
    Array<{ key: string; value: unknown; updatedByEmail?: string | null }>
  >;
  upsertMany(
    entries: Array<{
      key: SettingKey;
      value: unknown;
      updatedAt: Date;
      updatedByEmail: string | null;
    }>,
  ): Promise<void>;
  insertAuditLogs(
    entries: Array<{
      settingKey: SettingKey;
      actorUserId: string;
      actorEmail: string;
      changedAt: Date;
      oldValue: unknown;
      newValue: unknown;
    }>,
  ): Promise<void>;
  listAuditLogs(limit: number): Promise<SettingsAuditEntry[]>;
  syncOpenCities?(cities: OpenCitySetting[], now: Date): Promise<void>;
}

function slugifyCity(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function createMongoSettingsStore(): SettingsStore {
  return {
    async readAll() {
      const db = await getDb();
      const { settings } = getCollections(db);
      const docs = await settings.find({}).toArray();
      return docs.map((doc) => ({
        key: doc.key,
        value: doc.value,
        updatedByEmail: doc.updatedByEmail ?? null,
      }));
    },

    async upsertMany(entries) {
      if (entries.length === 0) return;
      const db = await getDb();
      const { settings } = getCollections(db);

      await settings.bulkWrite(
        entries.map((entry) => ({
          updateOne: {
            filter: { key: entry.key },
            update: {
              $set: {
                value: entry.value,
                updatedAt: entry.updatedAt,
                updatedByEmail: entry.updatedByEmail,
              },
            },
            upsert: true,
          },
        })),
      );
    },

    async insertAuditLogs(entries) {
      if (entries.length === 0) return;
      const db = await getDb();
      const { settingsAuditLogs } = getCollections(db);
      await settingsAuditLogs.insertMany(entries);
    },

    async listAuditLogs(limit) {
      const db = await getDb();
      const { settingsAuditLogs } = getCollections(db);
      const docs = await settingsAuditLogs
        .find({})
        .sort({ changedAt: -1 })
        .limit(limit)
        .toArray();

      return docs
        .filter((doc): doc is typeof doc & { settingKey: SettingKey } =>
          isSettingKey(doc.settingKey),
        )
        .map((doc) => ({
          id: doc._id
            ? doc._id.toHexString()
            : `${doc.settingKey}-${doc.changedAt.getTime()}`,
          settingKey: doc.settingKey,
          actorUserId: doc.actorUserId,
          actorEmail: doc.actorEmail,
          changedAt: doc.changedAt,
          oldValue: doc.oldValue,
          newValue: doc.newValue,
        }));
    },

    async syncOpenCities(cities, now) {
      const db = await getDb();
      const { cities: citiesCollection } = getCollections(db);
      const openSlugs = new Set<string>();

      for (const entry of cities) {
        const slug = slugifyCity(entry.name);
        if (!slug) continue;
        openSlugs.add(slug);
        await citiesCollection.updateOne(
          { slug },
          {
            $set: {
              name: entry.name.trim(),
              countryCode: entry.countryCode.trim().toUpperCase(),
              countryName: entry.countryName.trim(),
              isOpen: true,
              updatedAt: now,
            },
            $setOnInsert: { slug, createdAt: now },
          },
          { upsert: true },
        );
      }

      await citiesCollection.updateMany(
        { slug: { $nin: Array.from(openSlugs) }, isOpen: true },
        { $set: { isOpen: false, updatedAt: now } },
      );
    },
  };
}

interface CacheState {
  value: AppSettings;
  expiresAtMs: number;
}

let settingsCache: CacheState | null = null;

export function invalidateSettingsCache(): void {
  settingsCache = null;
}

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface SettingsServiceDeps {
  store?: SettingsStore;
  now?: () => Date;
  cacheTtlMs?: number;
  useCache?: boolean;
}

/**
 * Loads all configurable settings through an in-memory cache (~60s TTL).
 * Missing keys are seeded with PRD defaults so every tunable value lives in MongoDB.
 */
export async function getSettings(
  deps: SettingsServiceDeps = {},
): Promise<AppSettings> {
  const nowFn = deps.now ?? (() => new Date());
  const nowMs = nowFn().getTime();
  const useCache = deps.useCache ?? !deps.store;

  if (useCache && settingsCache && settingsCache.expiresAtMs > nowMs) {
    return deepClone(settingsCache.value);
  }

  const store = deps.store ?? createMongoSettingsStore();
  const storedRows = await store.readAll();
  const storedMap = new Map<
    string,
    { value: unknown; updatedByEmail?: string | null }
  >(
    storedRows.map((row) => [
      row.key,
      { value: row.value, updatedByEmail: row.updatedByEmail },
    ]),
  );

  const resolved: Record<string, unknown> = {};
  const missingToSeed: Array<{
    key: SettingKey;
    value: unknown;
    updatedAt: Date;
    updatedByEmail: string | null;
  }> = [];
  const nowDate = nowFn();

  for (const key of SETTING_KEYS) {
    const existing = storedMap.get(key);
    if (existing) {
      try {
        const validated = validateSettingValue(key, existing.value);
        // If this row was only auto-seeded (never manually customized by an admin),
        // keep it in sync with code DEFAULT_SETTINGS updates.
        const isAutoSeededDefault = existing.updatedByEmail === null;
        const codeDefault =
          key === "deliveryOnlyDiscoveryRadiusKm" && typeof resolved.storeDiscoveryRadiusKm === "number"
            ? resolved.storeDiscoveryRadiusKm
            : DEFAULT_SETTINGS[key];
        if (!isAutoSeededDefault || areValuesEqual(validated, codeDefault)) {
          resolved[key] = validated;
          continue;
        }
      } catch {
        // Fall back to default if a legacy/corrupt record fails validation.
      }
    }

    // The delivery-only radius starts equal to the discovery radius in use, even a customised one.
    const defaultVal =
      key === "deliveryOnlyDiscoveryRadiusKm" && typeof resolved.storeDiscoveryRadiusKm === "number"
        ? resolved.storeDiscoveryRadiusKm
        : deepClone(DEFAULT_SETTINGS[key]);
    resolved[key] = defaultVal;
    missingToSeed.push({
      key,
      value: defaultVal,
      updatedAt: nowDate,
      updatedByEmail: null,
    });
  }

  if (missingToSeed.length > 0) {
    await store.upsertMany(missingToSeed);
    if (
      missingToSeed.some((entry) => entry.key === "openCities") &&
      store.syncOpenCities
    ) {
      await store.syncOpenCities(
        resolved.openCities as OpenCitySetting[],
        nowDate,
      );
    }
  }

  const finalSettings = resolved as AppSettings;

  if (useCache) {
    const ttl = deps.cacheTtlMs ?? SETTINGS_CACHE_TTL_MS;
    settingsCache = {
      value: deepClone(finalSettings),
      expiresAtMs: nowMs + ttl,
    };
  }

  return deepClone(finalSettings);
}

export async function getSetting<K extends SettingKey>(
  key: K,
  deps: SettingsServiceDeps = {},
): Promise<AppSettings[K]> {
  const all = await getSettings(deps);
  return all[key];
}

export interface UpdateSettingsResult {
  settings: AppSettings;
  changedKeys: SettingKey[];
}

/**
 * Validates and persists partial updates to settings, writes an audit log entry
 * per changed key (who, when, old value, new value), and refreshes the cache.
 */
export async function updateSettings(
  patch: Partial<Record<SettingKey, unknown>>,
  actor: { userId: string; email: string },
  deps: SettingsServiceDeps = {},
): Promise<UpdateSettingsResult> {
  const store = deps.store ?? createMongoSettingsStore();
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();

  const keys = Object.keys(patch);
  if (keys.length === 0) {
    const current = await getSettings(deps);
    return { settings: current, changedKeys: [] };
  }

  // Validate every key and value BEFORE writing anything.
  const validatedEntries: Array<{ key: SettingKey; value: unknown }> = [];
  for (const rawKey of keys) {
    if (!isSettingKey(rawKey)) {
      throw new Error(`Unknown setting key: ${rawKey}`);
    }
    const validatedValue = validateSettingValue(rawKey, patch[rawKey]);
    validatedEntries.push({ key: rawKey, value: validatedValue });
  }

  // Always read fresh state directly from store (bypassing stale cache) for accurate audit diffs.
  const current = await getSettings({ ...deps, store, useCache: false });

  // Cross-setting rule: the store's concierge cut is points of the basket total and must
  // fit inside the concierge rate, or the store would be owed more than the whole fee.
  const merged = { ...current, ...Object.fromEntries(validatedEntries.map((e) => [e.key, e.value])) } as AppSettings;
  if (merged.personalShopperStoreSharePercent > merged.personalShopperConciergePercent) {
    throw new ZodError([
      {
        code: "custom",
        path: ["personalShopperStoreSharePercent"],
        message: `Store share (${merged.personalShopperStoreSharePercent}) cannot be more than the concierge rate (${merged.personalShopperConciergePercent}). For 75% to the store, use ${
          Math.round(merged.personalShopperConciergePercent * 0.75 * 100) / 100
        }.`,
      },
    ]);
  }

  const toPersist: Array<{
    key: SettingKey;
    value: unknown;
    updatedAt: Date;
    updatedByEmail: string | null;
  }> = [];
  const auditEntries: Array<{
    settingKey: SettingKey;
    actorUserId: string;
    actorEmail: string;
    changedAt: Date;
    oldValue: unknown;
    newValue: unknown;
  }> = [];
  const nextSettings: Record<string, unknown> = deepClone(current);
  const changedKeys: SettingKey[] = [];

  for (const { key, value } of validatedEntries) {
    const oldValue = current[key];
    if (areValuesEqual(oldValue, value)) {
      continue;
    }

    changedKeys.push(key);
    nextSettings[key] = deepClone(value);
    toPersist.push({
      key,
      value,
      updatedAt: nowDate,
      updatedByEmail: actor.email,
    });
    auditEntries.push({
      settingKey: key,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      changedAt: nowDate,
      oldValue: deepClone(oldValue),
      newValue: deepClone(value),
    });
  }

  if (toPersist.length > 0) {
    await store.upsertMany(toPersist);
    await store.insertAuditLogs(auditEntries);

    if (changedKeys.includes("openCities") && store.syncOpenCities) {
      await store.syncOpenCities(
        nextSettings.openCities as OpenCitySetting[],
        nowDate,
      );
    }
  }

  const finalSettings = nextSettings as AppSettings;

  if (deps.useCache ?? !deps.store) {
    const ttl = deps.cacheTtlMs ?? SETTINGS_CACHE_TTL_MS;
    settingsCache = {
      value: deepClone(finalSettings),
      expiresAtMs: nowDate.getTime() + ttl,
    };
  }

  return {
    settings: deepClone(finalSettings),
    changedKeys,
  };
}

export async function getRecentSettingsAuditLogs(
  limit = 25,
  deps: Pick<SettingsServiceDeps, "store"> = {},
): Promise<SettingsAuditEntry[]> {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
  const store = deps.store ?? createMongoSettingsStore();
  return store.listAuditLogs(safeLimit);
}
