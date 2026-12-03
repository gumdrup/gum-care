import { NextResponse } from "next/server";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  AccountLifecycleError,
  confirmOrResumeRecipientAccount,
} from "@/lib/lifecycle/dormancy";

/**
 * Lets a recipient confirm activity ("Keep my basket open") or self-resume an
 * auto-paused dormant basket. Admin-frozen or closed accounts cannot self-resume.
 */
export async function POST(): Promise<NextResponse> {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  try {
    const result = await confirmOrResumeRecipientAccount(actor.userId);
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof AccountLifecycleError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not update your basket status right now." },
      { status: 500 },
    );
  }
}
