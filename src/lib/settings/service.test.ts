import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type SettingKey } from "./schema";
import {
  SETTINGS_CACHE_TTL_MS,
  getRecentSettingsAuditLogs,
  getSettings,
  invalidateSettingsCache,
  updateSettings,
  type SettingsAuditEntry,
  type SettingsStore,
} from "./service";

function createInMemorySettingsStore() {
  const data = new Map<string, unknown>();
  const auditLogs: SettingsAuditEntry[] = [];
  let readCount = 0;

  const store: SettingsStore = {
    async readAll() {
      readCount += 1;
      return Array.from(data.entries()).map(([key, value]) => ({ key, value }));
    },
    async upsertMany(entries) {
      for (const entry of entries) {
        data.set(entry.key, structuredClone(entry.value));
      }
    },
    async insertAuditLogs(entries) {
      for (const entry of entries) {
        auditLogs.unshift({
          id: `audit-${auditLogs.length + 1}`,
          ...structuredClone(entry),
        });
      }
    },
    async listAuditLogs(limit) {
      return auditLogs.slice(0, limit);
    },
  };

  return {
    store,
    data,
    auditLogs,
    getReadCount: () => readCount,
  };
}

describe("settings service, 60s cache, and audit log", () => {
  beforeEach(() => {
    invalidateSettingsCache();
  });

  it("seeds defaults on first read and caches for ~60 seconds", async () => {
    const { store, getReadCount } = createInMemorySettingsStore();
    let currentTime = new Date("2026-11-26T10:00:00Z").getTime();
    const now = () => new Date(currentTime);

    const first = await getSettings({ store, now, useCache: true });
    expect(first).toEqual(DEFAULT_SETTINGS);
    expect(getReadCount()).toBe(1);

    // Within 60 seconds -> served from cache without another DB read
    currentTime += 30_000;
    const cached = await getSettings({ store, now, useCache: true });
    expect(cached).toEqual(DEFAULT_SETTINGS);
    expect(getReadCount()).toBe(1);

    // After 60 seconds -> refreshes from DB without redeploy
    currentTime += SETTINGS_CACHE_TTL_MS;
    await getSettings({ store, now, useCache: true });
    expect(getReadCount()).toBe(2);
  });

  it("saves valid changes, writes audit log entries, and refreshes cache immediately", async () => {
    const { store } = createInMemorySettingsStore();
    const t0 = new Date("2026-11-26T10:00:00Z");
    const t1 = new Date("2026-11-26T10:00:10Z");

    await getSettings({ store, now: () => t0, useCache: true });

    const result = await updateSettings(
      {
        itemsPerBasket: 8,
        deliveryFeePerZoneKobo: 300_000,
      },
      { userId: "root-1", email: "founder@gumdrup.com" },
      { store, now: () => t1, useCache: true },
    );

    expect(result.changedKeys).toEqual(["itemsPerBasket", "deliveryFeePerZoneKobo"]);
    expect(result.settings.itemsPerBasket).toBe(8);
    expect(result.settings.deliveryFeePerZoneKobo).toBe(300_000);

    // Immediate cached read reflects the updated setting
    const nextRead = await getSettings({ store, now: () => t1, useCache: true });
    expect(nextRead.itemsPerBasket).toBe(8);
    expect(nextRead.deliveryFeePerZoneKobo).toBe(300_000);

    const logs = await getRecentSettingsAuditLogs(10, { store });
    expect(logs).toHaveLength(2);
    const byKey = new Map<SettingKey, SettingsAuditEntry>(
      logs.map((entry) => [entry.settingKey, entry]),
    );
    expect(byKey.get("itemsPerBasket")).toMatchObject({
      actorUserId: "root-1",
      actorEmail: "founder@gumdrup.com",
      changedAt: t1,
      oldValue: 6,
      newValue: 8,
    });
    expect(byKey.get("deliveryFeePerZoneKobo")).toMatchObject({
      oldValue: 250_000,
      newValue: 300_000,
    });
  });

  it("rejects invalid updates without mutating settings or writing audit logs", async () => {
    const { store, auditLogs } = createInMemorySettingsStore();

    await expect(
      updateSettings(
        { itemsPerBasket: 0 },
        { userId: "root-1", email: "founder@gumdrup.com" },
        { store },
      ),
    ).rejects.toThrow();

    expect(auditLogs).toHaveLength(0);
    const current = await getSettings({ store });
    expect(current.itemsPerBasket).toBe(6);
  });
});
