import nodemailer from "nodemailer";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
} from "@/lib/db/collections";
import { getRootAdminEmails, getSmtpConfig, getStoreAppUrl } from "@/lib/env";
import { formatKobo } from "@/lib/money";
import {
  createMetaWhatsAppSender,
  WHATSAPP_TEMPLATES,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { formatStoreDisplayName } from "@/lib/stores/service";

export const ESCALATION_THRESHOLD_MINUTES = 20;

export interface DeliveryAlertEmailSender {
  sendEmail(params: { to: string; subject: string; text: string }): Promise<boolean>;
}

export interface DeliveryAlertsRepo {
  markAlertSent(orderId: string, channels: string[], now: Date): Promise<boolean>;
  listUnclaimedForEscalation(cutoffDate: Date): Promise<PersonalShopperOrderDocument[]>;
  markEscalatedAtomically(orderId: string, now: Date): Promise<boolean>;
  findPartnerStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
}

export interface DeliveryAlertDeps {
  repo?: DeliveryAlertsRepo;
  whatsapp?: WhatsAppSender;
  emailSender?: DeliveryAlertEmailSender;
  rootAdminEmails?: Set<string>;
  appOrigin?: string;
  now?: () => Date;
}

/** Delivery alerts open the store app's Deliveries screen. */
function resolveStoreAppOrigin(override?: string): string {
  return (override?.trim() || getStoreAppUrl()).replace(/\/+$/, "");
}

export function createSmtpDeliveryEmailSender(): DeliveryAlertEmailSender {
  return {
    async sendEmail({ to, subject, text }) {
      if (!process.env.SMTP_URL?.trim()) {
        return false;
      }
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);
      await transporter.sendMail({
        from: smtp.from,
        to,
        subject,
        text,
      });
      return true;
    },
  };
}

export function createMongoDeliveryAlertsRepo(): DeliveryAlertsRepo {
  return {
    async markAlertSent(orderId, channels, now) {
      if (!ObjectId.isValid(orderId)) return false;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const res = await personalShopperOrders.updateOne(
        { _id: new ObjectId(orderId), alertSentAt: null },
        { $set: { alertSentAt: now, alertChannels: channels, updatedAt: now } },
      );
      return res.modifiedCount > 0;
    },

    async listUnclaimedForEscalation(cutoffDate) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      return personalShopperOrders
        .find({
          status: "open",
          escalatedAt: null,
          $or: [
            { dispatchedAt: { $lte: cutoffDate } },
            { dispatchedAt: null, createdAt: { $lte: cutoffDate } },
            { dispatchedAt: { $exists: false }, createdAt: { $lte: cutoffDate } },
          ],
        })
        .sort({ dispatchedAt: 1, createdAt: 1 })
        .limit(100)
        .toArray();
    },

    async markEscalatedAtomically(orderId, now) {
      if (!ObjectId.isValid(orderId)) return false;
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const res = await personalShopperOrders.updateOne(
        { _id: new ObjectId(orderId), status: "open", escalatedAt: null },
        { $set: { escalatedAt: now, updatedAt: now } },
      );
      return res.modifiedCount > 0;
    },

    async findPartnerStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
  };
}

/**
 * Layer 1 (Closed-browser guaranteed alert):
 * Immediately sends a Meta WhatsApp Cloud API message to the partner store's
 * whatsappPhone AND an SMTP email to its manager/staff when a Personal Shopper
 * order settles. Deduplicated via `alertSentAt` so webhook retries never spam.
 */
export async function dispatchNewDeliveryAlerts(
  order: PersonalShopperOrderDocument,
  store: PartnerStoreDocument,
  deps: DeliveryAlertDeps = {},
): Promise<{ dispatched: boolean; channels: string[] }> {
  if (order.alertSentAt) {
    return { dispatched: false, channels: order.alertChannels ?? [] };
  }

  const orderId = order._id ? order._id.toHexString() : "";
  const repo = deps.repo ?? createMongoDeliveryAlertsRepo();
  const whatsapp = deps.whatsapp ?? createMetaWhatsAppSender();
  const emailSender = deps.emailSender ?? createSmtpDeliveryEmailSender();
  const now = (deps.now ?? (() => new Date()))();

  const storeDisplay = formatStoreDisplayName(store.name, store.branchName);
  const deliveriesUrl = `${resolveStoreAppOrigin(deps.appOrigin)}/deliveries`;
  const payoutTotal = formatKobo(order.storeConciergeShareKobo + (order.dispatchDeliveryCostKobo ?? order.quotedDeliveryCostKobo));

  const channels: string[] = [];

  // 1. Meta WhatsApp Cloud API alert
  if (store.whatsappPhone?.trim()) {
    try {
      const waResult = await whatsapp.send({
        toPhone: store.whatsappPhone,
        templateName: WHATSAPP_TEMPLATES.newDelivery,
        templateLang: "en",
        bodyText: [
          `New Gumdrup Personal Shopper order for ${storeDisplay}!`,
          `Area: ${order.deliveryArea}, ${order.deliveryCity}`,
          `Concierge + delivery payout: ${payoutTotal} (+ 100% till spend)`,
          `Claim and view basket now: ${deliveriesUrl}`,
        ].join("\n"),
        templateParams: [
          storeDisplay,
          `${order.deliveryArea}, ${order.deliveryCity}`,
          payoutTotal,
          deliveriesUrl,
        ],
      });
      if (waResult.sent) {
        channels.push("whatsapp");
      }
    } catch {
      // Never block order settlement on external WhatsApp API errors.
    }
  }

  // 2. Email alert to store manager + staff emails
  const emailTargets = new Set<string>();
  if (store.managerEmail?.trim()) {
    emailTargets.add(store.managerEmail.trim().toLowerCase());
  }
  for (const staffEmail of store.staffEmails ?? []) {
    const cleaned = staffEmail.trim().toLowerCase();
    if (cleaned) emailTargets.add(cleaned);
  }

  let emailedAny = false;
  for (const recipientEmail of emailTargets) {
    try {
      const ok = await emailSender.sendEmail({
        to: recipientEmail,
        subject: `New Personal Shopper order (${order.deliveryArea}) · Gumdrup Partner`,
        text: [
          `A paid Personal Shopper & Delivery order is waiting in your Gumdrup Partner Portal for ${storeDisplay}.`,
          "",
          `Delivery area: ${order.deliveryArea}, ${order.deliveryCity}`,
          `Store concierge + delivery share: ${payoutTotal} (settled to your bank account by our payment partner, plus verified Care Pass till spend)`,
          "",
          `Open the Deliveries queue to claim this order: ${deliveriesUrl}`,
          "",
          "First store rep to claim unlocks the customer's phone, delivery address, and funded basket items.",
        ].join("\n"),
      });
      if (ok) emailedAny = true;
    } catch {
      // Continue notifying remaining staff even if one address fails.
    }
  }
  if (emailedAny) {
    channels.push("email");
  }

  if (orderId) {
    await repo.markAlertSent(orderId, channels, now);
  }

  return { dispatched: true, channels };
}

