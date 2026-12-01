import {
  createMetaWhatsAppSender,
  getMetaWhatsAppConfig,
  WHATSAPP_TEMPLATES,
  type WhatsAppSendResult,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";

export interface GiverReminderWhatsAppPayload {
  toPhone: string;
  recipientDisplayName: string;
  giftingCutoffDate: string;
  streakMessage: string | null;
  fillBasketUrl: string;
  /** Signed cancel token: the "Stop reminders" button opens /reminders/cancel?token=… */
  cancelToken: string;
}

export interface SelfBuyReminderWhatsAppPayload {
  toPhone: string;
  ownerDisplayName: string;
  giftingCutoffDate: string;
  unpaidItemCount: number;
  selfBuyUrl: string;
  /** Signed cancel token for the "Stop reminders" button. */
  cancelToken: string;
}

export interface WhatsAppReminderChannel {
  readonly name: "whatsapp";
  isConfigured(): boolean;
  sendGiverReminder(
    payload: GiverReminderWhatsAppPayload,
  ): Promise<WhatsAppSendResult>;
  sendSelfBuyReminder(
    payload: SelfBuyReminderWhatsAppPayload,
  ): Promise<WhatsAppSendResult>;
}

function formatReadableDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

/**
 * Meta WhatsApp Cloud API channel for cycle reminders (Phase Delta).
 *
 * Uses two code-registered templates from `WHATSAPP_TEMPLATES`:
 * Both reminders also send a "Stop reminders" URL button (index 0) whose parameter is the
 * signed cancel token (see docs/WHATSAPP_TEMPLATES.md).
 *
 * - `gumdrup_giver_cycle_reminder` (3 body variables, Utility wording):
 *     {{1}} = recipientDisplayName
 *     {{2}} = giftingCutoffDate (e.g. "22 Nov 2026")
 *     {{3}} = fillBasketUrl
 *
 * - `gumdrup_owner_cycle_reminder` (4 body variables):
 *     {{1}} = ownerDisplayName
 *     {{2}} = uncovered items count label (e.g. "2 items")
 *     {{3}} = giftingCutoffDate (e.g. "22 Nov 2026")
 *     {{4}} = selfBuyUrl
 */
export function createWhatsAppReminderChannel(options?: {
  sender?: WhatsAppSender;
  configured?: boolean;
}): WhatsAppReminderChannel {
  const sender = options?.sender ?? createMetaWhatsAppSender();

  return {
    name: "whatsapp",

    isConfigured() {
      if (typeof options?.configured === "boolean") {
        return options.configured;
      }
      if (options?.sender) {
        return true;
      }
      return getMetaWhatsAppConfig() !== null;
    },

    async sendGiverReminder(payload) {
      const cutoffLabel = formatReadableDate(payload.giftingCutoffDate);
      // Utility wording: the reminder they asked for, stated as facts. No streak or
      // "cover her basket" nudge, which Meta classes as Marketing (the email keeps the streak).
      const bodyText = [
        `Hi, this is the reminder you asked for when you gifted ${payload.recipientDisplayName} on Gumdrup. Her basket for her next restock is open until ${cutoffLabel}.`,
        `View her basket at ${payload.fillBasketUrl} before gifting closes.`,
      ].join("\n\n");

      return sender.send({
        toPhone: payload.toPhone,
        bodyText,
        templateName: WHATSAPP_TEMPLATES.giverCycleReminder,
        templateParams: [payload.recipientDisplayName, cutoffLabel, payload.fillBasketUrl],
        // "Stop reminders" URL button: base https://gumdrup.com/reminders/cancel?token={{1}}
        templateButtons: [{ index: 0, subType: "url", text: payload.cancelToken }],
      });
    },

    async sendSelfBuyReminder(payload) {
      const cutoffLabel = formatReadableDate(payload.giftingCutoffDate);
      const itemLabel =
        payload.unpaidItemCount === 1
          ? "1 item"
          : `${payload.unpaidItemCount} items`;

      // Utility wording: the reminder she turned on, stated as facts, no call to pay.
      const bodyText = [
        `Hi ${payload.ownerDisplayName}, this is the reminder you turned on. Your Gumdrup basket has ${itemLabel} uncovered, and gifting closes on ${cutoffLabel}.`,
        `Review your basket at ${payload.selfBuyUrl} before gifting closes.`,
      ].join("\n\n");

      return sender.send({
        toPhone: payload.toPhone,
        bodyText,
        templateName: WHATSAPP_TEMPLATES.ownerCycleReminder,
        templateParams: [
          payload.ownerDisplayName,
          itemLabel,
          cutoffLabel,
          payload.selfBuyUrl,
        ],
        // "Stop reminders" URL button: base https://gumdrup.com/reminders/cancel?token={{1}}
        templateButtons: [{ index: 0, subType: "url", text: payload.cancelToken }],
      });
    },
  };
}
