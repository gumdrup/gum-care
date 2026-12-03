import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type AccountLifecycleStatus,
  type RecipientProfileDocument,
  type StoreCreditEntryDocument,
} from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import {
  createMetaWhatsAppSender,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import {
  createSmtpDeliveryEmailSender,
  type DeliveryAlertEmailSender,
} from "@/lib/personal-shopper/alerts";
import { resolveRecipientWhatsAppPhone } from "@/lib/profile/service";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Auto-pause requires at least 2 consecutive funded cycles with zero redemptions... */
export const DORMANCY_MIN_UNREDEEMED_CYCLES = 2;
/** ...AND at least 60 days without sign-in, confirmation, redemption, or delivery dispatch. */
export const DORMANCY_INACTIVE_DAYS = 60;
/** Grace window after sending her a heads-up nudge before auto-pausing gifting. */
export const DORMANCY_NUDGE_GRACE_DAYS = 7;

export class AccountLifecycleError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AccountLifecycleError";
    this.status = status;
    this.code = code;
  }
}

export function effectiveAccountStatus(
  profile: Pick<RecipientProfileDocument, "accountStatus"> | null | undefined,
): AccountLifecycleStatus {
  return profile?.accountStatus ?? "active";
}

/**
 * True when public gifting and giver reminders must stop for this recipient:
 * dormant auto-pause, admin freeze, or permanent closure.
 */
export function isGiftingPaused(
  profile: Pick<RecipientProfileDocument, "accountStatus"> | null | undefined,
): boolean {
  return effectiveAccountStatus(profile) !== "active";
}

export interface DormancyEvaluationInput {
  now: Date;
  profile: Pick<
    RecipientProfileDocument,
    "accountStatus" | "dormancyNudgedAt" | "lastConfirmedActiveAt" | "createdAt"
  >;
  lastUserActiveAt: Date | null;
  creditEntries: Array<
    Pick<StoreCreditEntryDocument, "type" | "kind" | "cycleId" | "amountKobo" | "createdAt">
  >;
  lastRedemptionAt: Date | null;
  lastDispatchAt: Date | null;
}

export type DormancyDecision =
  | { action: "none" }
  | {
      action: "nudge";
      unredeemedGoodsKobo: number;
      unredeemedFundedCycles: number;
      daysInactive: number;
    }
  | {
      action: "pause";
      unredeemedGoodsKobo: number;
      unredeemedFundedCycles: number;
      daysInactive: number;
    };

function maxDate(...dates: Array<Date | null | undefined>): Date | null {
  let latest: Date | null = null;
  for (const d of dates) {
    if (!d) continue;
    if (!latest || d.getTime() > latest.getTime()) latest = d;
  }
  return latest;
}

/**
 * Pure dormancy rule:
 * 1. Only active accounts are evaluated.
 * 2. Compute current net unredeemed goods credit and count distinct cycles funded with goods credit
 *    since her last redemption or Personal Shopper dispatch (or all funded cycles if none).
 * 3. Compute days since her last meaningful activity (sign-in, confirmation, redemption, dispatch).
 * 4. If unredeemedGoodsKobo > 0 AND unredeemedFundedCycles >= 2 AND daysInactive >= 60:
 *    - If she hasn't been nudged since her last activity, send a nudge first.
 *    - If she was nudged >= 7 days ago and still hasn't acted, auto-pause gifting.
 */
export function evaluateDormancyState(input: DormancyEvaluationInput): DormancyDecision {
  if (effectiveAccountStatus(input.profile) !== "active") {
    return { action: "none" };
  }

  let unredeemedGoodsKobo = 0;
  for (const e of input.creditEntries) {
    if (e.kind !== "goods") continue;
    unredeemedGoodsKobo += e.amountKobo;
  }
  if (unredeemedGoodsKobo <= 0) return { action: "none" };

  const lastUsageAt = maxDate(input.lastRedemptionAt, input.lastDispatchAt);
  const fundedCyclesSinceUsage = new Set<string>();
  for (const e of input.creditEntries) {
    if (e.type !== "credit" || e.kind !== "goods" || e.amountKobo <= 0) continue;
    if (lastUsageAt && e.createdAt.getTime() <= lastUsageAt.getTime()) continue;
    fundedCyclesSinceUsage.add(e.cycleId);
  }
  const unredeemedFundedCycles = fundedCyclesSinceUsage.size;
  if (unredeemedFundedCycles < DORMANCY_MIN_UNREDEEMED_CYCLES) {
    return { action: "none" };
  }

  const lastActivityAt = maxDate(
    input.lastUserActiveAt,
    input.profile.lastConfirmedActiveAt,
    input.lastRedemptionAt,
    input.lastDispatchAt,
    input.profile.createdAt,
  );
  const daysInactive = lastActivityAt
    ? Math.floor((input.now.getTime() - lastActivityAt.getTime()) / DAY_MS)
    : 0;
  if (daysInactive < DORMANCY_INACTIVE_DAYS) {
    return { action: "none" };
  }

  const nudgedAt = input.profile.dormancyNudgedAt ?? null;
  const nudgeValid = Boolean(nudgedAt && (!lastActivityAt || nudgedAt.getTime() >= lastActivityAt.getTime()));
  if (!nudgeValid || !nudgedAt) {
    return {
      action: "nudge",
      unredeemedGoodsKobo,
      unredeemedFundedCycles,
      daysInactive,
    };
  }

  const daysSinceNudge = (input.now.getTime() - nudgedAt.getTime()) / DAY_MS;
  if (daysSinceNudge >= DORMANCY_NUDGE_GRACE_DAYS) {
    return {
      action: "pause",
      unredeemedGoodsKobo,
      unredeemedFundedCycles,
      daysInactive,
    };
  }

  return { action: "none" };
}

