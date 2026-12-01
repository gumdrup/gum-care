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
  const data = new Map<
    string,
    { value: unknown; updatedByEmail: string | null }
  >();
  const auditLogs: SettingsAuditEntry[] = [];
  let readCount = 0;

  const store: SettingsStore = {
    async readAll() {
      readCount += 1;
      return Array.from(data.entries()).map(([key, entry]) => ({
        key,
        value: entry.value,
        updatedByEmail: entry.updatedByEmail,
      }));
    },
    async upsertMany(entries) {
      for (const entry of entries) {
        data.set(entry.key, {
          value: structuredClone(entry.value),
          updatedByEmail: entry.updatedByEmail,
        });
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

    // Within cache TTL -> served from cache without another DB read
    currentTime += Math.floor(SETTINGS_CACHE_TTL_MS / 2);
    const cached = await getSettings({ store, now, useCache: true });
    expect(cached).toEqual(DEFAULT_SETTINGS);
    expect(getReadCount()).toBe(1);

    // After cache TTL -> refreshes from DB without redeploy
    currentTime += SETTINGS_CACHE_TTL_MS;
    await getSettings({ store, now, useCache: true });
    expect(getReadCount()).toBe(2);
  });

  it("auto-syncs untouched default rows when DEFAULT_SETTINGS changes but preserves admin overrides", async () => {
    const { store, data } = createInMemorySettingsStore();
    // Simulate an older auto-seeded row (updatedByEmail: null) vs an admin-saved override
    data.set("serviceFeePercent", { value: 5, updatedByEmail: null });
    data.set("itemsPerBasket", {
      value: 12,
      updatedByEmail: "founder@gumdrup.com",
    });

    const loaded = await getSettings({ store, useCache: false });
    expect(loaded.serviceFeePercent).toBe(DEFAULT_SETTINGS.serviceFeePercent);
    expect(loaded.itemsPerBasket).toBe(12);
    expect(data.get("serviceFeePercent")).toEqual({
      value: DEFAULT_SETTINGS.serviceFeePercent,
      updatedByEmail: null,
    });
  });

  it("saves valid changes, writes audit log entries, and refreshes cache immediately", async () => {
    const { store } = createInMemorySettingsStore();
    const t0 = new Date("2026-11-26T10:00:00Z");
    const t1 = new Date("2026-11-26T10:00:10Z");

    await getSettings({ store, now: () => t0, useCache: true });

    const result = await updateSettings(
      {
        itemsPerBasket: 8,
        deliveryBaseKobo: 300_000,
      },
      { userId: "root-1", email: "founder@gumdrup.com" },
      { store, now: () => t1, useCache: true },
    );

    expect(result.changedKeys).toEqual(["itemsPerBasket", "deliveryBaseKobo"]);
    expect(result.settings.itemsPerBasket).toBe(8);
    expect(result.settings.deliveryBaseKobo).toBe(300_000);

    // Immediate cached read reflects the updated setting
    const nextRead = await getSettings({ store, now: () => t1, useCache: true });
    expect(nextRead.itemsPerBasket).toBe(8);
    expect(nextRead.deliveryBaseKobo).toBe(300_000);

    const logs = await getRecentSettingsAuditLogs(10, { store });
    expect(logs).toHaveLength(2);
    const byKey = new Map<SettingKey, SettingsAuditEntry>(
      logs.map((entry) => [entry.settingKey, entry]),
    );
    expect(byKey.get("itemsPerBasket")).toMatchObject({
      actorUserId: "root-1",
      actorEmail: "founder@gumdrup.com",
      changedAt: t1,
      oldValue: DEFAULT_SETTINGS.itemsPerBasket,
      newValue: 8,
    });
    expect(byKey.get("deliveryBaseKobo")).toMatchObject({
      oldValue: 150_000,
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
    expect(current.itemsPerBasket).toBe(DEFAULT_SETTINGS.itemsPerBasket);
  });
});

describe("store concierge share must fit inside the concierge rate", () => {
  it("refuses a store share above the concierge rate and suggests the 75% value", async () => {
    invalidateSettingsCache();
    const { store } = createInMemorySettingsStore();
    const actor = { userId: "root", email: "root@gumdrup.com" };
    await expect(
      updateSettings({ personalShopperConciergePercent: 3, personalShopperStoreSharePercent: 3.75 }, actor, { store, useCache: false }),
    ).rejects.toThrow(/use 2\.25/);
    const saved = await updateSettings(
      { personalShopperConciergePercent: 3, personalShopperStoreSharePercent: 2.25 },
      actor,
      { store, useCache: false },
    );
    expect(saved.settings.personalShopperStoreSharePercent).toBe(2.25);
  });
});
