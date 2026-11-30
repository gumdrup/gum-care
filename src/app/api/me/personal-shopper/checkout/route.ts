import { NextResponse } from "next/server";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { createCheckoutForItems, GiftingError } from "@/lib/gifting/service";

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
      return NextResponse.json(
        { error: "Please sign in to book Personal Shopper & Delivery." },
        { status: 401 },
      );
    }
    const body = (await request.json().catch(() => ({}))) as { basketId?: unknown };
    const basketId = typeof body.basketId === "string" ? body.basketId : null;
    if (!basketId) {
      return NextResponse.json({ error: "Choose which basket to deliver." }, { status: 400 });
    }
    const result = await createCheckoutForItems({
      username: "",
      basketId,
      ownerUserId: actor.userId,
      productIds: [],
      includePersonalShopper: true,
      payerType: "owner",
      email: actor.email,
      returnOrigin: resolveReturnOrigin(request),
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof GiftingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Please sign in to book Personal Shopper & Delivery." },
      { status: 401 },
    );
  }
}
