import nodemailer from "nodemailer";
import { getSmtpConfig } from "@/lib/env";

export interface GiverReminderEmailPayload {
  recipientEmail: string;
  recipientDisplayName: string;
  shipDate: string;
  giftingCutoffDate: string;
  streakMessage: string | null;
  fillBasketUrl: string;
  cancelUrl: string;
}

export interface SelfBuyReminderEmailPayload {
  recipientEmail: string;
  ownerDisplayName: string;
  shipDate: string;
  giftingCutoffDate: string;
  unpaidItemCount: number;
  selfBuyUrl: string;
  cancelUrl: string;
}

/**
 * Channel interface for scheduled reminders (SMTP email now; other channels later).
 */
export interface ReminderChannel {
  readonly name: string;
  sendGiverReminder(payload: GiverReminderEmailPayload): Promise<void>;
  sendSelfBuyReminder(payload: SelfBuyReminderEmailPayload): Promise<void>;
}

export function createSmtpReminderChannel(): ReminderChannel {
  return {
    name: "email",

    async sendGiverReminder(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);

      const subject = `${payload.recipientDisplayName}'s care basket is open · Gumdrup`;
      const text = [
        `Hi,`,
        "",
        `${payload.recipientDisplayName}'s Gumdrup care basket is open for this cycle (gifting closes ${payload.giftingCutoffDate}).`,
        ...(payload.streakMessage ? ["", payload.streakMessage + "."] : []),
        "",
        `Fill her basket with the items you gave last time:`,
        payload.fillBasketUrl,
        "",
        `No longer want these reminders? Cancel reminders here:`,
        payload.cancelUrl,
      ].join("\n");

      const html = `
        <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 520px; margin: 0 auto; color: #3b1230; background: #fff7f8; padding: 28px; border-radius: 18px;">
          <p style="margin: 0 0 12px; font-weight: 500; color: #b8205f;">Gumdrup</p>
          <h1 style="margin: 0 0 12px; font-size: 22px; color: #3b1230;">${payload.recipientDisplayName}&apos;s care basket is open</h1>
          <p style="margin: 0 0 14px; line-height: 1.5; color: #7a5a68;">
            Gifting for this cycle closes on <strong style="color: #3b1230;">${payload.giftingCutoffDate}</strong>. 100% of your gift goes straight into her Care Credits.
          </p>
          ${payload.streakMessage ? `<p style="margin: 0 0 16px; padding: 10px 14px; background: #e3f0e3; color: #2f6b4f; border-radius: 12px; font-weight: 500;">${payload.streakMessage}</p>` : ""}
          <p style="margin: 0 0 18px;">
            <a href="${payload.fillBasketUrl}" style="display: inline-block; background: #ff77b3; color: #fff7f8; text-decoration: none; font-weight: 500; padding: 12px 22px; border-radius: 18px;">
              Fill basket
            </a>
          </p>
          <p style="margin: 0; font-size: 13px; color: #7a5a68;">
            <a href="${payload.cancelUrl}" style="color: #b8205f;">Cancel reminders</a>
          </p>
        </div>
      `;

      await transporter.sendMail({
        from: smtp.from,
        to: payload.recipientEmail,
        subject,
        text,
        html,
      });
    },

    async sendSelfBuyReminder(payload) {
      const smtp = getSmtpConfig();
      const transporter = nodemailer.createTransport(smtp.url);

      const itemLabel =
        payload.unpaidItemCount === 1
          ? "1 item left"
          : `${payload.unpaidItemCount} items left`;

      const subject = `Your Gumdrup care basket is waiting (${itemLabel})`;
      const text = [
        `Hi ${payload.ownerDisplayName},`,
        "",
        `Your Gumdrup care basket still has ${itemLabel} uncovered before gifting closes on ${payload.giftingCutoffDate}.`,
        "If you'd like to set aside Care Credits yourself, open your link below — nothing is ever charged automatically.",
        "",
        `Set aside for myself:`,
        payload.selfBuyUrl,
        "",
        `Cancel reminders:`,
        payload.cancelUrl,
      ].join("\n");

      const html = `
        <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 520px; margin: 0 auto; color: #3b1230; background: #fff7f8; padding: 28px; border-radius: 18px;">
          <p style="margin: 0 0 12px; font-weight: 500; color: #b8205f;">Gumdrup</p>
          <h1 style="margin: 0 0 12px; font-size: 22px; color: #3b1230;">Your care basket is waiting</h1>
          <p style="margin: 0 0 14px; line-height: 1.5; color: #7a5a68;">
            You have <strong style="color: #3b1230;">${itemLabel}</strong> still open before <strong style="color: #3b1230;">${payload.giftingCutoffDate}</strong>. You can set aside Care Credits yourself anytime — nothing is ever charged automatically.
          </p>
          <p style="margin: 0 0 18px;">
            <a href="${payload.selfBuyUrl}" style="display: inline-block; background: #ff77b3; color: #fff7f8; text-decoration: none; font-weight: 500; padding: 12px 22px; border-radius: 18px;">
              Review &amp; set aside Care Credits
            </a>
          </p>
          <p style="margin: 0; font-size: 13px; color: #7a5a68;">
            <a href="${payload.cancelUrl}" style="color: #b8205f;">Cancel reminders</a>
          </p>
        </div>
      `;

      await transporter.sendMail({
        from: smtp.from,
        to: payload.recipientEmail,
        subject,
        text,
        html,
      });
    },
  };
}
