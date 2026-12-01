import { NextResponse } from "next/server";
import { publishOrderChanged } from "@/lib/realtime/publish";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { decideTillSpend, TillSpendError } from "@/lib/personal-shopper/till-spend";

/**
 * She approves or declines the till spend a store submitted for her delivery.
 * Body: { decision: "approve" | "decline", orderId, submittedAt, reason? }.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await getAuthenticatedActor();
    if (!actor) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const body: unknown = await request.json().catch(() => null);
    const message = await decideTillSpend(body, actor.userId);
    const orderId = (body as { orderId?: unknown } | null)?.orderId;
    if (typeof orderId === "string") await publishOrderChanged(orderId, { tillSpend: true });
    return NextResponse.json({ ok: true, message }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TillSpendError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not save your answer right now." }, { status: 500 });
  }
}
