import { NextResponse } from "next/server";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import { listAdminWaitlist, type AdminWaitlistDeps } from "@/lib/admin/waitlist";

export interface AdminWaitlistHandlerDeps {
  guard?: AuthGuardDeps;
  waitlist?: AdminWaitlistDeps;
}

/** City waitlist signups for the control app. Root only (the list carries emails). */
export async function handleGetAdminWaitlist(
  request: Request,
  deps: AdminWaitlistHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
    const url = new URL(request.url);
    const view = await listAdminWaitlist(
      {
        city: url.searchParams.get("city"),
        cursor: url.searchParams.get("cursor"),
        limit: url.searchParams.get("limit"),
      },
      deps.waitlist,
    );
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load the waitlist right now." }, { status: 500 });
  }
}
