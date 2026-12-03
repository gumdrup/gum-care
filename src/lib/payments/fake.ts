import crypto from "node:crypto";
import {
  assertValidSplitPayment,
  type BankOption,
  type HeaderReader,
  type InitializePaymentRequest,
  type InitializePaymentResult,
  type PaymentEvent,
  type PaymentProvider,
  type RefundRequest,
  type RefundResult,
  type WebhookVerification,
} from "./provider";

export const FAKE_SIGNATURE_HEADER = "x-fake-signature";
const DEFAULT_FAKE_SECRET = "fake-dev-webhook-secret";

export const FAKE_BANKS: BankOption[] = [
  { code: "044", name: "Access Bank" },
  { code: "058", name: "Guaranty Trust Bank" },
  { code: "057", name: "Zenith Bank" },
  { code: "033", name: "United Bank for Africa" },
];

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

export interface FakePaymentProvider extends PaymentProvider {
  /** Every payment initialised, so tests can assert the exact split sent. */
  readonly payments: InitializePaymentRequest[];
  readonly subaccounts: Array<{ bankCode: string; accountNumber: string; code: string }>;
  readonly refunds: RefundRequest[];
}

/**
 * Development and test provider. Signs and verifies webhooks with an HMAC so the real
 * flow is exercised, and enforces the same split invariants as the real adapter.
 */
export function createFakePaymentProvider(
  options: {
    secret?: string;
    baseUrl?: string;
    /** accountNumber -> resolved account name. Unknown numbers resolve to `defaultAccountName`. */
    accountNames?: Record<string, string>;
    defaultAccountName?: string;
  } = {},
): FakePaymentProvider {
  const secret = options.secret ?? getFakeWebhookSecret();
  const payments: InitializePaymentRequest[] = [];
  const subaccounts: FakePaymentProvider["subaccounts"] = [];
  const refunds: RefundRequest[] = [];

  return {
    name: "fake",
    payments,
    subaccounts,
    refunds,

    async listBanks() {
      return FAKE_BANKS;
    },

    async resolveAccount({ accountNumber }) {
      return {
        accountName:
          options.accountNames?.[accountNumber] ??
          options.defaultAccountName ??
          "Gumdrup Test Account",
      };
    },

    async createSubaccount({ bankCode, accountNumber }) {
      const existing = subaccounts.find(
        (s) => s.bankCode === bankCode && s.accountNumber === accountNumber,
      );
      if (existing) return { subaccountCode: existing.code, reused: true };
      const code = `RS_FAKE${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
      subaccounts.push({ bankCode, accountNumber, code });
      return { subaccountCode: code, reused: false };
    },

    async initializePayment(request): Promise<InitializePaymentResult> {
      assertValidSplitPayment(request);
      payments.push({ ...request, split: request.split ? { ...request.split } : null });
      const base = (options.baseUrl ?? new URL(request.returnUrl).origin).replace(/\/+$/, "");
      return {
        providerSessionId: `fake_session_${request.reference}`,
        checkoutUrl: `${base}/checkout/fake/${request.reference}`,
        appliedFeeBearer: request.feeBearer,
      };
    },

    async verifyWebhook(rawBody: string, headers: HeaderReader): Promise<WebhookVerification> {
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
      refunds.push({ ...request });
      return { providerRefundId: `fake_refund_${request.reference}_${request.amountKobo}` };
    },
  };
}
