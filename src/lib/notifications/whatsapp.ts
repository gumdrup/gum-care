/**
 * Meta WhatsApp Cloud API client (server-only, zero external dependencies).
 *
 * Uses Graph API `/{version}/{phoneNumberId}/messages`.
 * - Each call specifies its approved Meta `templateName` (from `WHATSAPP_TEMPLATES`)
 *   so multiple distinct templates (store alerts, self reminders, family/friend
 *   reminders) coexist cleanly without per-template env vars.
 * - When `templateName` is omitted, dispatches a standard text message.
 * - Gracefully no-ops when Meta credentials are unset so local dev/tests never crash.
 */

export const WHATSAPP_TEMPLATES = {
  // Stores
  newDelivery: "gumdrup_new_delivery",
  deliveryUnclaimed: "gumdrup_delivery_unclaimed",
  // Customers and givers
  ownerCycleReminder: "gumdrup_owner_cycle_reminder",
  giverCycleReminder: "gumdrup_giver_cycle_reminder",
  whatsappVerifyCode: "gumdrup_whatsapp_verify",
  basketReady: "gumdrup_basket_ready",
  deliverySpendApproval: "gumdrup_delivery_spend_approval",
} as const;

export type WhatsAppTemplateName =
  (typeof WHATSAPP_TEMPLATES)[keyof typeof WHATSAPP_TEMPLATES];

export interface MetaWhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
}

export interface WhatsAppTemplateButtonParam {
  index: number;
  subType: "url";
  text: string;
}

export interface WhatsAppAlertPayload {
  toPhone: string;
  /** Plain text body (used when templateName is omitted). */
  bodyText: string;
  /** Approved Meta template name for business-initiated messages. */
  templateName?: string | null;
  /** Template language code (defaults to "en"). */
  templateLang?: string;
  /** Ordered body variable strings passed when `templateName` is provided. */
  templateParams?: string[];
  /** Optional button parameters (e.g. Authentication "Copy code" URL button at index 0). */
  templateButtons?: WhatsAppTemplateButtonParam[];
}

export interface WhatsAppSendResult {
  sent: boolean;
  provider: "meta_cloud_api";
  messageId?: string;
  reason?: string;
  errorDetail?: string;
}

export interface WhatsAppSender {
  send(payload: WhatsAppAlertPayload): Promise<WhatsAppSendResult>;
}

/**
 * Converts Nigerian or international phone strings into Meta Cloud API's
 * digits-only E.164 recipient format (e.g. "+234 801 234 5678" -> "2348012345678",
 * "08012345678" -> "2348012345678").
 */
export function normalizeWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  if (digits.startsWith("00")) {
    return digits.slice(2);
  }
  return digits;
}

export function getMetaWhatsAppConfig(
  env: Record<string, string | undefined> = process.env,
): MetaWhatsAppConfig | null {
  const accessToken = env.META_WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = env.META_WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!accessToken || !phoneNumberId) return null;

  return {
    accessToken,
    phoneNumberId,
    apiVersion: env.META_WHATSAPP_API_VERSION?.trim() || "v21.0",
  };
}

export function buildWhatsAppChatLink(rawPhone: string, prefillText?: string): string | null {
  const digits = normalizeWhatsAppDigits(rawPhone);
  if (digits.length < 7) return null;
  if (!prefillText?.trim()) {
    return `https://wa.me/${digits}`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(prefillText.trim())}`;
}

export function createMetaWhatsAppSender(options?: {
  config?: MetaWhatsAppConfig | null;
  fetchImpl?: typeof fetch;
}): WhatsAppSender {
  return {
    async send(payload) {
      const config =
        options?.config !== undefined ? options.config : getMetaWhatsAppConfig();
      if (!config) {
        return {
          sent: false,
          provider: "meta_cloud_api",
          reason: "not_configured",
        };
      }

      const to = normalizeWhatsAppDigits(payload.toPhone);
      if (to.length < 7) {
        return {
          sent: false,
          provider: "meta_cloud_api",
          reason: "invalid_phone",
        };
      }

      const url = `https://graph.facebook.com/${encodeURIComponent(config.apiVersion)}/${encodeURIComponent(config.phoneNumberId)}/messages`;
      const templateName = payload.templateName?.trim() || null;
      const templateLang = payload.templateLang?.trim() || "en";

      const templateComponents: Array<Record<string, unknown>> = [];
      if (payload.templateParams && payload.templateParams.length > 0) {
        templateComponents.push({
          type: "body",
          parameters: payload.templateParams.map((text) => ({
            type: "text",
            text,
          })),
        });
      }
      if (payload.templateButtons && payload.templateButtons.length > 0) {
        for (const button of payload.templateButtons) {
          templateComponents.push({
            type: "button",
            sub_type: button.subType,
            index: String(button.index),
            parameters: [{ type: "text", text: button.text }],
          });
        }
      }

      const requestBody = templateName
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to,
            type: "template",
            template: {
              name: templateName,
              language: { code: templateLang },
              ...(templateComponents.length > 0
                ? { components: templateComponents }
                : {}),
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to,
            type: "text",
            text: {
              preview_url: true,
              body: payload.bodyText,
            },
          };

      const fetchFn = options?.fetchImpl ?? fetch;
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: {
            message?: string;
            type?: string;
            code?: number;
            error_subcode?: number;
            error_user_msg?: string;
            error_data?: { details?: string };
            fbtrace_id?: string;
          };
        } | null;
        const metaErr = errBody?.error;
        // Everything Meta gives back, so a failure can be traced: code and sub-code, its
        // message and details, and the trace id Meta support asks for.
        const detailParts = [
          metaErr?.code ? `#${metaErr.code}${metaErr.error_subcode ? `/${metaErr.error_subcode}` : ""}` : null,
          metaErr?.type ?? null,
          metaErr?.message ?? null,
          metaErr?.error_user_msg ?? null,
          metaErr?.error_data?.details ?? null,
          metaErr?.fbtrace_id ? `trace ${metaErr.fbtrace_id}` : null,
          `HTTP ${response.status}`,
        ].filter(Boolean);
        return {
          sent: false,
          provider: "meta_cloud_api",
          reason: `http_${response.status}`,
          errorDetail:
            detailParts.length > 0
              ? detailParts.join(" — ")
              : `HTTP ${response.status}`,
        };
      }

      const data = (await response.json().catch(() => null)) as
        | { messages?: Array<{ id?: string }> }
        | null;
      return {
        sent: true,
        provider: "meta_cloud_api",
        messageId: data?.messages?.[0]?.id,
      };
    },
  };
}
