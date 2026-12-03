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
 * Flutterwave v3 adapter (https://api.flutterwave.com/v3).
 *
 * - Split: `subaccounts: [{ id, transaction_charge_type: "flat_subaccount", transaction_charge }]`.
 *   With `flat_subaccount` the subaccount receives exactly `transaction_charge` and the main
 *   account keeps the rest, minus Flutterwave's fee. That maps 1:1 to `storeShareKobo`.
 * - Fee bearer: Flutterwave documents no per-payment fee-bearer field for split payments, so
 *   the fee always comes out of the main account's share. `appliedFeeBearer` is "gumdrup".
 * - Amounts: Flutterwave takes NAIRA (major units). Kobo is converted only in this file.
 * - Webhooks: the `verif-hash` header must equal the dashboard secret hash. Because that is a
 *   static shared secret, every success event is re-verified with GET /transactions/:id/verify
 *   and only the verified amount, currency, status and tx_ref are trusted.
 */

export const FLUTTERWAVE_HASH_HEADER = "verif-hash";
const DEFAULT_BASE_URL = "https://api.flutterwave.com/v3";

export interface FlutterwaveOptions {
  secretKey?: string;
  webhookHash?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

/** Integer kobo -> naira number with at most 2 decimals (Flutterwave's unit). */
export function koboToFlutterwaveAmount(amountKobo: number): number {
  if (!Number.isInteger(amountKobo) || amountKobo < 0) {
    throw new RangeError("Amount must be a non-negative integer number of kobo.");
  }
  return amountKobo / 100;
}

/** Flutterwave naira amount -> integer kobo. Returns null for anything that is not a clean amount. */
export function flutterwaveAmountToKobo(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  const kobo = Math.round(n * 100);
  return Math.abs(kobo - n * 100) < 1e-6 ? kobo : null;
}

interface FlutterwaveEnvelope<T> {
  status?: string;
  message?: string;
  data?: T;
}

function readConfig(options: FlutterwaveOptions) {
  return {
    secretKey: options.secretKey ?? process.env.FLUTTERWAVE_SECRET_KEY?.trim() ?? "",
    webhookHash: options.webhookHash ?? process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim() ?? "",
    baseUrl: (options.baseUrl ?? process.env.FLUTTERWAVE_BASE_URL?.trim() ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    fetchImpl: options.fetchImpl ?? fetch,
  };
}

function isAlreadyExistsMessage(message: string | undefined): boolean {
  return /already exists/i.test(message ?? "");
}

/** A JSON-string field (Flutterwave stringifies some meta values) or the value itself. */
function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * Reads the split outcome from a verified Flutterwave transaction.
 *
 * Seen in the v3 sandbox (GET /transactions/:id/verify, Nov 2026): the split is echoed in
 * `data.meta.subaccount_split` as a JSON STRING, e.g.
 *   {"subaccount":"RS_…","transaction_charge":1600,"transaction_charge_type":"flat_subaccount"}
 * with `transaction_charge` in naira. There is no per-transaction "settled to subaccount"
 * figure, so this is the split Flutterwave attached to the charge, not a settlement receipt.
 *
 * Flutterwave's split docs say a flat split does not happen when what is left after fees
 * (`amount_settled`) is smaller than the flat charge, so that case is "not_applied".
 * Anything unreadable stays "unknown", which sends the order to needs_review.
 */
export function readFlutterwaveSplit(data: unknown): PaymentSplitResult {
  if (!data || typeof data !== "object") return { status: "unknown" };
  const d = data as Record<string, unknown>;
  const meta = parseMaybeJson(d.meta) as Record<string, unknown> | undefined;
  const candidates = [meta?.subaccount_split, d.subaccounts, d.split, meta?.subaccounts].map(parseMaybeJson);
  const settledKobo = flutterwaveAmountToKobo(d.amount_settled);
  for (const candidate of candidates) {
    const list = Array.isArray(candidate) ? candidate : candidate && typeof candidate === "object" ? [candidate] : [];
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const id = [e.subaccount, e.subaccount_id, e.id].find(
        (v): v is string => typeof v === "string" && v.startsWith("RS_"),
      );
      const chargeType = e.transaction_charge_type;
      if (typeof chargeType === "string" && chargeType !== "flat_subaccount") continue;
      const amountKobo = flutterwaveAmountToKobo(e.amount_settled ?? e.amount ?? e.transaction_charge);
      if (!id || amountKobo === null) continue;
      if (settledKobo !== null && settledKobo < amountKobo) {
        return { status: "not_applied", subaccountCode: id };
      }
      return { status: "applied", subaccountCode: id, storeAmountKobo: amountKobo };
    }
  }
  return { status: "unknown" };
}

export function createFlutterwavePaymentProvider(
  options: FlutterwaveOptions = {},
): PaymentProvider {
  const cfg = readConfig(options);

  async function call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<{ httpStatus: number; envelope: FlutterwaveEnvelope<T> }> {
    if (!cfg.secretKey) {
      throw new ProviderNotConfiguredError("FLUTTERWAVE_SECRET_KEY is not set.");
    }
    const response = await cfg.fetchImpl(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.secretKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let envelope: FlutterwaveEnvelope<T> = {};
    try {
      envelope = (await response.json()) as FlutterwaveEnvelope<T>;
    } catch {
      envelope = {};
    }
    return { httpStatus: response.status, envelope };
  }

  async function callOk<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const { httpStatus, envelope } = await call<T>(method, path, body);
    if (httpStatus >= 400 || envelope.status !== "success" || envelope.data === undefined) {
      throw new ProviderRequestError(
        `Flutterwave ${method} ${path.split("?")[0]} failed: ${envelope.message ?? httpStatus}`,
        httpStatus,
      );
    }
    return envelope.data;
  }

  async function findExistingSubaccount(bankCode: string, accountNumber: string): Promise<string> {
    const query = new URLSearchParams({ account_bank: bankCode, account_number: accountNumber });
    const list = await callOk<Array<{ subaccount_id?: string; account_number?: string; account_bank?: string }>>(
      "GET",
      `/subaccounts?${query.toString()}`,
    );
    const match = list.find(
      (s) => s.account_number === accountNumber && (!s.account_bank || s.account_bank === bankCode),
    );
    if (!match?.subaccount_id) {
      throw new ProviderRequestError(
        "Flutterwave reported an existing subaccount for this bank account but did not return it.",
      );
    }
    return match.subaccount_id;
  }

  return {
    name: "flutterwave",

    async listBanks(): Promise<BankOption[]> {
      const banks = await callOk<Array<{ code: string; name: string }>>("GET", "/banks/NG");
      return banks
        .filter((b) => b.code && b.name)
        .map((b) => ({ code: String(b.code), name: b.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async resolveAccount({ bankCode, accountNumber }) {
      const data = await callOk<{ account_name?: string }>("POST", "/accounts/resolve", {
        account_number: accountNumber,
        account_bank: bankCode,
      });
      const accountName = data.account_name?.trim();
      if (!accountName) {
        throw new ProviderRequestError("Flutterwave could not resolve that account.");
      }
      return { accountName };
    },

    async createSubaccount({ businessName, bankCode, accountNumber, businessMobile, businessEmail }) {
      const { httpStatus, envelope } = await call<{ subaccount_id?: string }>("POST", "/subaccounts", {
        account_bank: bankCode,
        account_number: accountNumber,
        business_name: businessName,
        business_mobile: businessMobile,
        business_email: businessEmail,
        country: "NG",
        // Default only. Every payment overrides it with a flat_subaccount charge.
        split_type: "percentage",
        split_value: 0,
      });
      if (envelope.status === "success" && envelope.data?.subaccount_id) {
        return { subaccountCode: envelope.data.subaccount_id, reused: false };
      }
      if (isAlreadyExistsMessage(envelope.message)) {
        return { subaccountCode: await findExistingSubaccount(bankCode, accountNumber), reused: true };
      }
      throw new ProviderRequestError(
        `Flutterwave subaccount creation failed: ${envelope.message ?? httpStatus}`,
        httpStatus,
      );
    },

    async initializePayment(request: InitializePaymentRequest): Promise<InitializePaymentResult> {
      assertValidSplitPayment(request);
      const payload: Record<string, unknown> = {
        tx_ref: request.reference,
        amount: koboToFlutterwaveAmount(request.amountKobo),
        currency: "NGN",
        redirect_url: request.returnUrl,
        customer: { email: request.email },
        customizations: { title: "Gumdrup", description: request.description },
        meta: request.metadata,
      };
      if (request.split) {
        payload.subaccounts = [
          {
            id: request.split.subaccountCode,
            transaction_charge_type: "flat_subaccount",
            transaction_charge: koboToFlutterwaveAmount(request.split.storeShareKobo),
          },
        ];
      }
      const data = await callOk<{ link?: string }>("POST", "/payments", payload);
      if (!data.link) throw new ProviderRequestError("Flutterwave did not return a checkout link.");
      return {
        providerSessionId: request.reference,
        checkoutUrl: data.link,
        appliedFeeBearer: "gumdrup",
      };
    },

    async verifyWebhook(rawBody: string, headers: HeaderReader): Promise<WebhookVerification> {
      if (!cfg.webhookHash) return { ok: false, reason: "Webhook hash is not configured." };
      const provided = headers.get(FLUTTERWAVE_HASH_HEADER) ?? "";
      const a = Buffer.from(provided, "utf8");
      const b = Buffer.from(cfg.webhookHash, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { ok: false, reason: "Invalid webhook hash." };
      }

      let parsed: { event?: string; data?: { id?: number | string; tx_ref?: string; status?: string } };
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: "Malformed body." };
      }
      if (parsed.event !== "charge.completed") {
        return { ok: true, ignored: true, reason: `event_${parsed.event ?? "unknown"}` };
      }
      const id = parsed.data?.id;
      const txRef = parsed.data?.tx_ref;
      if ((typeof id !== "number" && typeof id !== "string") || typeof txRef !== "string") {
        return { ok: false, reason: "Unrecognised event shape." };
      }

      // Trust nothing from the body beyond the id: re-read the transaction from Flutterwave.
      const verified = await callOk<{
        id: number | string;
        tx_ref: string;
        status: string;
        currency: string;
        amount: number;
        app_fee?: number;
      }>("GET", `/transactions/${encodeURIComponent(String(id))}/verify`);

      if (verified.tx_ref !== txRef) return { ok: false, reason: "Transaction reference mismatch." };
      if (verified.currency !== "NGN") return { ok: false, reason: "Unexpected currency." };
      const amountKobo = flutterwaveAmountToKobo(verified.amount);
      if (amountKobo === null) return { ok: false, reason: "Unreadable amount." };

      const status = verified.status.toLowerCase();
      if (status !== "successful" && status !== "failed") {
        return { ok: true, ignored: true, reason: `status_${status}` };
      }
      const processorChargeKobo = flutterwaveAmountToKobo(verified.app_fee ?? 0) ?? 0;
      return {
        ok: true,
        event: {
          eventId: `flw:${String(verified.id)}:${status}`,
          type: status === "successful" ? "payment.succeeded" : "payment.failed",
          reference: verified.tx_ref,
          amountKobo,
          providerPaymentId: String(verified.id),
          processorChargeKobo,
          ...(status === "successful" ? { split: readFlutterwaveSplit(verified) } : {}),
        },
      };
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      const data = await callOk<{ id?: number | string }>(
        "POST",
        `/transactions/${encodeURIComponent(request.providerPaymentId)}/refund`,
        { amount: koboToFlutterwaveAmount(request.amountKobo) },
      );
      return { providerRefundId: String(data.id ?? request.reference) };
    },
  };
}
