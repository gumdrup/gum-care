import { NextResponse } from "next/server";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
} from "@/lib/auth/guard";
import { cancelRedemptionByRecipient } from "@/lib/care-pass/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireActor();
    const body = (await request.json().catch(() => ({}))) as {
      redemptionId?: string;
    };
    const redemptionId = body.redemptionId?.trim();
    if (!redemptionId) {
      return NextResponse.json(
        { error: "redemptionId is required." },
        { status: 400 },
      );
    }
    const cancelled = await cancelRedemptionByRecipient(
      actor.userId,
      redemptionId,
    );
    return NextResponse.json({ ok: true, cancelled });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Could not cancel request right now." },
      { status: 500 },
    );
  }
}
