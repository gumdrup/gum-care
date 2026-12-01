import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PAYSTACK_SIGNATURE_HEADER, createPaystackPaymentProvider, readPaystackSplit } from "./paystack";

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function mockFetch(routes: Record<string, (body: unknown, url: string) => { status?: number; json: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const key = Object.keys(routes).find((k) => {
      const [m, path] = k.split(" ");
      return m === method && url.includes(path!);
    });
    if (!key) throw new Error(`Unexpected call ${method} ${url}`);
    const res = routes[key]!(body, url);
    return new Response(JSON.stringify(res.json), { status: res.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const SECRET = "sk_test_abc";
const sign = (body: string) => crypto.createHmac("sha512", SECRET).update(body).digest("hex");
const headers = (sig: string | null) => ({ get: (n: string) => (n === PAYSTACK_SIGNATURE_HEADER ? sig : null) });

const verified = (overrides: Record<string, unknown> = {}) => ({
  status: true,
  data: {
    id: 4099,
    reference: "ref1",
    status: "success",
    currency: "NGN",
    amount: 1_085_000,
    fees: 18_000,
    subaccount: { subaccount_code: "ACCT_store" },
    fees_split: { paystack: 18_000, integration: 67_000, subaccount: 1_000_000, params: { bearer: "account" } },
    ...overrides,
  },
});

describe("Paystack adapter", () => {
  it("initialises one split: Gumdrup's flat share as transaction_charge, Gumdrup bears the fee", async () => {
    const { calls, fetchImpl } = mockFetch({
      "POST /transaction/initialize": () => ({
        json: { status: true, data: { authorization_url: "https://checkout.paystack.com/xyz", reference: "ref1" } },
      }),
    });
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl });
    const result = await provider.initializePayment({
      reference: "ref1",
      amountKobo: 1_085_000,
      email: "giver@example.com",
      split: { subaccountCode: "ACCT_store", storeShareKobo: 1_000_000 },
      feeBearer: "gumdrup",
      description: "Gift",
      returnUrl: "https://gumdrup.com/order/ref1",
      metadata: { reference: "ref1" },
    });
    expect(result).toEqual({ providerSessionId: "ref1", checkoutUrl: "https://checkout.paystack.com/xyz", appliedFeeBearer: "gumdrup" });
    expect(calls[0]!.body).toMatchObject({
      reference: "ref1",
      amount: 1_085_000, // kobo, unconverted
      subaccount: "ACCT_store",
      transaction_charge: 85_000,
      bearer: "account",
    });
  });

  it("refuses to start a payment without a valid split", async () => {
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl: mockFetch({}).fetchImpl });
    await expect(
      provider.initializePayment({
        reference: "r",
        amountKobo: 1000,
        email: "a@b.co",
        split: { subaccountCode: "", storeShareKobo: 500 },
        feeBearer: "gumdrup",
        description: "x",
        returnUrl: "https://x",
        metadata: {},
      }),
    ).rejects.toThrow(RangeError);
  });

  it("rejects webhooks with a missing or wrong signature", async () => {
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl: mockFetch({}).fetchImpl });
    const body = JSON.stringify({ event: "charge.success", data: { reference: "ref1" } });
    expect(await provider.verifyWebhook(body, headers(null))).toMatchObject({ ok: false });
    expect(await provider.verifyWebhook(body, headers(sign(body + " ")))).toMatchObject({ ok: false });
  });

  it("re-verifies the charge and trusts only the verified amount and split", async () => {
    const { calls, fetchImpl } = mockFetch({ "GET /transaction/verify/ref1": () => ({ json: verified() }) });
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl });
    // The body claims a different amount: it must be ignored.
    const body = JSON.stringify({ event: "charge.success", data: { reference: "ref1", amount: 1 } });
    const result = await provider.verifyWebhook(body, headers(sign(body)));
    expect(calls).toHaveLength(1);
    expect(result).toEqual({
      ok: true,
      event: {
        eventId: "pst:4099:success",
        type: "payment.succeeded",
        reference: "ref1",
        amountKobo: 1_085_000,
        providerPaymentId: "4099",
        processorChargeKobo: 18_000,
        split: { status: "applied", subaccountCode: "ACCT_store", storeAmountKobo: 1_000_000 },
      },
    });
  });

  it("rejects a verified transaction whose reference or currency does not match", async () => {
    const { fetchImpl } = mockFetch({
      "GET /transaction/verify/ref1": () => ({ json: verified({ reference: "other" }) }),
    });
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl });
    const body = JSON.stringify({ event: "charge.success", data: { reference: "ref1" } });
    expect(await provider.verifyWebhook(body, headers(sign(body)))).toMatchObject({ ok: false });
  });

  it("ignores events other than charge.success", async () => {
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl: mockFetch({}).fetchImpl });
    const body = JSON.stringify({ event: "transfer.success", data: {} });
    expect(await provider.verifyWebhook(body, headers(sign(body)))).toMatchObject({ ok: true, ignored: true });
  });

  it("reads the split only from fees_split and the ACCT_ subaccount", () => {
    expect(readPaystackSplit(verified().data)).toEqual({ status: "applied", subaccountCode: "ACCT_store", storeAmountKobo: 1_000_000 });
    expect(readPaystackSplit({ ...verified().data, fees_split: null })).toEqual({ status: "unknown" });
    expect(readPaystackSplit({ ...verified().data, subaccount: {} })).toEqual({ status: "unknown" });
    expect(readPaystackSplit({ ...verified().data, fees_split: { subaccount: 0 } })).toMatchObject({ status: "not_applied" });
  });

  it("creates a subaccount, or reuses the existing one for that bank account", async () => {
    const created = mockFetch({
      "POST /subaccount": () => ({ json: { status: true, data: { subaccount_code: "ACCT_new" } } }),
    });
    const p1 = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl: created.fetchImpl });
    const args = { businessName: "Glow", bankCode: "058", accountNumber: "0123456789", businessMobile: "+234", businessEmail: "g@x.co" };
    expect(await p1.createSubaccount(args)).toEqual({ subaccountCode: "ACCT_new", reused: false });
    expect(created.calls[0]!.body).toMatchObject({ settlement_bank: "058", account_number: "0123456789", business_name: "Glow" });

    const existing = mockFetch({
      "POST /subaccount": () => ({ status: 400, json: { status: false, message: "Subaccount already exists" } }),
      "GET /subaccount": () => ({
        json: { status: true, data: [{ subaccount_code: "ACCT_old", account_number: "0123456789" }] },
      }),
    });
    const p2 = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl: existing.fetchImpl });
    expect(await p2.createSubaccount(args)).toEqual({ subaccountCode: "ACCT_old", reused: true });
  });

  it("resolves accounts and lists banks across pages", async () => {
    const { fetchImpl } = mockFetch({
      "GET /bank/resolve": () => ({ json: { status: true, data: { account_name: "GLOW BEAUTY LTD" } } }),
      "GET /bank?": (_b, url) =>
        url.includes("next=")
          ? { json: { status: true, data: [{ code: "044", name: "Access Bank" }], meta: { next: null } } }
          : { json: { status: true, data: [{ code: "058", name: "GTBank" }], meta: { next: "cur2" } } },
    });
    const provider = createPaystackPaymentProvider({ secretKey: SECRET, fetchImpl });
    expect(await provider.resolveAccount({ bankCode: "058", accountNumber: "0123456789" })).toEqual({ accountName: "GLOW BEAUTY LTD" });
    expect(await provider.listBanks()).toEqual([
      { code: "044", name: "Access Bank" },
      { code: "058", name: "GTBank" },
    ]);
  });

  it("fails closed without a secret key", async () => {
    const provider = createPaystackPaymentProvider({ secretKey: "", fetchImpl: mockFetch({}).fetchImpl });
    await expect(provider.listBanks()).rejects.toThrow(/PAYSTACK_SECRET_KEY/);
  });
});

describe("subaccount codes per provider", () => {
  it("only lets a store take payment on the provider its subaccount belongs to", async () => {
    const { subaccountMatchesProvider } = await import("./index");
    expect(subaccountMatchesProvider("ACCT_abc", "paystack")).toBe(true);
    expect(subaccountMatchesProvider("RS_ABC", "paystack")).toBe(false);
    expect(subaccountMatchesProvider("RS_ABC", "flutterwave")).toBe(true);
    expect(subaccountMatchesProvider("ACCT_abc", "flutterwave")).toBe(false);
    expect(subaccountMatchesProvider("anything", "fake")).toBe(true);
    expect(subaccountMatchesProvider(null, "fake")).toBe(false);
  });
});
