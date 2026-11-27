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

/**
 * Channel abstraction for operational notifications (email now, WhatsApp for admins later).
 */
export interface NotificationChannel {
  readonly name: string;
  sendOpenPackageAlert(payload: OpenPackageAlertPayload): Promise<void>;
  sendCityOpenedEmail?(payload: CityOpenedWaitlistPayload): Promise<void>;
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

    async sendCityOpenedEmail(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);

      const subject = `Gumdrup is now open in ${payload.city}`;
      const text = [
        `Good news — Gumdrup now delivers in ${payload.city}.`,
        "",
        `Create your care list here: ${payload.startUrl}`,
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
