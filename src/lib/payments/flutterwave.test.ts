import { describe, expect, it } from "vitest";
import {
  FLUTTERWAVE_HASH_HEADER,
  createFlutterwavePaymentProvider,
  flutterwaveAmountToKobo,
  koboToFlutterwaveAmount,
  readFlutterwaveSplit,
} from "./flutterwave";

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function mockFetch(routes: Record<string, (body: unknown) => { status?: number; json: unknown }>) {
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
    const res = routes[key]!(body);
    return new Response(JSON.stringify(res.json), { status: res.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const headers = (hash: string | null) => ({ get: (n: string) => (n === FLUTTERWAVE_HASH_HEADER ? hash : null) });

describe("Flutterwave amount conversion", () => {
  it("converts kobo to naira only at the boundary", () => {
    expect(koboToFlutterwaveAmount(1_085_050)).toBe(10_850.5);
    expect(flutterwaveAmountToKobo(10_850.5)).toBe(1_085_050);
    expect(flutterwaveAmountToKobo("2500")).toBe(250_000);
    expect(flutterwaveAmountToKobo(1.005)).toBeNull();
    expect(() => koboToFlutterwaveAmount(1.5)).toThrow(RangeError);
  });
});

describe("Flutterwave adapter", () => {
  it("initialises a payment with one flat_subaccount split equal to the store share (in naira)", async () => {
    const { calls, fetchImpl } = mockFetch({
      "POST /payments": () => ({ json: { status: "success", data: { link: "https://checkout.flw/abc" } } }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "h", fetchImpl });
    const result = await provider.initializePayment({
      reference: "ref1",
      amountKobo: 1_085_000,
      email: "giver@example.com",
      split: { subaccountCode: "RS_STORE", storeShareKobo: 1_000_000 },
      feeBearer: "giver",
      description: "Gift",
      returnUrl: "https://gumdrup.com/order/ref1",
      metadata: { reference: "ref1" },
    });
    expect(result.checkoutUrl).toBe("https://checkout.flw/abc");
    // No fee-bearer field exists for Flutterwave split payments, so the fee stays with Gumdrup.
    expect(result.appliedFeeBearer).toBe("gumdrup");
    expect(calls[0]!.body).toMatchObject({
      tx_ref: "ref1",
      amount: 10_850,
      currency: "NGN",
      subaccounts: [{ id: "RS_STORE", transaction_charge_type: "flat_subaccount", transaction_charge: 10_000 }],
    });
  });

  it("refuses to start a payment without a valid split", async () => {
    const { fetchImpl } = mockFetch({});
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", fetchImpl });
    const base = {
      reference: "r",
      amountKobo: 1_000,
      email: "a@b.co",
      feeBearer: "gumdrup" as const,
      description: "d",
      returnUrl: "https://x.y/z",
      metadata: {},
    };
    await expect(provider.initializePayment({ ...base, split: { subaccountCode: "", storeShareKobo: 500 } })).rejects.toThrow();
    await expect(provider.initializePayment({ ...base, split: { subaccountCode: "RS_1", storeShareKobo: 2_000 } })).rejects.toThrow();
  });

  it("fetches the existing subaccount when the bank account already has one", async () => {
    const { fetchImpl } = mockFetch({
      "POST /subaccounts": () => ({
        status: 400,
        json: { status: "error", message: "A subaccount with the account number and bank already exists", data: null },
      }),
      "GET /subaccounts?": () => ({
        json: { status: "success", data: [{ subaccount_id: "RS_EXISTING", account_number: "0123456789", account_bank: "044" }] },
      }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", fetchImpl });
    await expect(
      provider.createSubaccount({
        businessName: "Ada Pharmacy",
        bankCode: "044",
        accountNumber: "0123456789",
        businessMobile: "08000000000",
        businessEmail: "store@example.com",
      }),
    ).resolves.toEqual({ subaccountCode: "RS_EXISTING", reused: true });
  });

  it("resolves an account name", async () => {
    const { fetchImpl } = mockFetch({
      "POST /accounts/resolve": () => ({ json: { status: "success", data: { account_name: "ADA PHARMACY LTD" } } }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", fetchImpl });
    await expect(provider.resolveAccount({ bankCode: "044", accountNumber: "0123456789" })).resolves.toEqual({
      accountName: "ADA PHARMACY LTD",
    });
  });

  it("rejects webhooks with a missing or wrong hash", async () => {
    const { fetchImpl } = mockFetch({});
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "secret-hash", fetchImpl });
    const body = JSON.stringify({ event: "charge.completed", data: { id: 1, tx_ref: "ref1" } });
    expect((await provider.verifyWebhook(body, headers(null))).ok).toBe(false);
    expect((await provider.verifyWebhook(body, headers("nope"))).ok).toBe(false);
  });

  it("re-verifies the transaction and trusts only the verified amount", async () => {
    const { fetchImpl } = mockFetch({
      "GET /transactions/77/verify": () => ({
        json: {
          status: "success",
          data: { id: 77, tx_ref: "ref1", status: "successful", currency: "NGN", amount: 10_850, app_fee: 152.5 },
        },
      }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "secret-hash", fetchImpl });
    // The body claims a bigger amount; the verified transaction wins.
    const body = JSON.stringify({ event: "charge.completed", data: { id: 77, tx_ref: "ref1", amount: 999_999 } });
    const result = await provider.verifyWebhook(body, headers("secret-hash"));
    expect(result).toEqual({
      ok: true,
      event: {
        eventId: "flw:77:successful",
        type: "payment.succeeded",
        reference: "ref1",
        amountKobo: 1_085_000,
        providerPaymentId: "77",
        processorChargeKobo: 15_250,
        // No documented split field in this payload, so it is reported as unconfirmed.
        split: { status: "unknown" },
      },
    });
  });

  it("reads the split from meta.subaccount_split (the shape the v3 sandbox returns)", async () => {
    const { fetchImpl } = mockFetch({
      "GET /transactions/10645454/verify": () => ({
        json: {
          status: "success",
          data: {
            id: 10645454,
            tx_ref: "ref1",
            status: "successful",
            currency: "NGN",
            amount: 1868.75,
            charged_amount: 1868.75,
            app_fee: 26.17,
            amount_settled: 1842.58,
            meta: {
              kind: "gift",
              subaccount_split:
                '{"subaccount":"RS_STORE","transaction_charge":1600,"transaction_charge_type":"flat_subaccount"}',
            },
          },
        },
      }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "h", fetchImpl });
    const body = JSON.stringify({ event: "charge.completed", data: { id: 10645454, tx_ref: "ref1" } });
    const result = await provider.verifyWebhook(body, headers("h"));
    expect(result).toMatchObject({
      ok: true,
      event: {
        amountKobo: 186_875,
        processorChargeKobo: 2_617,
        split: { status: "applied", subaccountCode: "RS_STORE", storeAmountKobo: 160_000 },
      },
    });
  });

  it("reports no split when what settles after fees is below the flat store amount", () => {
    expect(
      readFlutterwaveSplit({
        amount_settled: 1500,
        meta: { subaccount_split: '{"subaccount":"RS_STORE","transaction_charge":1600,"transaction_charge_type":"flat_subaccount"}' },
      }),
    ).toEqual({ status: "not_applied", subaccountCode: "RS_STORE" });
    expect(readFlutterwaveSplit({ meta: { subaccount_split: "not json" } })).toEqual({ status: "unknown" });
  });

  it("rejects an event whose tx_ref does not match the verified transaction", async () => {
    const { fetchImpl } = mockFetch({
      "GET /transactions/5/verify": () => ({
        json: { status: "success", data: { id: 5, tx_ref: "other", status: "successful", currency: "NGN", amount: 10 } },
      }),
    });
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "h", fetchImpl });
    const body = JSON.stringify({ event: "charge.completed", data: { id: 5, tx_ref: "ref1" } });
    expect((await provider.verifyWebhook(body, headers("h"))).ok).toBe(false);
  });

  it("ignores non-charge events", async () => {
    const { fetchImpl } = mockFetch({});
    const provider = createFlutterwavePaymentProvider({ secretKey: "sk", webhookHash: "h", fetchImpl });
    const result = await provider.verifyWebhook(JSON.stringify({ event: "transfer.completed" }), headers("h"));
    expect(result).toEqual({ ok: true, ignored: true, reason: "event_transfer.completed" });
  });
});
