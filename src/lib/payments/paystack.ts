import crypto from "node:crypto";
import {
  ProviderNotConfiguredError,
  ProviderRequestError,
  assertValidSplitPayment,
  type BankOption,
  type HeaderReader,
  type InitializePaymentRequest,
  type InitializePaymentResult,
  type PaymentProvider,
  type PaymentSplitResult,
  type RefundRequest,
  type RefundResult,
  type WebhookVerification,
} from "./provider";

/**
 * Paystack adapter (https://api.paystack.co).
 *
 * - Split: initialize with `subaccount` (the store's ACCT_ code) and `transaction_charge`
 *   = Gumdrup's flat share in kobo. The subaccount receives `amount - transaction_charge`,
 *   which is exactly `storeShareKobo`.
 * - Fee bearer: `bearer: "account"`, so Paystack's fee comes out of Gumdrup's share and the
 *   store receives its full share. `appliedFeeBearer` is always "gumdrup".
 * - Amounts: Paystack works in kobo already; nothing is converted.
 * - Webhooks: `x-paystack-signature` is HMAC-SHA512 of the raw body with the secret key. Even
 *   so, every charge is re-read with GET /transaction/verify/:reference and only the verified
 *   status, amount, currency and split are trusted.
 * - Split proof: the verified transaction's `fees_split.subaccount` is what the subaccount
 *   received, and `subaccount.subaccount_code` names it. Missing or unreadable means
 *   "unknown", which sends the order to needs_review.
 *
 * Confirm in test mode before going live: the `fees_split` shape on a real split payment,
 * and that `percentage_charge` on subaccount creation is accepted as set below.
 */

export const PAYSTACK_SIGNATURE_HEADER = "x-paystack-signature";
const DEFAULT_BASE_URL = "https://api.paystack.co";

