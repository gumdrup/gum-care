import crypto from "node:crypto";
import { buildSafeLogRecord } from "@/lib/observability/telemetry";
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

export const BACHS_SIGNATURE_HEADER = "x-bachs-signature";
export const BACHS_SIGNATURE_V2_HEADER = "x-bachs-signature-v2";
export const BACHS_TIMESTAMP_HEADER = "x-bachs-timestamp";

const DEFAULT_LIVE_BASE_URL = "https://api.bachs.io";
const DEFAULT_SANDBOX_BASE_URL = "https://sandbox-api.bachs.io";
const DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS = 300; // 5 minutes

export interface BachsProviderOptions {
  apiKey?: string;
  webhookSecret?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
  maxTimestampSkewSeconds?: number;
}

/**
 * Formats integer kobo into Bachs' decimal major-unit string (e.g. 150050 -> "1500.50").
 * Uses integer arithmetic only to avoid floating-point drift.
 */
export function koboToBachsAmount(amountKobo: number): string {
  if (!Number.isInteger(amountKobo) || amountKobo < 0) {
    throw new RangeError("Amount must be a non-negative integer number of kobo.");
  }
  const major = Math.floor(amountKobo / 100);
  const minor = amountKobo % 100;
  return `${major}.${String(minor).padStart(2, "0")}`;
}

/**
 * Parses a Bachs decimal amount string (e.g. "15000.00", "15000.5", "15000")
 * into exact integer kobo. Returns null if malformed.
 */
export function parseBachsAmountToKobo(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw * 100);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minorStr = (match[2] ?? "").padEnd(2, "0");
  const minor = Number(minorStr);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) return null;
  return major * 100 + minor;
}

/** Computes Bachs' webhook HMAC-SHA256 hex digest over `{timestamp}.{rawBody}`. */
export function signBachsWebhookBody(
  rawBody: string,
  timestampSeconds: string | number,
  secret: string,
): string {
  const payload = `${String(timestampSeconds)}.${rawBody}`;
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

function resolveBaseUrl(apiKey: string, explicitBaseUrl?: string): string {
  const configured = explicitBaseUrl?.trim() || process.env.BACHS_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "").replace(/\/v1$/, "");
  }
  return apiKey.startsWith("sk_sandbox_")
    ? DEFAULT_SANDBOX_BASE_URL
    : DEFAULT_LIVE_BASE_URL;
}

function extractSignatureAndTimestamp(headers: HeaderReader): {
  timestamp: string;
  signature: string;
} | null {
  const directSig = headers.get(BACHS_SIGNATURE_HEADER)?.trim();
  const directTs = headers.get(BACHS_TIMESTAMP_HEADER)?.trim();
  if (directSig && directTs) {
    return { timestamp: directTs, signature: directSig };
  }

  const v2 = headers.get(BACHS_SIGNATURE_V2_HEADER)?.trim();
  if (v2) {
    let timestamp = "";
    let signature = "";
    for (const part of v2.split(",")) {
      const [key, value] = part.trim().split("=", 2);
      if (key === "t" && value) timestamp = value.trim();
      if (key === "v1" && value) signature = value.trim();
    }
    if (timestamp && signature) {
      return { timestamp, signature };
    }
  }

  return null;
}

