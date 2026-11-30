import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { createRiderTopUpCheckout, GiftingError } from "@/lib/gifting/service";

const bodySchema = z.object({ orderId: z.string().trim().min(1) });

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

/** She pays the part of an approved rider fare top-up her delivery credit did not cover. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const { orderId } = bodySchema.parse(await request.json());
    const result = await createRiderTopUpCheckout({
      ownerUserId: actor.userId,
      ownerEmail: actor.email,
      psOrderId: orderId,
      returnOrigin: resolveReturnOrigin(request),
    });
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof GiftingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not start the payment right now." }, { status: 500 });
  }
}
