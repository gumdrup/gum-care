import {
  ProviderNotConfirmedError,
  type CheckoutRequest,
  type CheckoutSession,
  type HeaderReader,
  type PaymentProvider,
  type RefundRequest,
  type RefundResult,
  type WebhookVerification,
} from "./provider";

/**
 * bachs.io adapter. DELIBERATELY NOT IMPLEMENTED YET.
 *
 * What the public documentation summary confirms: hosted checkout, an `X-Bachs-Signature`
 * webhook header, `checkout.completed` / `refund.*` events, and `POST /v1/refunds`
 * (Bearer auth, base `https://api.bachs.io/v1`, sandbox `https://sandbox-api.bachs.io/v1`).
 *
 * What is still unconfirmed, and must come from the real docs before this adapter is written:
 *  1. The exact endpoint and request body that creates a checkout session, and its response
 *     (where the hosted checkout URL is, how our `reference` is attached, how `email` is passed).
 *  2. The signature algorithm behind `X-Bachs-Signature` (HMAC-SHA256? hex or base64? any
 *     timestamp prefix?) and which secret signs it.
 *  3. The payload of `checkout.completed` / `collection.succeeded` (amount unit and type:
 *     the refund example uses decimal strings like "10.00", so naira vs kobo must be confirmed).
 *  4. How a payment's `charge_id` maps back to our `reference` for refunds.
 *
 * Until then every method fails closed. The webhook verifier rejects everything, so a forged
 * request can never mark an order as paid.
 */
const MESSAGE =
  "The bachs.io adapter is not implemented: checkout-session, webhook-signature and payload details are unconfirmed. Use PAYMENT_PROVIDER=fake in development.";

export function createBachsPaymentProvider(): PaymentProvider {
  return {
    name: "bachs",

    async createCheckout(_request: CheckoutRequest): Promise<CheckoutSession> {
      throw new ProviderNotConfirmedError(MESSAGE);
    },

    verifyWebhook(_rawBody: string, _headers: HeaderReader): WebhookVerification {
      return { ok: false, reason: MESSAGE };
    },

    async refund(_request: RefundRequest): Promise<RefundResult> {
      throw new ProviderNotConfirmedError(MESSAGE);
    },
  };
}
