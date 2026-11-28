import { NextResponse } from "next/server";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
} from "@/lib/auth/guard";
import {
  getActiveRequestForRecipient,
  getCarePassSummaryForOwner,
} from "@/lib/care-pass/service";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const actor = await requireActor();
    const [activeRequest, summary] = await Promise.all([
      getActiveRequestForRecipient(actor.userId),
      getCarePassSummaryForOwner(actor.userId),
    ]);
    return NextResponse.json({ activeRequest, summary });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Could not check Care Pass status right now." },
      { status: 500 },
    );
  }
}
