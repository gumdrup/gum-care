import { describe, expect, it } from "vitest";
import {
  BACHS_SIGNATURE_HEADER,
  BACHS_SIGNATURE_V2_HEADER,
  BACHS_TIMESTAMP_HEADER,
  createBachsPaymentProvider,
  koboToBachsAmount,
  parseBachsAmountToKobo,
  signBachsWebhookBody,
} from "./bachs";
import { ProviderNotConfirmedError } from "./provider";

describe("Bachs payment provider adapter", () => {
  const fixedNow = new Date("2026-11-27T20:00:00.000Z");
  const fixedTs = String(Math.floor(fixedNow.getTime() / 1000));

  it("converts between integer kobo and Bachs decimal amount strings without float drift", () => {
    expect(koboToBachsAmount(0)).toBe("0.00");
    expect(koboToBachsAmount(865_000)).toBe("8650.00");
    expect(koboToBachsAmount(1_505_050)).toBe("15050.50");
    expect(koboToBachsAmount(5)).toBe("0.05");

    expect(parseBachsAmountToKobo("8650.00")).toBe(865_000);
    expect(parseBachsAmountToKobo("15050.5")).toBe(1_505_050);
    expect(parseBachsAmountToKobo("2000")).toBe(200_000);
    expect(parseBachsAmountToKobo("-10.00")).toBeNull();
    expect(parseBachsAmountToKobo("10.999")).toBeNull();
  });

  it("fails closed when credentials are not configured", async () => {
    const provider = createBachsPaymentProvider({
      apiKey: "",
      webhookSecret: "",
    });
    expect(provider.verifyWebhook("{}", new Headers()).ok).toBe(false);
    await expect(
      provider.createCheckout({
        reference: "ref_1",
        amountKobo: 500_000,
        currency: "NGN",
        email: "giver@example.com",
        description: "Test gift",
        returnUrl: "http://localhost:3000/order/ref_1",
        metadata: { reference: "ref_1" },
      }),
    ).rejects.toBeInstanceOf(ProviderNotConfirmedError);
  });

  it("creates a Bachs sandbox checkout session with decimal pricing and metadata", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          checkout_id: "chk_sandbox_123",
          status: "pending",
          checkout_url: "https://checkout.bachs.io/pay/chk_sandbox_123",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const provider = createBachsPaymentProvider({
      apiKey: "sk_sandbox_test_key",
      fetchFn: mockFetch,
    });

    const session = await provider.createCheckout({
      reference: "ord_abc_1",
      amountKobo: 865_000,
      currency: "NGN",
      email: "tunde@example.com",
      description: "Gumdrup gift for Adaeze",
      returnUrl: "http://localhost:3000/order/ord_abc_1",
      metadata: { packageId: "pkg_1", payerType: "giver" },
    });

    expect(capturedUrl).toBe("https://sandbox-api.bachs.io/v1/checkout-sessions");
    expect(capturedHeaders.Authorization).toBe("Bearer sk_sandbox_test_key");
    expect(capturedHeaders["Idempotency-Key"]).toBe("ord_abc_1");
    expect(capturedBody.pricing).toEqual({ amount: "8650.00", currency: "NGN" });
    expect(capturedBody.customer).toEqual({ email: "tunde@example.com" });
    expect(capturedBody.success_url).toBe("http://localhost:3000/order/ord_abc_1");
    expect(capturedBody.metadata).toMatchObject({
      reference: "ord_abc_1",
      packageId: "pkg_1",
      payerType: "giver",
    });

    expect(session).toEqual({
      providerSessionId: "chk_sandbox_123",
      checkoutUrl: "https://checkout.bachs.io/pay/chk_sandbox_123",
    });
  });

  it("verifies X-Bachs-Signature and normalizes collection.succeeded, checkout.completed, and collection.failed", () => {
    const secret = "whsec_test_secret_123";
    const provider = createBachsPaymentProvider({
      webhookSecret: secret,
      now: () => fixedNow,
    });

    // 1. collection.succeeded
    const successBody = JSON.stringify({
      id: "evt_col_1",
      type: "collection.succeeded",
      data: {
        charge_id: "chg_999",
        checkout_id: "chk_123",
        amount: "8650.00",
        currency: "NGN",
        metadata: { reference: "ord_abc_1" },
      },
    });
    const successSig = signBachsWebhookBody(successBody, fixedTs, secret);
    const verifiedSuccess = provider.verifyWebhook(
      successBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: fixedTs,
        [BACHS_SIGNATURE_HEADER]: successSig,
      }),
    );

    expect(verifiedSuccess).toEqual({
      ok: true,
      event: {
        eventId: "evt_col_1",
        type: "payment.succeeded",
        reference: "ord_abc_1",
        amountKobo: 865_000,
        providerPaymentId: "chg_999",
      },
    });

    // 1b. collection.succeeded carrying processor fee & net settlement amount
    const withFeeBody = JSON.stringify({
      id: "evt_col_fee_1",
      type: "collection.succeeded",
      data: {
        charge_id: "chg_fee_1",
        amount: "10500.00",
        fee: "157.50",
        currency: "NGN",
        metadata: { reference: "ord_fee_1" },
      },
    });
    const withFeeSig = signBachsWebhookBody(withFeeBody, fixedTs, secret);
    const verifiedFee = provider.verifyWebhook(
      withFeeBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: fixedTs,
        [BACHS_SIGNATURE_HEADER]: withFeeSig,
      }),
    );
    expect(verifiedFee).toEqual({
      ok: true,
      event: {
        eventId: "evt_col_fee_1",
        type: "payment.succeeded",
        reference: "ord_fee_1",
        amountKobo: 1_050_000,
        providerPaymentId: "chg_fee_1",
        processorChargeKobo: 15_750,
        netSettledKobo: 1_034_250,
      },
    });

    // 2. checkout.completed using X-Bachs-Signature-V2 header
    const completedBody = JSON.stringify({
      id: "evt_chk_2",
      type: "checkout.completed",
      data: {
        checkout_id: "chk_456",
        payment_status: "paid",
        amount_total: "11000.00",
        metadata: { reference: "ord_abc_2" },
      },
    });
    const completedSig = signBachsWebhookBody(completedBody, fixedTs, secret);
    const verifiedV2 = provider.verifyWebhook(
      completedBody,
      new Headers({
        [BACHS_SIGNATURE_V2_HEADER]: `t=${fixedTs},v1=${completedSig}`,
      }),
    );
    expect(verifiedV2).toEqual({
      ok: true,
      event: {
        eventId: "evt_chk_2",
        type: "payment.succeeded",
        reference: "ord_abc_2",
        amountKobo: 1_100_000,
        providerPaymentId: "chk_456",
      },
    });

    // 3. checkout.expired -> payment.failed
    const expiredBody = JSON.stringify({
      id: "evt_exp_3",
      type: "checkout.expired",
      data: {
        checkout_id: "chk_789",
        metadata: { reference: "ord_abc_3" },
      },
    });
    const expiredSig = signBachsWebhookBody(expiredBody, fixedTs, secret);
    const verifiedExpired = provider.verifyWebhook(
      expiredBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: fixedTs,
        [BACHS_SIGNATURE_HEADER]: expiredSig,
      }),
    );
    expect(verifiedExpired).toEqual({
      ok: true,
      event: {
        eventId: "evt_exp_3",
        type: "payment.failed",
        reference: "ord_abc_3",
        amountKobo: 0,
        providerPaymentId: "chk_789",
      },
    });

    // 4. Forged signature is rejected
    const forged = provider.verifyWebhook(
      successBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: fixedTs,
        [BACHS_SIGNATURE_HEADER]: "0".repeat(64),
      }),
    );
    expect(forged.ok).toBe(false);

    // 5. Stale timestamp (> 5 min old) is rejected against replay attacks
    const staleTs = String(Math.floor(fixedNow.getTime() / 1000) - 600);
    const staleSig = signBachsWebhookBody(successBody, staleTs, secret);
    const stale = provider.verifyWebhook(
      successBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: staleTs,
        [BACHS_SIGNATURE_HEADER]: staleSig,
      }),
    );
    expect(stale.ok).toBe(false);

    // 6. Signed non-payment events (e.g. refund.created) are acknowledged as ignored
    const refundEventBody = JSON.stringify({
      id: "evt_ref_4",
      type: "refund.created",
      data: { refund_id: "ref_123" },
    });
    const refundSig = signBachsWebhookBody(refundEventBody, fixedTs, secret);
    const ignored = provider.verifyWebhook(
      refundEventBody,
      new Headers({
        [BACHS_TIMESTAMP_HEADER]: fixedTs,
        [BACHS_SIGNATURE_HEADER]: refundSig,
      }),
    );
    expect(ignored).toEqual({
      ok: true,
      ignored: true,
      reason: "unsupported_event_refund.created",
    });
  });

  it("issues refunds via POST /v1/refunds with decimal amount", async () => {
    let capturedBody: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({ data: { refund_id: "ref_sandbox_99" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const provider = createBachsPaymentProvider({
      apiKey: "sk_sandbox_test_key",
      fetchFn: mockFetch,
    });

    const result = await provider.refund({
      reference: "ord_abc_1",
      providerPaymentId: "chg_999",
      amountKobo: 250_000,
      reason: "Delivery already covered",
    });

    expect(capturedBody).toEqual({
      charge_id: "chg_999",
      reference: "ord_abc_1",
      amount: "2500.00",
      reason: "Delivery already covered",
    });
    expect(result).toEqual({ providerRefundId: "ref_sandbox_99" });
  });
});