/**
 * Layer 3 (Escalation):
 * Finds paid Personal Shopper orders still unclaimed after 20 minutes and
 * escalates to the store manager (Meta WhatsApp + Email) and Root Admin (Email).
 */
export async function escalateUnclaimedDeliveries(
  deps: DeliveryAlertDeps = {},
): Promise<{ checkedCount: number; escalatedCount: number }> {
  const repo = deps.repo ?? createMongoDeliveryAlertsRepo();
  const whatsapp = deps.whatsapp ?? createMetaWhatsAppSender();
  const emailSender = deps.emailSender ?? createSmtpDeliveryEmailSender();
  const now = (deps.now ?? (() => new Date()))();
  const cutoff = new Date(now.getTime() - ESCALATION_THRESHOLD_MINUTES * 60 * 1000);

  const overdue = await repo.listUnclaimedForEscalation(cutoff);
  const deliveriesUrl = `${resolveStoreAppOrigin(deps.appOrigin)}/deliveries`;
  const roots = deps.rootAdminEmails ?? getRootAdminEmails();

  let escalatedCount = 0;
  for (const order of overdue) {
    const orderId = order._id ? order._id.toHexString() : "";
    if (!orderId) continue;

    const claimedEscalation = await repo.markEscalatedAtomically(orderId, now);
    if (!claimedEscalation) continue;

    const store = await repo.findPartnerStoreById(order.storeId);
    const storeDisplay = store
      ? formatStoreDisplayName(store.name, store.branchName)
      : order.storeName;
    const startedAt = order.dispatchedAt ?? order.createdAt;
    const waitingMins = Math.max(
      ESCALATION_THRESHOLD_MINUTES,
      Math.round((now.getTime() - startedAt.getTime()) / 60_000),
    );

    if (store?.whatsappPhone?.trim()) {
      try {
        await whatsapp.send({
          toPhone: store.whatsappPhone,
          templateName: WHATSAPP_TEMPLATES.newDelivery,
          templateLang: "en",
          bodyText: [
            `URGENT · Gumdrup Personal Shopper order unclaimed for ${waitingMins} mins at ${storeDisplay}.`,
            `Area: ${order.deliveryArea}, ${order.deliveryCity}`,
            `Please claim immediately: ${deliveriesUrl}`,
          ].join("\n"),
          templateParams: [
            storeDisplay,
            `${waitingMins} mins unclaimed (${order.deliveryArea})`,
            formatKobo(order.storeConciergeShareKobo + (order.dispatchDeliveryCostKobo ?? order.quotedDeliveryCostKobo)),
            deliveriesUrl,
          ],
        });
      } catch {
        // Best-effort escalation alert.
      }
    }

    const recipients = new Set<string>();
    if (store?.managerEmail?.trim()) {
      recipients.add(store.managerEmail.trim().toLowerCase());
    }
    for (const rootEmail of roots) {
      const cleaned = rootEmail.trim().toLowerCase();
      if (cleaned) recipients.add(cleaned);
    }

    for (const to of recipients) {
      try {
        await emailSender.sendEmail({
          to,
          subject: `Escalation: Unclaimed Personal Shopper order (${waitingMins}m) · ${storeDisplay}`,
          text: [
            `A paid Gumdrup Personal Shopper order at ${storeDisplay} has been waiting unclaimed for ${waitingMins} minutes.`,
            "",
            `Area: ${order.deliveryArea}, ${order.deliveryCity}`,
            `Order ref: ${order.paidOrderReference}`,
            `Claim queue: ${deliveriesUrl}`,
          ].join("\n"),
        });
      } catch {
        // Continue sending to remaining escalation contacts.
      }
    }

    escalatedCount += 1;
  }

  return { checkedCount: overdue.length, escalatedCount };
}
