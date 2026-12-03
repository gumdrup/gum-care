import { listBaskets } from "@/lib/lists/baskets";
import type { BasketDocument } from "@/lib/db/collections";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type OrderDocument,
  type PackageDocument,
  type RecipientProfileDocument,
  type ReminderConsentDocument,
  type ReminderDeliveryDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import { lagosDate, resolveTargetSchedule } from "@/lib/gifting/service";
import { isGiftingPaused } from "@/lib/lifecycle/dormancy";
import {
  effectiveBasketFundingMode,
  isProfileReadyForDelivery,
} from "@/lib/profile/service";
import { computeGiverStreak, type CycleGiftEvent } from "@/lib/records/top-carer";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import {
  createSmtpReminderChannel,
  type ReminderChannel,
} from "./channel";
import {
  createWhatsAppReminderChannel,
  type WhatsAppReminderChannel,
} from "./whatsapp-channel";
import {
  createReminderToken,
  verifyReminderToken,
  type CancelReminderTokenPayload,
} from "./tokens";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

function subtractDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() - days);
  return base.toISOString().slice(0, 10);
}

export interface ReminderStore {
  listReadyProfiles(): Promise<RecipientProfileDocument[]>;
  findUserEmailById(userId: string): Promise<string | null>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  upsertPackage(input: {
    userId: string;
    cycleStartDate: string;
    shipDate: string;
    giftingCutoffDate: string;
    city: string;
    citySlug: string;
    zone: string;
    now: Date;
  }): Promise<PackageDocument>;
  countGiftedItems(packageId: string): Promise<number>;
  listPackagesForOwner(ownerUserId: string): Promise<PackageDocument[]>;
  listPaidOrdersForOwner(ownerUserId: string): Promise<OrderDocument[]>;
  listActiveGiverConsents(ownerUserId: string): Promise<ReminderConsentDocument[]>;
  /** Returns true if this delivery is newly recorded, false if already sent. */
  recordDeliveryOnce(doc: ReminderDeliveryDocument): Promise<boolean>;
  /** Deletes all giver reminder consent contact records for (ownerUserId, emailNormalized). */
  deleteGiverReminders(ownerUserId: string, emailNormalized: string): Promise<number>;
  /** Marks owner's self-buy reminder consent cancelled. */
  cancelOwnerSelfBuyReminder(ownerUserId: string, now: Date): Promise<boolean>;
}

