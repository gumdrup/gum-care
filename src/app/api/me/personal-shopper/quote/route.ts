import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  PersonalShopperError,
  quotePersonalShopperDispatch,
} from "@/lib/personal-shopper/service";

/** Live dispatch quote: delivery cost recomputed for the address, what credit covers, and any balance the store will collect. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body = (await request.json()) as { orderId?: unknown; location?: unknown; customLocation?: unknown };
    const quote = await quotePersonalShopperDispatch(actor.userId, {
      orderId: body.orderId,
      customLocation: body.customLocation ?? body.location ?? null,
    });
    return NextResponse.json({ ok: true, quote }, { status: 200 });
  } catch (error) {
    if (error instanceof PersonalShopperError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid drop-off location." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not calculate delivery price right now." }, { status: 500 });
  }
}