export interface PaystackOptions {
  secretKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

interface PaystackEnvelope<T> {
  status?: boolean;
  message?: string;
  data?: T;
  meta?: { next?: string | null };
}

function readConfig(options: PaystackOptions) {
  return {
    secretKey: options.secretKey ?? process.env.PAYSTACK_SECRET_KEY?.trim() ?? "",
    baseUrl: (options.baseUrl ?? process.env.PAYSTACK_BASE_URL?.trim() ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    fetchImpl: options.fetchImpl ?? fetch,
  };
}

/** A non-negative integer kobo amount, or null. */
function asKobo(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw) : raw;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Reads the split outcome from a verified Paystack transaction (`data` of
 * GET /transaction/verify/:reference).
 */
export function readPaystackSplit(data: unknown): PaymentSplitResult {
  if (!data || typeof data !== "object") return { status: "unknown" };
  const d = data as Record<string, unknown>;
  const sub = d.subaccount && typeof d.subaccount === "object" ? (d.subaccount as Record<string, unknown>) : null;
  const code = typeof sub?.subaccount_code === "string" && sub.subaccount_code.startsWith("ACCT_") ? sub.subaccount_code : null;
  const feesSplit = d.fees_split && typeof d.fees_split === "object" ? (d.fees_split as Record<string, unknown>) : null;
  const storeAmountKobo = asKobo(feesSplit?.subaccount);
  if (!code || storeAmountKobo === null) return { status: "unknown" };
  if (storeAmountKobo === 0) return { status: "not_applied", subaccountCode: code };
  return { status: "applied", subaccountCode: code, storeAmountKobo };
}

export function createPaystackPaymentProvider(options: PaystackOptions = {}): PaymentProvider {
  const cfg = readConfig(options);

  async function call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<{ httpStatus: number; envelope: PaystackEnvelope<T> }> {
    if (!cfg.secretKey) {
      throw new ProviderNotConfiguredError("PAYSTACK_SECRET_KEY is not set.");
    }
    const response = await cfg.fetchImpl(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.secretKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let envelope: PaystackEnvelope<T> = {};
    try {
      envelope = (await response.json()) as PaystackEnvelope<T>;
    } catch {
      envelope = {};
    }
    return { httpStatus: response.status, envelope };
  }

  async function callOk<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<PaystackEnvelope<T> & { data: T }> {
    const { httpStatus, envelope } = await call<T>(method, path, body);
    if (httpStatus >= 400 || envelope.status !== true || envelope.data === undefined) {
      throw new ProviderRequestError(
        `Paystack ${method} ${path.split("?")[0]} failed: ${envelope.message ?? httpStatus}`,
        httpStatus,
      );
    }
    return envelope as PaystackEnvelope<T> & { data: T };
  }

  async function findExistingSubaccount(accountNumber: string): Promise<string | null> {
    for (let page = 1; page <= 20; page += 1) {
      const res = await callOk<Array<{ subaccount_code?: string; account_number?: string }>>(
        "GET",
        `/subaccount?perPage=100&page=${page}`,
      );
      const match = res.data.find((s) => s.account_number === accountNumber && s.subaccount_code);
      if (match?.subaccount_code) return match.subaccount_code;
      if (res.data.length < 100) return null;
    }
    return null;
  }

  return {
    name: "paystack",

    async listBanks(): Promise<BankOption[]> {
      const banks: BankOption[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i += 1) {
        const query = new URLSearchParams({ country: "nigeria", currency: "NGN", perPage: "100", use_cursor: "true" });
        if (cursor) query.set("next", cursor);
        const res: PaystackEnvelope<Array<{ code?: string; name?: string; active?: boolean }>> & {
          data: Array<{ code?: string; name?: string; active?: boolean }>;
        } = await callOk("GET", `/bank?${query.toString()}`);
        for (const b of res.data) {
          if (b.code && b.name && b.active !== false) banks.push({ code: String(b.code), name: b.name });
        }
        cursor = res.meta?.next ?? null;
        if (!cursor) break;
      }
      const unique = new Map(banks.map((b) => [b.code, b]));
      return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
    },

    async resolveAccount({ bankCode, accountNumber }) {
      const query = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
      const res = await callOk<{ account_name?: string }>("GET", `/bank/resolve?${query.toString()}`);
      const accountName = res.data.account_name?.trim();
      if (!accountName) throw new ProviderRequestError("Paystack could not resolve that account.");
      return { accountName };
    },

    async createSubaccount({ businessName, bankCode, accountNumber, businessMobile, businessEmail }) {
      const { httpStatus, envelope } = await call<{ subaccount_code?: string }>("POST", "/subaccount", {
        business_name: businessName,
        settlement_bank: bankCode,
        account_number: accountNumber,
        // Default only: every payment sets Gumdrup's exact share with `transaction_charge`.
        percentage_charge: 0,
        primary_contact_email: businessEmail,
        primary_contact_phone: businessMobile,
      });
      if (envelope.status === true && envelope.data?.subaccount_code) {
        return { subaccountCode: envelope.data.subaccount_code, reused: false };
      }
      if (/already|exist/i.test(envelope.message ?? "")) {
        const existing = await findExistingSubaccount(accountNumber);
        if (existing) return { subaccountCode: existing, reused: true };
      }
      throw new ProviderRequestError(`Paystack subaccount creation failed: ${envelope.message ?? httpStatus}`, httpStatus);
    },

    async initializePayment(request: InitializePaymentRequest): Promise<InitializePaymentResult> {
      assertValidSplitPayment(request);
      const body: Record<string, unknown> = {
        reference: request.reference,
        amount: request.amountKobo,
        currency: "NGN",
        email: request.email,
        callback_url: request.returnUrl,
        metadata: { ...request.metadata, description: request.description },
      };
      if (request.split) {
        body.subaccount = request.split.subaccountCode;
        // Gumdrup's flat share; the store's subaccount gets the rest, i.e. storeShareKobo.
        body.transaction_charge = request.amountKobo - request.split.storeShareKobo;
        // Paystack's fee comes out of Gumdrup's share, never the store's.
        body.bearer = "account";
      }
      const res = await callOk<{ authorization_url?: string; reference?: string }>("POST", "/transaction/initialize", body);
      if (!res.data.authorization_url) throw new ProviderRequestError("Paystack did not return a checkout link.");
      return {
        providerSessionId: res.data.reference ?? request.reference,
        checkoutUrl: res.data.authorization_url,
        appliedFeeBearer: "gumdrup",
      };
    },

    async verifyWebhook(rawBody: string, headers: HeaderReader): Promise<WebhookVerification> {
      if (!cfg.secretKey) return { ok: false, reason: "Paystack secret key is not configured." };
      const provided = headers.get(PAYSTACK_SIGNATURE_HEADER) ?? "";
      const expected = crypto.createHmac("sha512", cfg.secretKey).update(rawBody, "utf8").digest("hex");
      const a = Buffer.from(provided, "utf8");
      const b = Buffer.from(expected, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { ok: false, reason: "Invalid webhook signature." };
      }

      let parsed: { event?: string; data?: { reference?: string } };
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: "Malformed body." };
      }
      if (parsed.event !== "charge.success") {
        return { ok: true, ignored: true, reason: `event_${parsed.event ?? "unknown"}` };
      }
      const reference = parsed.data?.reference;
      if (typeof reference !== "string" || !reference) return { ok: false, reason: "Unrecognised event shape." };

      // Trust nothing from the body beyond the reference: re-read the transaction from Paystack.
      const { data: verified } = await callOk<{
        id: number | string;
        reference: string;
        status: string;
        currency: string;
        amount: number;
        fees?: number | null;
      }>("GET", `/transaction/verify/${encodeURIComponent(reference)}`);

      if (verified.reference !== reference) return { ok: false, reason: "Transaction reference mismatch." };
      if (verified.currency !== "NGN") return { ok: false, reason: "Unexpected currency." };
      const amountKobo = asKobo(verified.amount);
      if (amountKobo === null) return { ok: false, reason: "Unreadable amount." };

      const status = String(verified.status).toLowerCase();
      if (status !== "success" && status !== "failed") {
        return { ok: true, ignored: true, reason: `status_${status}` };
      }
      return {
        ok: true,
        event: {
          eventId: `pst:${String(verified.id)}:${status}`,
          type: status === "success" ? "payment.succeeded" : "payment.failed",
          reference: verified.reference,
          amountKobo,
          providerPaymentId: String(verified.id),
          processorChargeKobo: asKobo(verified.fees) ?? 0,
          ...(status === "success" ? { split: readPaystackSplit(verified) } : {}),
        },
      };
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      const res = await callOk<{ id?: number | string; transaction?: { id?: number | string } }>("POST", "/refund", {
        transaction: request.providerPaymentId,
        amount: request.amountKobo,
      });
      return { providerRefundId: String(res.data.id ?? res.data.transaction?.id ?? request.reference) };
    },
  };
}
