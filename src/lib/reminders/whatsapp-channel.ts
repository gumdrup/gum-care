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
}

export interface SelfBuyReminderWhatsAppPayload {
  toPhone: string;
  ownerDisplayName: string;
  giftingCutoffDate: string;
  unpaidItemCount: number;
  selfBuyUrl: string;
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
 * - `gumdrup_giver_cycle_reminder` (4 body variables):
 *     {{1}} = recipientDisplayName
 *     {{2}} = giftingCutoffDate (e.g. "22 Nov 2026")
 *     {{3}} = streak or cycle context line
 *     {{4}} = fillBasketUrl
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
      const streakLine =
        payload.streakMessage?.trim() ||
        `${payload.recipientDisplayName}'s care basket is open for this cycle`;

      const bodyText = [
        `Hi! ${payload.recipientDisplayName}'s Gumdrup care basket is open (gifting closes ${cutoffLabel}).`,
        streakLine,
        `Tap to fill her basket: ${payload.fillBasketUrl}`,
      ].join("\n\n");

      return sender.send({
        toPhone: payload.toPhone,
        bodyText,
        templateName: WHATSAPP_TEMPLATES.giverCycleReminder,
        templateParams: [
          payload.recipientDisplayName,
          cutoffLabel,
          streakLine,
          payload.fillBasketUrl,
        ],
      });
    },

    async sendSelfBuyReminder(payload) {
      const cutoffLabel = formatReadableDate(payload.giftingCutoffDate);
      const itemLabel =
        payload.unpaidItemCount === 1
          ? "1 item"
          : `${payload.unpaidItemCount} items`;

      const bodyText = [
        `Hi ${payload.ownerDisplayName}, your Gumdrup care basket still has ${itemLabel} uncovered before ${cutoffLabel}.`,
        `Set aside Care Credits for yourself anytime (never auto-charged): ${payload.selfBuyUrl}`,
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
      });
    },
  };
}