export function createMongoReminderStore(): ReminderStore {
  return {
    async listReadyProfiles() {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles
        .find({
          citySlug: { $type: "string" },
          restockDate: { $type: "string" },
          waitlistedCity: null,
        })
        .toArray();
    },

    async findUserEmailById(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const db = await getDb();
      const { users } = getCollections(db);
      const user = await users.findOne({ _id: new ObjectId(userId) });
      return user?.email ?? null;
    },

    async findWishlist(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async upsertPackage(input) {
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        { userId: input.userId, cycleStartDate: input.cycleStartDate },
        {
          $set: {
            shipDate: input.shipDate,
            giftingCutoffDate: input.giftingCutoffDate,
            city: input.city,
            citySlug: input.citySlug,
            zone: input.zone,
            updatedAt: input.now,
          },
          $setOnInsert: {
            userId: input.userId,
            cycleStartDate: input.cycleStartDate,
            status: "open",
            fulfilmentStatus: "collecting",
            totalValueKobo: 0,
            deliveryCoveredByOrderId: null,
            createdAt: input.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!result) throw new Error("Failed to upsert package.");
      return result;
    },

    async countGiftedItems(packageId) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      return giftItems.countDocuments({ packageId, status: "gifted" });
    },

    async listPackagesForOwner(ownerUserId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages
        .find({ userId: ownerUserId })
        .sort({ cycleStartDate: -1 })
        .toArray();
    },

    async listPaidOrdersForOwner(ownerUserId) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders.find({ ownerUserId, status: "paid" }).toArray();
    },

    async listActiveGiverConsents(ownerUserId) {
      const db = await getDb();
      const { reminderConsents } = getCollections(db);
      return reminderConsents
        .find({
          ownerUserId,
          $or: [{ cancelledAt: null }, { cancelledAt: { $exists: false } }],
        })
        .sort({ consentedAt: -1 })
        .toArray();
    },

    async recordDeliveryOnce(doc) {
      const db = await getDb();
      const { reminderDeliveries } = getCollections(db);
      try {
        await reminderDeliveries.insertOne(doc);
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },

    async deleteGiverReminders(ownerUserId, emailNormalized) {
      const db = await getDb();
      const { reminderConsents, orders } = getCollections(db);
      const regex = new RegExp(`^${emailNormalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
      const deleted = await reminderConsents.deleteMany({
        ownerUserId,
        $or: [{ emailNormalized }, { email: regex }],
      });
      await orders.updateMany(
        { ownerUserId, "giver.email": regex },
        { $set: { reminderConsent: null } },
      );
      return deleted.deletedCount;
    },

    async cancelOwnerSelfBuyReminder(ownerUserId, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      const res = await recipientProfiles.updateOne(
        { userId: ownerUserId },
        {
          $set: {
            "selfBuyReminderConsent.optedIn": false,
            "selfBuyReminderConsent.cancelledAt": now,
            updatedAt: now,
          },
        },
      );
      return res.modifiedCount > 0;
    },
  };
}

export interface ReminderServiceDeps {
  store?: ReminderStore;
  channel?: ReminderChannel;
  /** Optional WhatsApp reminder channel (defaults to Meta Cloud API when configured). */
  whatsappChannel?: WhatsAppReminderChannel | null;
  settingsDeps?: SettingsServiceDeps;
  tokenSecret?: string;
  appOrigin?: string;
  now?: () => Date;
  /** Her baskets, to point "Fill basket" links at the basket the giver last funded. */
  listBaskets?: (userId: string) => Promise<BasketDocument[]>;
}

/** Tests with an injected store never touch MongoDB: no basket lookup there. */
function defaultListBaskets(deps: ReminderServiceDeps): (userId: string) => Promise<BasketDocument[]> {
  return deps.store ? async () => [] : listBaskets;
}

function originOf(override?: string): string {
  return (
    override?.trim() ||
    process.env.AUTH_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
}

function buildCycleEvents(
  packages: PackageDocument[],
  orders: OrderDocument[],
): CycleGiftEvent[] {
  const cycleByPkgId = new Map<string, string>();
  for (const pkg of packages) {
    if (pkg._id) cycleByPkgId.set(pkg._id.toHexString(), pkg.cycleStartDate);
  }

  const events: CycleGiftEvent[] = [];
  for (const order of orders) {
    if (order.status !== "paid") continue;
    const cycleStartDate = cycleByPkgId.get(order.packageId);
    if (!cycleStartDate) continue;
    events.push({
      cycleStartDate,
      payerType: order.payerType ?? "giver",
      giverEmail: order.giver.email,
      giverDisplayName: order.giver.displayName,
      anonymous: order.giver.anonymous,
      topCarerOptIn: order.giver.topCarerOptIn ?? false,
      paidAt: order.paidAt ?? order.createdAt,
      amountKobo: order.totalKobo,
    });
  }
  return events;
}

/**
 * Hourly scheduled sweep: queries the database for all due giver and owner self-buy
 * reminders (about `settings.reminderLeadTimeDays` before ship date, default 10 days)
 * and sends each at most once per package via ReminderChannel.
 */
export async function processDueReminders(
  deps: ReminderServiceDeps = {},
): Promise<{
  checkedProfiles: number;
  giverRemindersSent: number;
  selfBuyRemindersSent: number;
  giverWhatsappRemindersSent: number;
  selfBuyWhatsappRemindersSent: number;
}> {
  const store = deps.store ?? createMongoReminderStore();
  const channel = deps.channel ?? createSmtpReminderChannel();
  const whatsappChannel =
    deps.whatsappChannel !== undefined
      ? deps.whatsappChannel
      : createWhatsAppReminderChannel();
  const whatsappActive = Boolean(whatsappChannel && whatsappChannel.isConfigured());
  const now = (deps.now ?? (() => new Date()))();
  const todayLagos = lagosDate(now);
  const settings = await getSettings(deps.settingsDeps);
  const origin = originOf(deps.appOrigin);

  const profiles = await store.listReadyProfiles();
  let giverRemindersSent = 0;
  let selfBuyRemindersSent = 0;
  let giverWhatsappRemindersSent = 0;
  let selfBuyWhatsappRemindersSent = 0;

  for (const profile of profiles) {
    if (!isProfileReadyForDelivery(profile)) {
      continue;
    }
    // Never send giver or self-buy reminders while the recipient's account is dormant-paused, frozen, or closed.
    if (isGiftingPaused(profile)) {
      continue;
    }

    const readyProfile = profile as RecipientProfileDocument & {
      city: string;
      citySlug: string;
      zone: string;
      restockDate: string;
    };

    const fundingMode = effectiveBasketFundingMode(profile);
    const allowGiverReminders =
      fundingMode !== "me" && Boolean(readyProfile.username);
    const allowOwnerReminders =
      (fundingMode === "me" || fundingMode === "both") &&
      Boolean(
        profile.selfBuyReminderConsent?.optedIn &&
          !profile.selfBuyReminderConsent.cancelledAt,
      );

    if (!allowGiverReminders && !allowOwnerReminders) {
      continue;
    }

    const { schedule } = resolveTargetSchedule({
      profile: readyProfile,
      settings,
      now,
    });

    const reminderStartDate = subtractDaysIso(
      schedule.shipDate,
      settings.reminderLeadTimeDays,
    );

    // Due window: from `reminderLeadTimeDays` before ship date up through gifting cutoff.
    if (todayLagos < reminderStartDate || todayLagos > schedule.giftingCutoffDate) {
      continue;
    }

    const pkg = await store.upsertPackage({
      userId: profile.userId,
      cycleStartDate: schedule.restockDate,
      shipDate: schedule.shipDate,
      giftingCutoffDate: schedule.giftingCutoffDate,
      city: readyProfile.city,
      citySlug: readyProfile.citySlug,
      zone: readyProfile.zone,
      now,
    });
    const packageId = pkg._id ? pkg._id.toHexString() : "";
    if (!packageId) continue;

    const [wishlist, giftedCount] = await Promise.all([
      store.findWishlist(profile.userId),
      store.countGiftedItems(packageId),
    ]);

    const listCount = wishlist?.items.length ?? 0;
    const isFull =
      giftedCount >= settings.itemsPerBasket ||
      (listCount > 0 && giftedCount >= listCount);
    if (isFull || listCount === 0) {
      continue;
    }

    // 1. Giver reminders (paused when fundingMode === "me"; deduplicated by email).
    if (allowGiverReminders && readyProfile.username) {
      const [ownerPackages, ownerOrders, activeConsents] = await Promise.all([
        store.listPackagesForOwner(profile.userId),
        store.listPaidOrdersForOwner(profile.userId),
        store.listActiveGiverConsents(profile.userId),
      ]);
      const pastCycleDates = ownerPackages
        .filter((p) => p.cycleStartDate < schedule.restockDate)
        .map((p) => p.cycleStartDate);
      const cycleEvents = buildCycleEvents(ownerPackages, ownerOrders);

      const seenGivers = new Set<string>();
      for (const consent of activeConsents) {
        const emailNorm = (consent.emailNormalized ?? consent.email)
          .trim()
          .toLowerCase();
        if (!emailNorm || seenGivers.has(emailNorm)) continue;
        seenGivers.add(emailNorm);

        const lastProducts =
          consent.lastProductIds && consent.lastProductIds.length > 0
            ? consent.lastProductIds
            : ownerOrders
                .filter(
                  (o) =>
                    (o.payerType ?? "giver") === "giver" &&
                    o.giver.email.toLowerCase() === emailNorm,
                )
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
                ?.lines.map((l) => l.productId) ?? [];

        const fillToken = createReminderToken(
          {
            purpose: "fill_basket",
            username: readyProfile.username,
            ownerUserId: profile.userId,
            giverEmail: consent.email,
            productIds: lastProducts,
          },
          { secret: deps.tokenSecret, now },
        );
        const cancelToken = createReminderToken(
          {
            purpose: "cancel_reminder",
            kind: "giver",
            ownerUserId: profile.userId,
            email: consent.email,
          },
          { secret: deps.tokenSecret, now },
        );

        const streak = computeGiverStreak({
          allCycleStartDates: pastCycleDates,
          events: cycleEvents,
          giverEmail: emailNorm,
          recipientDisplayName: readyProfile.name,
        });

        // The link opens the basket this giver last funded, when it still exists.
        const lastBasketId =
          consent.lastBasketId ??
          ownerOrders
            .filter((o) => o.payerType === "giver" && o.giver.email.toLowerCase() === emailNorm)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.basketId ??
          null;
        const baskets = lastBasketId ? await (deps.listBaskets ?? defaultListBaskets(deps))(profile.userId) : [];
        const basketSlug = baskets.find((b) => b._id?.toHexString() === lastBasketId && b.status !== "closed")?.slug;
        const fillBasketUrl = `${origin}/${encodeURIComponent(readyProfile.username)}${basketSlug ? `/${encodeURIComponent(basketSlug)}` : ""}?fill=${encodeURIComponent(fillToken)}`;
        const cancelUrl = `${origin}/reminders/cancel?token=${encodeURIComponent(cancelToken)}`;

        const firstEmail = await store.recordDeliveryOnce({
          packageId,
          kind: "giver",
          recipientEmailNormalized: emailNorm,
          channel: channel.name,
          sentAt: now,
        });
        if (firstEmail) {
          await channel.sendGiverReminder({
            recipientEmail: consent.email,
            recipientDisplayName: readyProfile.name,
            shipDate: schedule.shipDate,
            giftingCutoffDate: schedule.giftingCutoffDate,
            streakMessage: streak.message,
            fillBasketUrl,
            cancelUrl,
          });
          giverRemindersSent += 1;
        }

        const giverWhatsappPhone = consent.whatsappPhone?.trim();
        if (whatsappActive && whatsappChannel && giverWhatsappPhone) {
          const firstWhatsapp = await store.recordDeliveryOnce({
            packageId,
            kind: "giver",
            recipientEmailNormalized: emailNorm,
            channel: whatsappChannel.name,
            sentAt: now,
          });
          if (firstWhatsapp) {
            const waResult = await whatsappChannel.sendGiverReminder({
              toPhone: giverWhatsappPhone,
              recipientDisplayName: readyProfile.name,
              giftingCutoffDate: schedule.giftingCutoffDate,
              streakMessage: streak.message,
              fillBasketUrl,
              cancelToken: encodeURIComponent(cancelToken),
            });
            if (waResult.sent) {
              giverWhatsappRemindersSent += 1;
            }
          }
        }
      }
    }

    // 2. Owner "Set aside for myself" reminder (only when fundingMode is "me" or "both", opt-in only, skipped if full).
    if (allowOwnerReminders) {
      const ownerEmail = await store.findUserEmailById(profile.userId);
      if (ownerEmail) {
        const ownerEmailNorm = ownerEmail.trim().toLowerCase();
        const unpaidItemCount = Math.max(1, listCount - giftedCount);
        const selfBuyToken = createReminderToken(
          {
            purpose: "self_buy",
            username: readyProfile.username ?? "",
            ownerUserId: profile.userId,
            ownerEmail,
          },
          { secret: deps.tokenSecret, now },
        );
        const cancelToken = createReminderToken(
          {
            purpose: "cancel_reminder",
            kind: "owner",
            ownerUserId: profile.userId,
            email: ownerEmail,
          },
          { secret: deps.tokenSecret, now },
        );
        const selfBuyUrl = `${origin}/self-buy?token=${encodeURIComponent(selfBuyToken)}`;
        const cancelUrl = `${origin}/reminders/cancel?token=${encodeURIComponent(cancelToken)}`;

        const firstEmail = await store.recordDeliveryOnce({
          packageId,
          kind: "owner",
          recipientEmailNormalized: ownerEmailNorm,
          channel: channel.name,
          sentAt: now,
        });
        if (firstEmail) {
          await channel.sendSelfBuyReminder({
            recipientEmail: ownerEmail,
            ownerDisplayName: readyProfile.name,
            shipDate: schedule.shipDate,
            giftingCutoffDate: schedule.giftingCutoffDate,
            unpaidItemCount,
            selfBuyUrl,
            cancelUrl,
          });
          selfBuyRemindersSent += 1;
        }

        const ownerWhatsappAllowed =
          !profile.noWhatsappConfirmed &&
          profile.selfBuyReminderConsent?.whatsappOptedIn !== false;
        const ownerPhone =
          profile.whatsappVerified && profile.whatsappPhone?.trim()
            ? profile.whatsappPhone.trim()
            : !profile.noWhatsappConfirmed && profile.whatsappPhone === undefined
              ? profile.phone?.trim()
              : "";
        if (whatsappActive && whatsappChannel && ownerWhatsappAllowed && ownerPhone) {
          const firstWhatsapp = await store.recordDeliveryOnce({
            packageId,
            kind: "owner",
            recipientEmailNormalized: ownerEmailNorm,
            channel: whatsappChannel.name,
            sentAt: now,
          });
          if (firstWhatsapp) {
            const waResult = await whatsappChannel.sendSelfBuyReminder({
              toPhone: ownerPhone,
              ownerDisplayName: readyProfile.name,
              giftingCutoffDate: schedule.giftingCutoffDate,
              unpaidItemCount,
              selfBuyUrl,
              cancelToken: encodeURIComponent(cancelToken),
            });
            if (waResult.sent) {
              selfBuyWhatsappRemindersSent += 1;
            }
          }
        }
      }
    }
  }

  return {
    checkedProfiles: profiles.length,
    giverRemindersSent,
    selfBuyRemindersSent,
    giverWhatsappRemindersSent,
    selfBuyWhatsappRemindersSent,
  };
}

/**
 * Validates a cancel token without modifying anything (safe for GET / email link scanners).
 */
export function inspectCancelToken(
  token: string,
  options: { secret?: string; now?: Date } = {},
): CancelReminderTokenPayload | null {
  return verifyReminderToken(token, "cancel_reminder", options);
}

/**
 * Executes cancellation ONLY when the user explicitly confirms on the cancel page (POST).
 */
export async function confirmCancelReminder(
  token: string,
  deps: ReminderServiceDeps = {},
): Promise<{ ok: true; kind: "giver" | "owner" } | { ok: false; message: string }> {
  const now = (deps.now ?? (() => new Date()))();
  const payload = verifyReminderToken(token, "cancel_reminder", {
    secret: deps.tokenSecret,
    now,
  });
  if (!payload) {
    return {
      ok: false,
      message: "This cancellation link is invalid or has expired.",
    };
  }

  const store = deps.store ?? createMongoReminderStore();
  if (payload.kind === "giver") {
    await store.deleteGiverReminders(
      payload.ownerUserId,
      payload.email.trim().toLowerCase(),
    );
    return { ok: true, kind: "giver" };
  }

  await store.cancelOwnerSelfBuyReminder(payload.ownerUserId, now);
  return { ok: true, kind: "owner" };
}