function timingSafeHexEqual(provided: string, expected: string): boolean {
  const normalizedProvided = provided.trim().toLowerCase();
  const normalizedExpected = expected.trim().toLowerCase();
  const a = Buffer.from(normalizedProvided, "utf8");
  const b = Buffer.from(normalizedExpected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

/**
 * Real bachs.io payment provider adapter supporting both Sandbox (`https://sandbox-api.bachs.io`)
 * and Live (`https://api.bachs.io`).
 *
 * Fails closed whenever `BACHS_API_KEY` or `BACHS_WEBHOOK_SECRET` is not configured.
 */
export function createBachsPaymentProvider(
  options: BachsProviderOptions = {},
): PaymentProvider {
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.now ?? (() => new Date());
  const maxSkewSeconds =
    options.maxTimestampSkewSeconds ?? DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS;

  function resolveApiKey(): string {
    const key = options.apiKey?.trim() || process.env.BACHS_API_KEY?.trim();
    if (!key) {
      throw new ProviderNotConfirmedError(
        "Bachs API key is not configured. Set BACHS_API_KEY in your environment.",
      );
    }
    return key;
  }

  function resolveWebhookSecret(): string | null {
    return (
      options.webhookSecret?.trim() ||
      process.env.BACHS_WEBHOOK_SECRET?.trim() ||
      null
    );
  }

  return {
    name: "bachs",

    async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
      const apiKey = resolveApiKey();
      const baseUrl = resolveBaseUrl(apiKey, options.baseUrl);

      const response = await fetchFn(`${baseUrl}/v1/checkout-sessions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": request.reference,
        },
        body: JSON.stringify({
          pricing: {
            amount: koboToBachsAmount(request.amountKobo),
            currency: request.currency,
          },
          customer: {
            email: request.email,
          },
          metadata: {
            ...request.metadata,
            reference: request.reference,
            description: request.description,
          },
          success_url: request.returnUrl,
          cancel_url: request.returnUrl,
        }),
      });

      const rawText = await response.text();
      let json: unknown = null;
      try {
        json = rawText ? JSON.parse(rawText) : null;
      } catch {
        // Non-JSON response handled below.
      }

      if (!response.ok) {
        const errRecord = asRecord(json);
        const errMessage =
          asNonEmptyString(errRecord?.message) ||
          asNonEmptyString(errRecord?.error) ||
          `Bachs checkout-sessions failed with HTTP ${response.status}.`;
        if (process.env.NODE_ENV !== "test") {
          const safeLog = buildSafeLogRecord("error", "bachs_create_checkout_failed", {
            url: `${baseUrl}/v1/checkout-sessions`,
            status: response.status,
            body: json ?? rawText.slice(0, 500),
          });
          process.stderr.write(`${JSON.stringify(safeLog)}\n`);
        }
        throw new Error(errMessage);
      }

      const root = asRecord(json);
      const data = asRecord(root?.data) ?? root;
      const checkoutUrl = asNonEmptyString(data?.checkout_url);
      const checkoutId =
        asNonEmptyString(data?.checkout_id) ||
        asNonEmptyString(data?.id) ||
        `bachs_${request.reference}`;

      if (!checkoutUrl) {
        if (process.env.NODE_ENV !== "test") {
          const safeLog = buildSafeLogRecord("error", "bachs_missing_checkout_url", {
            url: `${baseUrl}/v1/checkout-sessions`,
            status: response.status,
            keys: data ? Object.keys(data) : [],
          });
          process.stderr.write(`${JSON.stringify(safeLog)}\n`);
        }
        throw new Error("Bachs API response did not include a checkout_url.");
      }

      return {
        providerSessionId: checkoutId,
        checkoutUrl,
      };
    },

    verifyWebhook(rawBody: string, headers: HeaderReader): WebhookVerification {
      const secret = resolveWebhookSecret();
      if (!secret) {
        return {
          ok: false,
          reason: "Bachs webhook secret is not configured.",
        };
      }

      const sigInfo = extractSignatureAndTimestamp(headers);
      if (!sigInfo) {
        return {
          ok: false,
          reason: "Missing X-Bachs-Signature or X-Bachs-Timestamp header.",
        };
      }

      const timestampNum = Number(sigInfo.timestamp);
      if (!Number.isFinite(timestampNum) || timestampNum <= 0) {
        return { ok: false, reason: "Invalid X-Bachs-Timestamp header." };
      }

      const nowSeconds = Math.floor(nowFn().getTime() / 1000);
      if (Math.abs(nowSeconds - timestampNum) > maxSkewSeconds) {
        return { ok: false, reason: "Webhook timestamp outside allowed window." };
      }

      const expected = signBachsWebhookBody(rawBody, sigInfo.timestamp, secret);
      if (!timingSafeHexEqual(sigInfo.signature, expected)) {
        return { ok: false, reason: "Invalid X-Bachs-Signature." };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: "Malformed JSON webhook body." };
      }

      const envelope = asRecord(parsed);
      const eventId = asNonEmptyString(envelope?.id);
      const eventType = asNonEmptyString(envelope?.type);
      const data = asRecord(envelope?.data);

      if (!eventId || !eventType || !data) {
        return { ok: false, reason: "Missing id, type, or data in Bachs webhook." };
      }

      const metadata = asRecord(data.metadata);
      const reference =
        asNonEmptyString(metadata?.reference) ||
        asNonEmptyString(metadata?.order_reference) ||
        asNonEmptyString(data.reference);

      const providerPaymentId =
        asNonEmptyString(data.charge_id) ||
        asNonEmptyString(data.checkout_id) ||
        null;

      const extractSettlementFinancials = (
        grossKobo: number,
      ): { processorChargeKobo?: number; netSettledKobo?: number } => {
        const feeKobo =
          parseBachsAmountToKobo(
            data.fee ??
              data.fees ??
              data.processor_fee ??
              data.processing_fee ??
              data.charge_fee ??
              data.fee_amount,
          ) ?? null;
        const netKobo =
          parseBachsAmountToKobo(
            data.net_amount ?? data.settled_amount ?? data.settlement_amount,
          ) ?? null;

        const out: { processorChargeKobo?: number; netSettledKobo?: number } = {};
        if (feeKobo !== null) {
          out.processorChargeKobo = feeKobo;
        } else if (netKobo !== null && grossKobo >= netKobo) {
          out.processorChargeKobo = grossKobo - netKobo;
        }
        if (netKobo !== null) {
          out.netSettledKobo = netKobo;
        } else if (feeKobo !== null && grossKobo >= feeKobo) {
          out.netSettledKobo = grossKobo - feeKobo;
        }
        return out;
      };

      if (eventType === "collection.succeeded" || eventType === "collection.underpaid") {
        const amountKobo = parseBachsAmountToKobo(data.amount ?? data.amount_total);
        if (!reference || amountKobo === null) {
          return {
            ok: true,
            ignored: true,
            reason: `unmapped_${eventType}`,
          };
        }
        return {
          ok: true,
          event: {
            eventId,
            type: "payment.succeeded",
            reference,
            amountKobo,
            providerPaymentId,
            ...extractSettlementFinancials(amountKobo),
          },
        };
      }

      if (eventType === "checkout.completed") {
        const paymentStatus = asNonEmptyString(data.payment_status);
        const status = asNonEmptyString(data.status);
        if (paymentStatus && paymentStatus !== "paid") {
          return {
            ok: true,
            ignored: true,
            reason: `checkout_completed_${paymentStatus}`,
          };
        }
        if (!paymentStatus && status && status !== "complete" && status !== "completed") {
          return {
            ok: true,
            ignored: true,
            reason: `checkout_status_${status}`,
          };
        }

        const amountKobo = parseBachsAmountToKobo(data.amount_total ?? data.amount);
        if (!reference || amountKobo === null) {
          return {
            ok: true,
            ignored: true,
            reason: "unmapped_checkout_completed",
          };
        }
        return {
          ok: true,
          event: {
            eventId,
            type: "payment.succeeded",
            reference,
            amountKobo,
            providerPaymentId,
            ...extractSettlementFinancials(amountKobo),
          },
        };
      }

      if (eventType === "collection.failed" || eventType === "checkout.expired") {
        if (!reference) {
          return {
            ok: true,
            ignored: true,
            reason: `unmapped_${eventType}`,
          };
        }
        const amountKobo =
          parseBachsAmountToKobo(data.amount ?? data.amount_total) ?? 0;
        return {
          ok: true,
          event: {
            eventId,
            type: "payment.failed",
            reference,
            amountKobo,
            providerPaymentId,
          },
        };
      }

      // Signed non-payment Bachs events (e.g. refund.*, customer.*) are acknowledged cleanly.
      return {
        ok: true,
        ignored: true,
        reason: `unsupported_event_${eventType}`,
      };
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      const apiKey = resolveApiKey();
      const baseUrl = resolveBaseUrl(apiKey, options.baseUrl);

      if (!request.providerPaymentId) {
        throw new Error(
          "A Bachs charge_id (providerPaymentId) is required to issue a refund.",
        );
      }

      const response = await fetchFn(`${baseUrl}/v1/refunds`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `refund_${request.reference}_${request.amountKobo}`,
        },
        body: JSON.stringify({
          charge_id: request.providerPaymentId,
          reference: request.reference,
          amount: koboToBachsAmount(request.amountKobo),
          reason: request.reason,
        }),
      });

      const rawText = await response.text();
      let json: unknown = null;
      try {
        json = rawText ? JSON.parse(rawText) : null;
      } catch {
        // Non-JSON response handled below.
      }

      if (!response.ok) {
        const errRecord = asRecord(json);
        const errMessage =
          asNonEmptyString(errRecord?.message) ||
          asNonEmptyString(errRecord?.error) ||
          `Bachs refund failed with HTTP ${response.status}.`;
        throw new Error(errMessage);
      }

      const root = asRecord(json);
      const data = asRecord(root?.data) ?? root;
      const refundId =
        asNonEmptyString(data?.refund_id) ||
        asNonEmptyString(data?.id) ||
        `bachs_ref_${request.reference}`;

      return { providerRefundId: refundId };
    },
  };
}
