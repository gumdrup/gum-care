import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type AdminAssignmentDocument,
  type PackageAlertDocument,
  type PackageDocument,
} from "@/lib/db/collections";
import { getRootAdminEmails } from "@/lib/env";
import { lagosDate } from "@/lib/gifting/service";
import {
  createSmtpNotificationChannel,
  type NotificationChannel,
} from "@/lib/notifications/channel";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import { matchesAssignedLocation } from "./authz";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

export interface PackageAlertStore {
  findPackageById(packageId: string): Promise<PackageDocument | null>;
  countGiftedItems(packageId: string): Promise<number>;
  markPackageOpenIfCollecting(packageId: string, now: Date): Promise<PackageDocument | null>;
  listCutoffCandidatePackages(todayLagos: string): Promise<PackageDocument[]>;
  listActiveLocationAdmins(): Promise<AdminAssignmentDocument[]>;
  /** Returns true if this (packageId, recipientEmail) alert was newly recorded, false if already sent. */
  recordAlertOnce(doc: PackageAlertDocument): Promise<boolean>;
}

export function createMongoPackageAlertStore(): PackageAlertStore {
  return {
    async findPackageById(packageId) {
      if (!ObjectId.isValid(packageId)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne({ _id: new ObjectId(packageId) });
    },

    async countGiftedItems(packageId) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      return giftItems.countDocuments({ packageId, status: "gifted" });
    },

    async markPackageOpenIfCollecting(packageId, now) {
      if (!ObjectId.isValid(packageId)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          $or: [
            { fulfilmentStatus: "collecting" },
            { fulfilmentStatus: { $exists: false } },
          ],
        },
        {
          $set: {
            fulfilmentStatus: "open",
            status: "locked",
            openedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async listCutoffCandidatePackages(todayLagos) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages
        .find({
          giftingCutoffDate: { $lt: todayLagos },
          $or: [
            { fulfilmentStatus: "collecting" },
            { fulfilmentStatus: { $exists: false } },
          ],
        })
        .toArray();
    },

    async listActiveLocationAdmins() {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      return adminAssignments.find({ active: true }).toArray();
    },

    async recordAlertOnce(doc) {
      const db = await getDb();
      const { packageAlerts } = getCollections(db);
      try {
        await packageAlerts.insertOne(doc);
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },
  };
}

export interface PackageAlertDeps {
  store?: PackageAlertStore;
  channel?: NotificationChannel;
  settingsDeps?: SettingsServiceDeps;
  rootAdminEmails?: Set<string>;
  appOrigin?: string;
  now?: () => Date;
}

function resolveAppOrigin(override?: string): string {
  return (
    override?.trim() ||
    process.env.AUTH_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
}

/**
 * Transitions a package from collecting -> open and emails every location admin
 * assigned to that city (and root, unless disabled in settings) at most once each.
 * Email contains ONLY city, item count, and deep link to claim (no address, name, or cycle).
 */
export async function openPackageAndNotify(
  packageId: string,
  deps: PackageAlertDeps = {},
): Promise<{ opened: boolean; sentCount: number }> {
  const store = deps.store ?? createMongoPackageAlertStore();
  const now = (deps.now ?? (() => new Date()))();

  const itemCount = await store.countGiftedItems(packageId);
  if (itemCount < 1) {
    return { opened: false, sentCount: 0 };
  }

  const transitioned = await store.markPackageOpenIfCollecting(packageId, now);
  const pkg = transitioned ?? (await store.findPackageById(packageId));
  if (!pkg || pkg.fulfilmentStatus !== "open") {
    return { opened: false, sentCount: 0 };
  }

  // Notify the recipient (Email + verified WhatsApp) that her cycle is ready to redeem or initiate delivery.
  if (!deps.store) {
    try {
      const { notifyRecipientCycleReady } = await import(
        "@/lib/personal-shopper/recipient-ready"
      );
      await notifyRecipientCycleReady(packageId, {
        appOrigin: deps.appOrigin,
        now: deps.now,
      });
    } catch {
      // Never block package transition on recipient notification errors.
    }
  }

  const [settings, activeAdmins] = await Promise.all([
    getSettings(deps.settingsDeps),
    store.listActiveLocationAdmins(),
  ]);

  const recipients = new Map<string, "root" | "location_admin">();

  for (const assignment of activeAdmins) {
    const matches = matchesAssignedLocation(
      {
        role: "location_admin",
        assignedCities: assignment.cities,
        assignedZones: assignment.zones,
      },
      { citySlug: pkg.citySlug, city: pkg.city, zone: pkg.zone },
    );
    if (matches) {
      recipients.set(assignment.emailNormalized.toLowerCase(), "location_admin");
    }
  }

  if (settings.emailRootOnNewOpenPackages) {
    const roots = deps.rootAdminEmails ?? getRootAdminEmails();
    for (const rootEmail of roots) {
      const normalized = rootEmail.trim().toLowerCase();
      if (normalized && !recipients.has(normalized)) {
        recipients.set(normalized, "root");
      }
    }
  }

  const channel = deps.channel ?? createSmtpNotificationChannel();
  const claimUrl = `${resolveAppOrigin(deps.appOrigin)}/admin/packages/${packageId}`;
  let sentCount = 0;

  for (const [recipientEmail, recipientRole] of recipients) {
    const isFirst = await store.recordAlertOnce({
      packageId,
      recipientEmail,
      recipientRole,
      channel: channel.name,
      sentAt: now,
    });
    if (!isFirst) continue;

    await channel.sendOpenPackageAlert({
      packageId,
      city: pkg.city,
      itemCount,
      claimUrl,
      recipientEmail,
      recipientRole,
    });
    sentCount += 1;
  }

  return { opened: transitioned !== null, sentCount };
}

/**
 * Hourly schedule sweep: opens every collecting package whose gifting cutoff
 * has passed and has at least one paid item, then alerts its city's admins.
 */
export async function sweepCutoffPackages(
  deps: PackageAlertDeps = {},
): Promise<{ checkedCount: number; openedCount: number; alertsSent: number }> {
  const store = deps.store ?? createMongoPackageAlertStore();
  const now = (deps.now ?? (() => new Date()))();
  const todayLagos = lagosDate(now);

  const candidates = await store.listCutoffCandidatePackages(todayLagos);
  let openedCount = 0;
  let alertsSent = 0;

  for (const pkg of candidates) {
    const id = pkg._id ? pkg._id.toHexString() : "";
    if (!id) continue;
    const result = await openPackageAndNotify(id, deps);
    if (result.opened) openedCount += 1;
    alertsSent += result.sentCount;
  }

  return {
    checkedCount: candidates.length,
    openedCount,
    alertsSent,
  };
}
