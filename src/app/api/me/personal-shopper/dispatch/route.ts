import { NextResponse } from "next/server";
import { publishOrderChanged } from "@/lib/realtime/publish";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  initiatePersonalShopperDispatch,
  PersonalShopperError,
} from "@/lib/personal-shopper/service";

/**
 * She sends her delivery to the store. Delivery credit pays for concierge + the delivery cost
 * recomputed for this address as far as it goes; any balance the store collects from her by phone.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body: unknown = await request.json();
    const result = await initiatePersonalShopperDispatch(actor.userId, body);
    if (result.order._id) await publishOrderChanged(result.order._id.toHexString());
    return NextResponse.json(
      { ok: true, dispatched: true, status: result.order.status, balanceDueKobo: result.balanceDueKobo },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof PersonalShopperError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Check your delivery details." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not send your delivery right now." }, { status: 500 });
  }
}
