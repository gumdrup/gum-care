import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  AdminAssignmentDocument,
  CityDocument,
  CityWaitlistDocument,
  PackageAlertDocument,
  PackageDocument,
} from "@/lib/db/collections";
import { findOpenCity, type CityStore } from "@/lib/location/cities";
import type {
  CityOpenedWaitlistPayload,
  NotificationChannel,
  OpenPackageAlertPayload,
} from "@/lib/notifications/channel";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import type { SettingsServiceDeps, SettingsStore } from "@/lib/settings/service";
import {
  openPackageAndNotify,
  sweepCutoffPackages,
  type PackageAlertStore,
} from "./alerts";
import {
  listCitiesWithWaitlistCounts,
  saveAdminCity,
  type AdminCitiesStore,
} from "./cities-admin";

function makeSettingsDeps(
  initial: Partial<AppSettings> = {},
): SettingsServiceDeps {
  const data = new Map<string, unknown>(
    Object.entries({ ...DEFAULT_SETTINGS, ...initial }),
  );
  const store: SettingsStore = {
    async readAll() {
      return Array.from(data.entries()).map(([key, value]) => ({ key, value }));
    },
    async upsertMany(entries) {
      for (const e of entries) data.set(e.key, structuredClone(e.value));
    },
    async insertAuditLogs() {},
    async listAuditLogs() {
      return [];
    },
  };
  return { store, useCache: false };
}

