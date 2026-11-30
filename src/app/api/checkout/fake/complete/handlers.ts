import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { handlePaymentWebhook, type GiftingDeps } from "@/lib/gifting/service";
import { createMongoGiftStore } from "@/lib/gifting/store";
import { getPaymentProviderName } from "@/lib/payments";
import { FAKE_SIGNATURE_HEADER, signFakeEvent } from "@/lib/payments/fake";

const fakeCompleteSchema = z.object({
  reference: z.string().trim().min(1),
  outcome: z.enum(["succeeded", "failed"]),
});

/**
 * Dev-only endpoint backing /checkout/fake/[reference].
 * Generates a real HMAC-signed webhook event and runs it through handlePaymentWebhook
 * so local development exercises the exact production webhook verification & settlement path.
 */
export async function handlePostFakeComplete(
  request: Request,
  deps: GiftingDeps = {},
): Promise<NextResponse> {
  if (
    process.env.NODE_ENV === "production" ||
    getPaymentProviderName() !== "fake"
  ) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = fakeCompleteSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payment outcome." }, { status: 400 });
  }

  const store = deps.store ?? createMongoGiftStore();
  const order = await store.findOrderByReference(parsed.data.reference);
  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  const eventId = `fake_evt_${parsed.data.reference}_${parsed.data.outcome}_${crypto.randomBytes(6).toString("hex")}`;
  const signed = signFakeEvent({
    eventId,
    type: parsed.data.outcome === "succeeded" ? "payment.succeeded" : "payment.failed",
    reference: order.reference,
    amountKobo: order.totalKobo,
    providerPaymentId: `fake_pay_${order.reference}`,
    // The simulator settles the split exactly as initialised.
    ...(parsed.data.outcome === "succeeded"
      ? {
          split: {
            status: "applied" as const,
            subaccountCode: order.splitSnapshot.subaccountCode,
            storeAmountKobo: order.splitSnapshot.storeShareKobo,
          },
        }
      : {}),
  });

  const headers = new Headers({
    "content-type": "application/json",
    [FAKE_SIGNATURE_HEADER]: signed.signature,
  });

  const outcome = await handlePaymentWebhook(signed.body, headers, deps);
  return NextResponse.json(
    {
      ...outcome.body,
      redirectUrl: `/order/${order.reference}`,
    },
    { status: outcome.status },
  );
}
