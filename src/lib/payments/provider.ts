export interface CheckoutRequest {
  /** Our unique payment reference. Also the idempotency key for webhooks. */
  reference: string;
  amountKobo: number;
  currency: "NGN";
  /** Required by the payment provider; the receipt goes here. */
  email: string;
  description: string;
  /** Where the provider sends the giver after paying. */
  returnUrl: string;
  metadata: Record<string, string>;
}

export interface CheckoutSession {
  providerSessionId: string;
  checkoutUrl: string;
}

export type PaymentEventType = "payment.succeeded" | "payment.failed";

/** Provider-agnostic webhook event. Each provider adapter normalises into this. */
export interface PaymentEvent {
  eventId: string;
  type: PaymentEventType;
  reference: string;
  amountKobo: number;
  providerPaymentId: string | null;
  /** Optional processor/gateway fee reported by the payment provider (integer kobo). */
  processorChargeKobo?: number;
  /** Optional net settlement amount reported by the payment provider (integer kobo). */
  netSettledKobo?: number;
}

export type WebhookVerification =
  | { ok: true; event: PaymentEvent; ignored?: false }
  | { ok: true; ignored: true; reason: string }
  | { ok: false; reason: string };

export interface RefundRequest {
  reference: string;
  providerPaymentId: string | null;
  amountKobo: number;
  reason: string;
}

export interface RefundResult {
  providerRefundId: string;
}

export interface HeaderReader {
  get(name: string): string | null;
}

export interface PaymentProvider {
  readonly name: string;
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  /** Must verify the signature against the RAW body before trusting anything in it. */
  verifyWebhook(rawBody: string, headers: HeaderReader): WebhookVerification;
  refund(request: RefundRequest): Promise<RefundResult>;
}

/** Thrown by an adapter whose outside API has not been confirmed. We never guess an API. */
export class ProviderNotConfirmedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotConfirmedError";
  }
}
