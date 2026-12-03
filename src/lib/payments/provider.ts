import type { FeeBearer } from "@/lib/db/collections";

/**
 * Every gift payment is a split: `split.storeShareKobo` goes to the store's subaccount
 * and the remainder (service charge + Gumdrup's concierge share) stays in the main account.
 * There is deliberately no way to start a payment without a split.
 */
export interface PaymentSplit {
  subaccountCode: string;
  storeShareKobo: number;
}

export interface InitializePaymentRequest {
  /** Our unique payment reference. Also the idempotency key for webhooks. */
  reference: string;
  amountKobo: number;
  /** Required by the payment provider; the receipt goes here. */
  email: string;
  /** Null only for Gumdrup's own internal store (100% settles directly into Gumdrup's main account). */
  split: PaymentSplit | null;
  feeBearer: FeeBearer;
  description: string;
  /** Where the provider sends the payer after paying. */
  returnUrl: string;
  metadata: Record<string, string>;
}

export interface InitializePaymentResult {
  providerSessionId: string;
  checkoutUrl: string;
  /** The fee bearer actually applied. Differs from the request when the provider has no such field. */
  appliedFeeBearer: FeeBearer;
}

export type PaymentEventType = "payment.succeeded" | "payment.failed";

/**
 * What the provider reports about the split. "unknown" means the provider data did not
 * positively show the store's subaccount receiving its share; callers treat it as not applied.
 */
export interface PaymentSplitResult {
  status: "applied" | "not_applied" | "unknown";
  subaccountCode?: string | null;
  /** Amount the store's subaccount received (integer kobo), when reported. */
  storeAmountKobo?: number;
}

/** Provider-agnostic webhook event. Each provider adapter normalises into this. */
export interface PaymentEvent {
  eventId: string;
  type: PaymentEventType;
  reference: string;
  amountKobo: number;
  /** The provider's own transaction id (used for refunds and reconciliation). */
  providerPaymentId: string | null;
  /** Processor fee reported by the provider (integer kobo). */
  processorChargeKobo?: number;
  /** Split outcome as verified with the provider (success events only). */
  split?: PaymentSplitResult;
}

export type WebhookVerification =
  | { ok: true; event: PaymentEvent; ignored?: false }
  | { ok: true; ignored: true; reason: string }
  | { ok: false; reason: string };

export interface RefundRequest {
  reference: string;
  providerPaymentId: string;
  amountKobo: number;
}

export interface RefundResult {
  providerRefundId: string;
}

export interface HeaderReader {
  get(name: string): string | null;
}

export interface BankOption {
  code: string;
  name: string;
}

export interface PaymentProvider {
  readonly name: string;
  listBanks(): Promise<BankOption[]>;
  resolveAccount(params: { bankCode: string; accountNumber: string }): Promise<{ accountName: string }>;
  /**
   * Creates a settlement subaccount. If the bank account already has one, returns the
   * existing code with `reused: true` instead of failing.
   */
  createSubaccount(params: {
    businessName: string;
    bankCode: string;
    accountNumber: string;
    businessMobile: string;
    businessEmail: string;
  }): Promise<{ subaccountCode: string; reused: boolean }>;
  initializePayment(request: InitializePaymentRequest): Promise<InitializePaymentResult>;
  /** Must verify authenticity against the RAW body before trusting anything in it. */
  verifyWebhook(rawBody: string, headers: HeaderReader): Promise<WebhookVerification>;
  refund(request: RefundRequest): Promise<RefundResult>;
}

/** Thrown when a provider is not configured (missing keys). Payments fail closed. */
export class ProviderNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotConfiguredError";
  }
}

/** A provider API call failed. `message` is safe to log; it never contains secrets. */
export class ProviderRequestError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "ProviderRequestError";
    this.status = status;
  }
}

/** Shared guard every adapter runs before talking to its provider. */
export function assertValidSplitPayment(request: InitializePaymentRequest): void {
  const { amountKobo, split } = request;
  if (!Number.isInteger(amountKobo) || amountKobo <= 0) {
    throw new RangeError("Payment amount must be a positive integer number of kobo.");
  }
  if (split === null) {
    // Internal store settling directly into Gumdrup's main provider account (no subaccount split).
    return;
  }
  if (!split || !split.subaccountCode.trim()) {
    throw new RangeError("Every payment must carry a store subaccount split.");
  }
  if (!Number.isInteger(split.storeShareKobo) || split.storeShareKobo <= 0) {
    throw new RangeError("Store share must be a positive integer number of kobo.");
  }
  if (split.storeShareKobo > amountKobo) {
    throw new RangeError("Store share cannot exceed the payment amount.");
  }
}
