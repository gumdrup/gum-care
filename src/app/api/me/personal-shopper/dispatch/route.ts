import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  createDeliveryAddressTopUpCheckout,
  GiftingError,
} from "@/lib/gifting/service";
import {
  initiatePersonalShopperDispatch,
  PersonalShopperError,
  quotePersonalShopperDropoff,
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

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body = (await request.json()) as {
      orderId?: string;
      closeCycleEarly?: boolean;
      customLocation?: {
        formattedAddress: string;
        area: string;
        city: string;
        lat: number;
        lng: number;
      } | null;
    };

    if (body.customLocation && body.orderId) {
      const quote = await quotePersonalShopperDropoff(actor.userId, {
        orderId: body.orderId,
        location: body.customLocation,
      });
      if (!quote.inRange) {
        return NextResponse.json(
          {
            error: `That address is outside this store's ${quote.maxDeliveryRadiusKm} km delivery radius. Pick a closer drop-off or use your original address.`,
            code: "OUT_OF_RANGE",
          },
          { status: 400 },
        );
      }
      if (quote.deltaKobo > 0) {
        const topUp = await createDeliveryAddressTopUpCheckout({
          ownerUserId: actor.userId,
          ownerEmail: actor.email,
          orderId: body.orderId,
          customLocation: body.customLocation,
          returnOrigin: resolveReturnOrigin(request),
        });
        return NextResponse.json(
          {
            ok: true,
            requiresTopUp: true,
            deltaKobo: topUp.deltaKobo,
            checkoutUrl: topUp.checkoutUrl,
            reference: topUp.reference,
          },
          { status: 200 },
        );
      }
    }

    const result = await initiatePersonalShopperDispatch(actor.userId, body);
    return NextResponse.json(
      {
        ok: true,
        requiresTopUp: false,
        dispatched: result.dispatched,
        status: result.order.status,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof PersonalShopperError || error instanceof GiftingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Check your delivery details." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not initiate delivery right now." },
      { status: 500 },
    );
  }
}