export interface DormancySweepStore {
  listActiveProfiles(): Promise<RecipientProfileDocument[]>;
  findUserMeta(userId: string): Promise<{ email: string; lastActiveAt: Date | null } | null>;
  listCreditEntries(userId: string): Promise<StoreCreditEntryDocument[]>;
  findLastRedemptionAt(userId: string): Promise<Date | null>;
  findLastDispatchAt(userId: string): Promise<Date | null>;
  markDormancyNudged(userId: string, now: Date): Promise<void>;
  pauseAccountDormant(userId: string, reason: string, now: Date): Promise<void>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  resumeOrConfirmActive(userId: string, now: Date): Promise<RecipientProfileDocument | null>;
}

export function createMongoDormancySweepStore(): DormancySweepStore {
  return {
    async listActiveProfiles() {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles
        .find({
          $or: [
            { accountStatus: "active" },
            { accountStatus: { $exists: false } },
          ],
        })
        .toArray();
    },

    async findUserMeta(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const db = await getDb();
      const { users } = getCollections(db);
      const user = await users.findOne(
        { _id: new ObjectId(userId) },
        { projection: { email: 1, lastActiveAt: 1, updatedAt: 1 } },
      );
      if (!user) return null;
      return {
        email: user.email,
        lastActiveAt: user.lastActiveAt ?? user.updatedAt ?? null,
      };
    },

    async listCreditEntries(userId) {
      const db = await getDb();
      const { storeCreditEntries } = getCollections(db);
      return storeCreditEntries.find({ recipientId: userId }).toArray();
    },

    async findLastRedemptionAt(userId) {
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      const latest = await carePassRedemptions.findOne(
        { ownerUserId: userId, status: "completed" },
        { sort: { completedAt: -1, createdAt: -1 }, projection: { completedAt: 1, createdAt: 1 } },
      );
      return latest ? (latest.completedAt ?? latest.createdAt) : null;
    },

    async findLastDispatchAt(userId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const latest = await personalShopperOrders.findOne(
        { ownerUserId: userId, status: { $ne: "awaiting_recipient" } },
        { sort: { dispatchedAt: -1, updatedAt: -1 }, projection: { dispatchedAt: 1, updatedAt: 1 } },
      );
      return latest ? (latest.dispatchedAt ?? latest.updatedAt) : null;
    },

    async markDormancyNudged(userId, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      await recipientProfiles.updateOne(
        { userId },
        { $set: { dormancyNudgedAt: now, updatedAt: now } },
      );
    },

    async pauseAccountDormant(userId, reason, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      await recipientProfiles.updateOne(
        { userId },
        {
          $set: {
            accountStatus: "paused_dormant",
            accountStatusReason: reason,
            accountStatusChangedAt: now,
            accountStatusChangedBy: "system:dormancy",
            updatedAt: now,
          },
        },
      );
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async resumeOrConfirmActive(userId, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOneAndUpdate(
        {
          userId,
          $or: [
            { accountStatus: { $in: ["active", "paused_dormant"] } },
            { accountStatus: { $exists: false } },
          ],
        },
        {
          $set: {
            accountStatus: "active",
            accountStatusReason: null,
            accountStatusChangedAt: now,
            accountStatusChangedBy: `user:${userId}`,
            dormancyNudgedAt: null,
            lastConfirmedActiveAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },
  };
}

export interface DormancySweepDeps {
  store?: DormancySweepStore;
  emailSender?: DeliveryAlertEmailSender;
  whatsapp?: WhatsAppSender;
  appOrigin?: string;
  now?: () => Date;
}

export interface DormancySweepSummary {
  evaluated: number;
  nudged: number;
  paused: number;
}

function resolveOrigin(override?: string): string {
  return (override?.trim() || process.env.AUTH_URL?.trim() || "https://gumdrup.com").replace(/\/+$/, "");
}

/**
 * Scheduled sweep (runs alongside hourly reminders before giver reminders go out):
 * nudges inactive recipients with 2+ unredeemed funded cycles, then auto-pauses
 * gifting and giver reminders after the 7-day grace window.
 */
export async function processDormancySweep(
  deps: DormancySweepDeps = {},
): Promise<DormancySweepSummary> {
  const store = deps.store ?? createMongoDormancySweepStore();
  const now = (deps.now ?? (() => new Date()))();
  const origin = resolveOrigin(deps.appOrigin);
  const emailSender = deps.emailSender ?? createSmtpDeliveryEmailSender();
  const whatsapp = deps.whatsapp ?? createMetaWhatsAppSender();

  const profiles = await store.listActiveProfiles();
  let evaluated = 0;
  let nudged = 0;
  let paused = 0;

  for (const profile of profiles) {
    evaluated += 1;
    const [userMeta, creditEntries, lastRedemptionAt, lastDispatchAt] = await Promise.all([
      store.findUserMeta(profile.userId),
      store.listCreditEntries(profile.userId),
      store.findLastRedemptionAt(profile.userId),
      store.findLastDispatchAt(profile.userId),
    ]);

    const decision = evaluateDormancyState({
      now,
      profile,
      lastUserActiveAt: userMeta?.lastActiveAt ?? null,
      creditEntries,
      lastRedemptionAt,
      lastDispatchAt,
    });

    if (decision.action === "none") continue;

    const firstName = (profile.name || "there").trim().split(/\s+/)[0] || "there";
    const amount = formatKobo(decision.unredeemedGoodsKobo);
    const waPhone = resolveRecipientWhatsAppPhone(profile);

    if (decision.action === "nudge") {
      await store.markDormancyNudged(profile.userId, now);
      nudged += 1;
      const body = [
        `Hi ${firstName},`,
        "",
        `You still have ${amount} in Care Credits waiting from ${decision.unredeemedFundedCycles} restock cycles.`,
        `To avoid prompting friends unnecessarily, we'll pause your Gumdrup gifting link in ${DORMANCY_NUDGE_GRACE_DAYS} days unless you redeem or confirm you're still using your basket.`,
        "",
        `Open your Care Pass or tap "Keep my basket open" here: ${origin}/my-list`,
      ].join("\n");
      if (userMeta?.email) {
        await emailSender
          .sendEmail({
            to: userMeta.email,
            subject: `You have ${amount} in Gumdrup Care Credits waiting`,
            text: body,
          })
          .catch(() => undefined);
      }
      if (waPhone) {
        await whatsapp
          .send({ toPhone: waPhone, bodyText: body })
          .catch(() => undefined);
      }
    } else if (decision.action === "pause") {
      const reason = `Auto-paused after ${decision.unredeemedFundedCycles} unredeemed funded cycles and ${decision.daysInactive} days inactive.`;
      await store.pauseAccountDormant(profile.userId, reason, now);
      paused += 1;
      const body = [
        `Hi ${firstName},`,
        "",
        `We've paused your Gumdrup gifting link and friend reminders for now while your ${amount} in Care Credits waits for you.`,
        "Your credits are completely safe. Whenever you're ready, sign in to resume your basket in one tap or visit your store with your Care Pass:",
        `${origin}/my-list`,
      ].join("\n");
      if (userMeta?.email) {
        await emailSender
          .sendEmail({
            to: userMeta.email,
            subject: "Your Gumdrup basket is paused while your Care Credits wait",
            text: body,
          })
          .catch(() => undefined);
      }
      if (waPhone) {
        await whatsapp
          .send({ toPhone: waPhone, bodyText: body })
          .catch(() => undefined);
      }
    }
  }

  return { evaluated, nudged, paused };
}

/**
 * Lets a recipient confirm activity ("Keep my basket open") or self-resume a
 * dormant-paused basket. Admin-frozen or closed accounts cannot self-resume.
 */
export async function confirmOrResumeRecipientAccount(
  userId: string,
  deps: Pick<DormancySweepDeps, "store" | "now"> = {},
): Promise<{ status: AccountLifecycleStatus }> {
  const store = deps.store ?? createMongoDormancySweepStore();
  const now = (deps.now ?? (() => new Date()))();
  const profile = await store.findProfileByUserId(userId);
  if (!profile) {
    throw new AccountLifecycleError(404, "PROFILE_NOT_FOUND", "Your profile could not be found.");
  }
  const current = effectiveAccountStatus(profile);
  if (current === "frozen" || current === "closed") {
    throw new AccountLifecycleError(
      403,
      "ACCOUNT_LOCKED",
      "Your basket has been paused by Gumdrup support. Please email hello@gumdrup.com for assistance.",
    );
  }
  await store.resumeOrConfirmActive(userId, now);
  return { status: "active" };
}

/** Best-effort activity touch called after Care Pass redemption or Personal Shopper dispatch. */
export async function touchRecipientActivity(userId: string, now: Date = new Date()): Promise<void> {
  try {
    const db = await getDb();
    const { recipientProfiles } = getCollections(db);
    await recipientProfiles.updateOne(
      { userId },
      {
        $set: {
          lastConfirmedActiveAt: now,
          dormancyNudgedAt: null,
          updatedAt: now,
        },
      },
    );
  } catch {
    // Best-effort: never fail redemption or dispatch on an activity touch.
  }
}
