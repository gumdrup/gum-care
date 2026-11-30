import { NextResponse } from "next/server";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import { loadAdminOverview, type AdminOverviewView } from "@/lib/admin/overview-view";

export interface AdminOverviewHandlerDeps {
  guard?: AuthGuardDeps;
  load?: (isRoot: boolean) => Promise<AdminOverviewView>;
}

/** Overview for the control app. Root and support staff; financials are Root only. */
export async function handleGetAdminOverview(deps: AdminOverviewHandlerDeps = {}): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root", "location_admin"] }, deps.guard);
    const view = await (deps.load ?? loadAdminOverview)(actor.role === "root");
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load the overview right now." }, { status: 500 });
  }
}
