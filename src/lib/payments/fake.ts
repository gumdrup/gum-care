import crypto from "node:crypto";
import type {
  CheckoutRequest,
  CheckoutSession,
  HeaderReader,
  PaymentEvent,
  PaymentProvider,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from "./provider";

export const FAKE_SIGNATURE_HEADER = "x-fake-signature";
const DEFAULT_FAKE_SECRET = "fake-dev-webhook-secret";

export function getFakeWebhookSecret(): string {
  return process.env.FAKE_PAYMENT_WEBHOOK_SECRET?.trim() || DEFAULT_FAKE_SECRET;
}

export function signFakeBody(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function signFakeEvent(
  event: PaymentEvent,
  secret = getFakeWebhookSecret(),
): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: signFakeBody(body, secret) };
}

function isPaymentEvent(value: unknown): value is PaymentEvent {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.eventId === "string" &&
    (v.type === "payment.succeeded" || v.type === "payment.failed") &&
    typeof v.reference === "string" &&
    typeof v.amountKobo === "number" &&
    Number.isInteger(v.amountKobo) &&
    (v.providerPaymentId === null || typeof v.providerPaymentId === "string")
  );
}

/** Development-only provider. Signs and verifies webhooks with an HMAC so the real flow is exercised. */
export function createFakePaymentProvider(options: {
  secret?: string;
  baseUrl?: string;
} = {}): PaymentProvider {
  const secret = options.secret ?? getFakeWebhookSecret();

  return {
    name: "fake",

    async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
      const base = (options.baseUrl ?? new URL(request.returnUrl).origin).replace(/\/+$/, "");
      return {
        providerSessionId: `fake_session_${request.reference}`,
        checkoutUrl: `${base}/checkout/fake/${request.reference}`,
      };
    },

    verifyWebhook(rawBody: string, headers: HeaderReader): WebhookVerification {
      const provided = headers.get(FAKE_SIGNATURE_HEADER);
      if (!provided) return { ok: false, reason: "Missing signature." };

      const expected = signFakeBody(rawBody, secret);
      const a = Buffer.from(provided, "utf8");
      const b = Buffer.from(expected, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { ok: false, reason: "Invalid signature." };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: "Malformed body." };
      }
      if (!isPaymentEvent(parsed)) {
        return { ok: false, reason: "Unrecognised event shape." };
      }
      return { ok: true, event: parsed };
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      return { providerRefundId: `fake_refund_${request.reference}_${request.amountKobo}` };
    },
  };
}
