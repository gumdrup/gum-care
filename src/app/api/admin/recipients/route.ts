import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  AdminRecipientError,
  listAdminRecipients,
  runAdminRecipientAction,
  type AdminRecipientFilter,
} from "@/lib/admin/recipients";

const VALID_FILTERS = new Set<AdminRecipientFilter>([
  "all",
  "active",
  "paused_dormant",
  "frozen",
  "closed",
  "with_credits",
]);

export async function GET(request: Request): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim() ?? "";
  const rawStatus = (url.searchParams.get("status")?.trim() ?? "all") as AdminRecipientFilter;
  const status: AdminRecipientFilter = VALID_FILTERS.has(rawStatus) ? rawStatus : "all";

  const view = await listAdminRecipients({ query, status });
  return NextResponse.json(view, { status: 200 });
}

export async function POST(request: Request): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root"] });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const result = await runAdminRecipientAction(body, actor.email);
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Check the fields and try again." },
        { status: 400 },
      );
    }
    if (error instanceof AdminRecipientError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not update that recipient right now." },
      { status: 500 },
    );
  }
}
