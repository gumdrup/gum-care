import nodemailer from "nodemailer";
import { getSmtpConfig } from "@/lib/env";

/**
 * Strictly non-sensitive open-package alert payload.
 * Never includes delivery address, recipient name, phone, or cycle dates.
 */
export interface OpenPackageAlertPayload {
  packageId: string;
  city: string;
  itemCount: number;
  claimUrl: string;
  recipientEmail: string;
  recipientRole: "root" | "location_admin";
}

export interface CityOpenedWaitlistPayload {
  city: string;
  recipientEmail: string;
  startUrl: string;
}

/** Store invite and setup reminders. Contains only the store name and the sign-in link. */
export interface StoreSetupEmailPayload {
  kind: "invite" | "first_reminder" | "second_reminder";
  recipientEmail: string;
  storeName: string;
  signInUrl: string;
}

/** To her, once per product: the store says it cannot source an item she was gifted. */
export interface CannotSourceEmailPayload {
  recipientEmail: string;
  firstName: string;
  productName: string;
  storeName: string;
  basketUrl: string;
}

/** Daily Purchases digest to a store. Product names, quantities and dates only: never giver names. */
export interface StorePurchasesDigestPayload {
  recipientEmail: string;
  storeName: string;
  /** Products first paid for since the last digest. */
  newPurchases: Array<{ productName: string; quantity: number }>;
  /** Open purchases with the nearest expected dates (YYYY-MM-DD). */
  nearest: Array<{ productName: string; quantity: number; expectedDate: string; past: boolean }>;
  purchasesUrl: string;
}

/**
 * Channel abstraction for operational notifications (email now, WhatsApp for admins later).
 */
export interface NotificationChannel {
  readonly name: string;
  sendOpenPackageAlert(payload: OpenPackageAlertPayload): Promise<void>;
  sendCityOpenedEmail?(payload: CityOpenedWaitlistPayload): Promise<void>;
  sendStoreSetupEmail?(payload: StoreSetupEmailPayload): Promise<void>;
  sendCannotSourceEmail?(payload: CannotSourceEmailPayload): Promise<void>;
  sendStorePurchasesDigest?(payload: StorePurchasesDigestPayload): Promise<void>;
}

export function cannotSourceEmailCopy(payload: CannotSourceEmailPayload): { subject: string; text: string } {
  return {
    subject: `${payload.storeName} can't get ${payload.productName} right now`,
    text: [
      `Hi ${payload.firstName},`,
      "",
      `${payload.storeName} has told us they can't source ${payload.productName} before your restock day.`,
      "Your credit is safe: it is held in naira at the store, so you can swap this item for something else they stock, or spend the credit on anything in store.",
      "",
      `Swap it on your basket: ${payload.basketUrl}`,
    ].join("\n"),
  };
}

export function storePurchasesDigestCopy(payload: StorePurchasesDigestPayload): { subject: string; text: string } {
  const lines = [`Paid-for items at ${payload.storeName} on Gumdrup.`, ""];
  if (payload.newPurchases.length > 0) {
    lines.push("New since yesterday:");
    for (const p of payload.newPurchases) lines.push(`  ${p.quantity} × ${p.productName}`);
    lines.push("");
  }
  if (payload.nearest.length > 0) {
    lines.push("Coming up (expected dates are estimates; she may come earlier or later):");
    for (const p of payload.nearest) {
      lines.push(`  ${p.expectedDate}${p.past ? " (past)" : ""}: ${p.quantity} × ${p.productName}`);
    }
    lines.push("");
  }
  lines.push(`Open Purchases: ${payload.purchasesUrl}`);
  return { subject: `Gumdrup purchases for ${payload.storeName}`, text: lines.join("\n") };
}

function storeSetupEmailCopy(payload: StoreSetupEmailPayload): { subject: string; text: string } {
  const intro =
    payload.kind === "invite"
      ? `${payload.storeName} has been invited to sell on Gumdrup.`
      : payload.kind === "first_reminder"
        ? `A reminder: ${payload.storeName} has not finished setting up on Gumdrup yet.`
        : `Last reminder: ${payload.storeName} still needs to finish setting up on Gumdrup.`;
  return {
    subject:
      payload.kind === "invite"
        ? `Set up ${payload.storeName} on Gumdrup`
        : `Finish setting up ${payload.storeName} on Gumdrup`,
    text: [
      intro,
      "",
      "Sign in with this email address, then add your beauty store address and the bank account our payment partner should settle your gifts to.",
      "",
      `Sign in: ${payload.signInUrl}`,
    ].join("\n"),
  };
}

export function createSmtpNotificationChannel(): NotificationChannel {
  return {
    name: "email",

    async sendOpenPackageAlert(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);
      const itemLabel = payload.itemCount === 1 ? "1 item" : `${payload.itemCount} items`;

      const subject = `New open package in ${payload.city} (${itemLabel}) · Gumdrup`;
      const text = [
        `A new Gumdrup care package is ready to claim in ${payload.city}.`,
        `Items: ${itemLabel}`,
        "",
        `Open package to claim: ${payload.claimUrl}`,
        "",
        "Sign in with Google to claim this package. First admin to claim wins.",
      ].join("\n");

      await transporter.sendMail({
        from: smtp.from,
        to: payload.recipientEmail,
        subject,
        text,
      });
    },

    async sendStoreSetupEmail(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);
      const { subject, text } = storeSetupEmailCopy(payload);
      await transporter.sendMail({ from: smtp.from, to: payload.recipientEmail, subject, text });
    },

    async sendCannotSourceEmail(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);
      const { subject, text } = cannotSourceEmailCopy(payload);
      await transporter.sendMail({ from: smtp.from, to: payload.recipientEmail, subject, text });
    },

    async sendStorePurchasesDigest(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);
      const { subject, text } = storePurchasesDigestCopy(payload);
      await transporter.sendMail({ from: smtp.from, to: payload.recipientEmail, subject, text });
    },

    async sendCityOpenedEmail(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);

      const subject = `Gumdrup is now live in ${payload.city}`;
      const text = [
        `Good news — partner beauty stores on Gumdrup are now live in ${payload.city}.`,
        "",
        `Build your monthly basket here: ${payload.startUrl}`,
        "",
        "Thank you for waiting with us.",
      ].join("\n");

      await transporter.sendMail({
        from: smtp.from,
        to: payload.recipientEmail,
        subject,
        text,
      });
    },
  };
}