describe("Phase 4 open-package alerts", () => {
  function makeAlertFixture(options: { emailRootOnNewOpenPackages?: boolean } = {}) {
    const now = new Date("2026-11-21T08:00:00.000Z");
    const abujaPkgId = new ObjectId();
    const emptyPkgId = new ObjectId();

    const packages: PackageDocument[] = [
      {
        _id: abujaPkgId,
        userId: "user-1",
        cycleStartDate: "2026-11-28",
        shipDate: "2026-11-25",
        giftingCutoffDate: "2026-11-20",
        city: "Abuja",
        citySlug: "abuja",
        zone: "Wuse II",
        status: "open",
        fulfilmentStatus: "collecting",
        totalValueKobo: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: emptyPkgId,
        userId: "user-2",
        cycleStartDate: "2026-11-28",
        shipDate: "2026-11-25",
        giftingCutoffDate: "2026-11-20",
        city: "Abuja",
        citySlug: "abuja",
        zone: "Garki",
        status: "open",
        fulfilmentStatus: "collecting",
        totalValueKobo: 0,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const giftedCounts = new Map<string, number>([
      [abujaPkgId.toHexString(), 3],
      [emptyPkgId.toHexString(), 0],
    ]);

    const admins: AdminAssignmentDocument[] = [
      {
        email: "abj-admin@gumdrup.com",
        emailNormalized: "abj-admin@gumdrup.com",
        role: "location_admin",
        cities: ["Abuja"],
        zones: [],
        active: true,
        invitedByEmail: "root@gumdrup.com",
        createdAt: now,
        updatedAt: now,
      },
      {
        email: "lag-admin@gumdrup.com",
        emailNormalized: "lag-admin@gumdrup.com",
        role: "location_admin",
        cities: ["Lagos"],
        zones: [],
        active: true,
        invitedByEmail: "root@gumdrup.com",
        createdAt: now,
        updatedAt: now,
      },
    ];

    const alertKeys = new Set<string>();
    const sent: OpenPackageAlertPayload[] = [];

    const store: PackageAlertStore = {
      async findPackageById(id) {
        return packages.find((p) => p._id?.toHexString() === id) ?? null;
      },
      async countGiftedItems(id) {
        return giftedCounts.get(id) ?? 0;
      },
      async markPackageOpenIfCollecting(id, ts) {
        const found = packages.find(
          (p) =>
            p._id?.toHexString() === id &&
            (p.fulfilmentStatus === "collecting" || !p.fulfilmentStatus),
        );
        if (!found) return null;
        found.fulfilmentStatus = "open";
        found.openedAt = ts;
        found.updatedAt = ts;
        return found;
      },
      async listCutoffCandidatePackages(todayLagos) {
        return packages.filter(
          (p) =>
            p.giftingCutoffDate < todayLagos &&
            (p.fulfilmentStatus === "collecting" || !p.fulfilmentStatus),
        );
      },
      async listActiveLocationAdmins() {
        return admins.filter((a) => a.active);
      },
      async recordAlertOnce(doc: PackageAlertDocument) {
        const key = `${doc.packageId}::${doc.recipientEmail}`;
        if (alertKeys.has(key)) return false;
        alertKeys.add(key);
        return true;
      },
    };

    const channel: NotificationChannel = {
      name: "test-email",
      async sendOpenPackageAlert(payload) {
        sent.push(payload);
      },
    };

    return {
      abujaPkgId: abujaPkgId.toHexString(),
      store,
      channel,
      sent,
      deps: {
        store,
        channel,
        settingsDeps: makeSettingsDeps({
          emailRootOnNewOpenPackages:
            options.emailRootOnNewOpenPackages ?? true,
        }),
        rootAdminEmails: new Set(["root@gumdrup.com"]),
        appOrigin: "https://gumdrup.com",
        now: () => now,
      },
    };
  }

  it("alerts only admins of that city plus root (once each), carrying no address/name/cycle data", async () => {
    const { abujaPkgId, sent, deps } = makeAlertFixture({
      emailRootOnNewOpenPackages: true,
    });

    const first = await sweepCutoffPackages(deps);
    expect(first.openedCount).toBe(1); // Skips the 0-item package
    expect(first.alertsSent).toBe(2); // abj-admin + root (NOT lag-admin)

    expect(sent.map((s) => s.recipientEmail).sort()).toEqual([
      "abj-admin@gumdrup.com",
      "root@gumdrup.com",
    ]);
    expect(sent[0]).toMatchObject({
      packageId: abujaPkgId,
      city: "Abuja",
      itemCount: 3,
      // Admin lives in the control app (no per-package page there yet).
      claimUrl: "https://gumdrup.com/",
    });

    // Running again sends zero duplicate alerts.
    const second = await openPackageAndNotify(abujaPkgId, deps);
    expect(second.sentCount).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("sends no alert to root when emailRootOnNewOpenPackages is off", async () => {
    const { abujaPkgId, sent, deps } = makeAlertFixture({
      emailRootOnNewOpenPackages: false,
    });

    const result = await openPackageAndNotify(abujaPkgId, deps);
    expect(result.sentCount).toBe(1);
    expect(sent.map((s) => s.recipientEmail)).toEqual(["abj-admin@gumdrup.com"]);
  });
});

describe("Phase 4 cities & waitlist screen service", () => {
  it("reports accurate waitlist counts, opens a city immediately with no redeploy, and emails its waitlist", async () => {
    const now = new Date("2026-11-18T10:00:00.000Z");
    const cities: CityDocument[] = [
      {
        name: "Abuja",
        slug: "abuja",
        countryCode: "NG",
        countryName: "Nigeria",
        isOpen: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const waitlist: CityWaitlistDocument[] = [
      {
        email: "one@example.com",
        emailNormalized: "one@example.com",
        city: "Ibadan",
        cityNormalized: "ibadan",
        userId: null,
        createdAt: now,
      },
      {
        email: "two@example.com",
        emailNormalized: "two@example.com",
        city: "Ibadan",
        cityNormalized: "ibadan",
        userId: null,
        createdAt: now,
      },
    ];

    const adminCitiesStore: AdminCitiesStore = {
      async listCities() {
        return cities.map((c) => ({ ...c }));
      },
      async upsertCity(input) {
        const found = cities.find((c) => c.slug === input.slug);
        if (found) {
          Object.assign(found, input);
        } else {
          cities.push({
            ...input,
            createdAt: input.now,
            updatedAt: input.now,
          });
        }
      },
      async listWaitlistEntries() {
        return waitlist;
      },
      async listWaitlistEmailsForCity(cityNormalized) {
        return waitlist
          .filter((w) => w.cityNormalized === cityNormalized)
          .map((w) => w.email);
      },
    };

    const cityStore: CityStore = {
      async listAll() {
        return cities.map((c) => ({ ...c }));
      },
      async findBySlug(slug) {
        return cities.find((c) => c.slug === slug) ?? null;
      },
      async seedCities() {},
      async insertWaitlist() {},
    };

    const sentWaitlist: CityOpenedWaitlistPayload[] = [];
    const channel: NotificationChannel = {
      name: "test-email",
      async sendOpenPackageAlert() {},
      async sendCityOpenedEmail(payload) {
        sentWaitlist.push(payload);
      },
    };

    const settingsDeps = makeSettingsDeps();
    const before = await listCitiesWithWaitlistCounts({
      store: adminCitiesStore,
      settingsDeps,
    });
    const ibadanBefore = before.find((c) => c.slug === "ibadan");
    expect(ibadanBefore?.isOpen).toBe(false);
    expect(ibadanBefore?.waitlistCount).toBe(2);

    // Before opening, women in Ibadan cannot create a list.
    expect(await findOpenCity("Ibadan", { store: cityStore })).toBeNull();

    // Root opens Ibadan and emails its waitlist.
    const opened = await saveAdminCity(
      {
        name: "Ibadan",
        countryCode: "NG",
        countryName: "Nigeria",
        isOpen: true,
        notifyWaitlist: true,
      },
      { userId: "root-1", email: "founder@gumdrup.com" },
      { appOrigin: "https://gumdrup.com" },
      { store: adminCitiesStore, settingsDeps, notificationChannel: channel, now: () => now },
    );

    expect(opened.city.isOpen).toBe(true);
    expect(opened.notifiedCount).toBe(2);
    expect(sentWaitlist.map((e) => e.recipientEmail).sort()).toEqual([
      "one@example.com",
      "two@example.com",
    ]);

    // Women in Ibadan can now create a list immediately with no redeploy!
    const foundOpen = await findOpenCity("Ibadan", { store: cityStore });
    expect(foundOpen?.slug).toBe("ibadan");
    expect(foundOpen?.isOpen).toBe(true);
  });
});
