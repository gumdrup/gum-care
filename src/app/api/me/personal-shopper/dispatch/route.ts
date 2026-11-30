import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { createDeliveryShortfallCheckout, GiftingError } from "@/lib/gifting/service";
import {
  initiatePersonalShopperDispatch,
  PersonalShopperError,
} from "@/lib/personal-shopper/service";

function resolveReturnOrigin(request: Request): string {
  const configured = process.env.AUTH_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to request origin.
    }
  }
  return new URL(request.url).origin;
}

/**
 * She sends her delivery to the store. Delivery credit pays first; when it does not
 * cover concierge + the delivery cost recomputed for this address, we start a split
 * checkout for the shortfall (100% to the store) and dispatch once it is paid.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body: unknown = await request.json();
    const result = await initiatePersonalShopperDispatch(actor.userId, body);
    if (result.status === "dispatched") {
      return NextResponse.json(
        { ok: true, requiresTopUp: false, dispatched: true, status: result.order.status },
        { status: 200 },
      );
    }
    const checkout = await createDeliveryShortfallCheckout({
      ownerUserId: actor.userId,
      ownerEmail: actor.email,
      dispatch: body,
      returnOrigin: resolveReturnOrigin(request),
    });
    return NextResponse.json(
      {
        ok: true,
        requiresTopUp: true,
        deltaKobo: checkout.shortfallKobo,
        checkoutUrl: checkout.checkoutUrl,
        reference: checkout.reference,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof PersonalShopperError || error instanceof GiftingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Check your delivery details." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not send your delivery right now." }, { status: 500 });
  }
}
