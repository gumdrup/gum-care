import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  PersonalShopperError,
  quotePersonalShopperDropoff,
} from "@/lib/personal-shopper/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body = await request.json();
    const quote = await quotePersonalShopperDropoff(actor.userId, body);
    return NextResponse.json({ ok: true, quote }, { status: 200 });
  } catch (error) {
    if (error instanceof PersonalShopperError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid drop-off location." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not calculate delivery price right now." },
      { status: 500 },
    );
  }
}
