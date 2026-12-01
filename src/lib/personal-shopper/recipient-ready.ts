import { ObjectId } from "mongodb";
import { listBalancesForRecipient, type StoreCreditDeps } from "@/lib/credits/ledger";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PackageDocument,
  type PersonalShopperOrderDocument,
  type RecipientProfileDocument,
} from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import {
  createMetaWhatsAppSender,
  WHATSAPP_TEMPLATES,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { resolveRecipientWhatsAppPhone } from "@/lib/profile/service";
import {
  createSmtpDeliveryEmailSender,
  type DeliveryAlertEmailSender,
} from "./alerts";

export interface RecipientReadyRepo {
  claimReadyNotification(packageId: string, now: Date): Promise<PackageDocument | null>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findUserEmailById(userId: string): Promise<string | null>;
  findPersonalShopperByPackageId(
    packageId: string,
  ): Promise<PersonalShopperOrderDocument | null>;
}

export interface RecipientReadyDeps {
  repo?: RecipientReadyRepo;
  emailSender?: DeliveryAlertEmailSender;
  whatsapp?: WhatsAppSender;
  creditsDeps?: StoreCreditDeps;
  appOrigin?: string;
  now?: () => Date;
}

function resolveOrigin(override?: string): string {
  return (
    override?.trim() ||
    process.env.AUTH_URL?.trim() ||
    "https://gumdrup.com"
  ).replace(/\/+$/, "");
}

export function createMongoRecipientReadyRepo(): RecipientReadyRepo {
  return {
    async claimReadyNotification(packageId, now) {
      if (!ObjectId.isValid(packageId)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          $or: [
            { recipientReadyNotifiedAt: null },
            { recipientReadyNotifiedAt: { $exists: false } },
          ],
        },
        {
          $set: {
            recipientReadyNotifiedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async findUserEmailById(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const db = await getDb();
      const user = await db
        .collection<{ _id: ObjectId; email?: string }>("users")
        .findOne({ _id: new ObjectId(userId) }, { projection: { email: 1 } });
      return user?.email?.trim().toLowerCase() || null;
    },

    async findPersonalShopperByPackageId(packageId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      // Any basket's delivery still waiting for her (one booking per basket).
      return personalShopperOrders.findOne({ packageId, status: "awaiting_recipient" });
    },
  };
}

/**
 * Notifies the recipient (Email + verified WhatsApp) at most once per cycle
 * when her basket is full or her gifting cutoff passes:
 * - Without Personal Shopper: invites her to walk in and redeem with Care Pass.
 * - With Personal Shopper (awaiting_recipient): invites her to open /my-list/actions
 *   and initiate delivery when she is available (and optionally pick a one-off drop-off).
 */
export async function notifyRecipientCycleReady(
  packageId: string,
  deps: RecipientReadyDeps = {},
): Promise<{ notified: boolean; channels: string[]; hasShopper: boolean }> {
  const repo = deps.repo ?? createMongoRecipientReadyRepo();
  const now = (deps.now ?? (() => new Date()))();

  const claimedPkg = await repo.claimReadyNotification(packageId, now);
  if (!claimedPkg) {
    return { notified: false, channels: [], hasShopper: false };
  }

  const [profile, email, psOrder, creditSummary] = await Promise.all([
    repo.findProfileByUserId(claimedPkg.userId),
    repo.findUserEmailById(claimedPkg.userId),
    repo.findPersonalShopperByPackageId(packageId),
    listBalancesForRecipient(claimedPkg.userId, deps.creditsDeps)
      .then((balances) => balances.filter((b) => b.kind === "goods").reduce((sum, b) => sum + Math.max(0, b.balanceKobo), 0))
      .catch(() => null),
  ]);

  if (!profile) {
    return { notified: false, channels: [], hasShopper: false };
  }

  const hasShopper = Boolean(psOrder && psOrder.status === "awaiting_recipient");
  const firstName = profile.name.trim().split(/\s+/)[0] || "there";
  const actionsUrl = `${resolveOrigin(deps.appOrigin)}/my-list/actions`;
  const balanceLabel =
    creditSummary !== null ? formatKobo(creditSummary) : "your credit";

  const subject = hasShopper
    ? "Your Gumdrup basket is ready — confirm when to deliver"
    : "Your Gumdrup basket is ready to collect in store";

  const bodyText = hasShopper
    ? [
        `Hi ${firstName},`,
        "",
        `Your Gumdrup basket is ready (${balanceLabel} in Care Credits) and Personal Shopper delivery from ${psOrder?.storeName ?? "your partner beauty store"} is covered.`,
        "",
        "We haven't sent your order to the store yet so you can receive it when you're available — or switch to a one-off drop-off spot like work.",
        "",
        `Open Actions to start delivery: ${actionsUrl}`,
      ].join("\n")
    : [
        `Hi ${firstName},`,
        "",
        `Your Gumdrup baskets are ready: ${balanceLabel} in Care Credits at your partner stores.`,
        "",
        "Visit your store anytime and show your Care Pass QR code + 4-digit PIN at the counter to redeem.",
        "",
        `Open your Care Pass & Actions: ${actionsUrl}`,
      ].join("\n");

  const channels: string[] = [];
  const emailSender = deps.emailSender ?? createSmtpDeliveryEmailSender();
  if (email) {
    try {
      const sent = await emailSender.sendEmail({
        to: email,
        subject,
        text: bodyText,
      });
      if (sent) channels.push("email");
    } catch {
      // Best-effort email notification.
    }
  }

  const waPhone = resolveRecipientWhatsAppPhone(profile);
  if (waPhone) {
    const whatsapp = deps.whatsapp ?? createMetaWhatsAppSender();
    const waActionHint = hasShopper
      ? `Delivery from ${psOrder?.storeName ?? "your store"} is covered — tap below when you're available to initiate delivery`
      : "Walk into your partner store anytime to redeem with your Care Pass";
    try {
      const res = await whatsapp.send({
        toPhone: waPhone,
        templateName: WHATSAPP_TEMPLATES.basketReady,
        templateLang: "en",
        bodyText,
        templateParams: [firstName, balanceLabel, waActionHint, actionsUrl],
      });
      if (res.sent) channels.push("whatsapp");
    } catch {
      // Best-effort WhatsApp notification.
    }
  }

  return { notified: true, channels, hasShopper };
}
