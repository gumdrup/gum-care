import { NextResponse } from "next/server";
import { z } from "zod";
import {
  confirmCancelReminder,
  type ReminderServiceDeps,
} from "@/lib/reminders/service";

const cancelSchema = z.object({
  token: z.string().trim().min(10, "Cancellation token is required."),
});

/**
 * POST-only reminder cancellation. Opening the cancel page (GET) never mutates state,
 * so email link scanners cannot accidentally unsubscribe anyone.
 */
export async function handlePostCancelReminder(
  request: Request,
  deps: ReminderServiceDeps = {},
): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = cancelSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid token." },
      { status: 400 },
    );
  }

  const result = await confirmCancelReminder(parsed.data.token, deps);
  if (!result.ok) {
    return NextResponse.json({ error: result.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, kind: result.kind }, { status: 200 });
}
