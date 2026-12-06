import { NextResponse } from "next/server";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import { parseOverviewRange, type OverviewRange } from "@/lib/admin/overview-range";
import { loadAdminOverview, type AdminOverviewView } from "@/lib/admin/overview-view";

export interface AdminOverviewHandlerDeps {
  guard?: AuthGuardDeps;
  load?: (isRoot: boolean, range: OverviewRange) => Promise<AdminOverviewView>;
}

/** Overview for the control app. Root and support staff; financials are Root only. `?range=7d|30d|90d|all`. */
export async function handleGetAdminOverview(
  request: Request,
  deps: AdminOverviewHandlerDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root", "location_admin"] }, deps.guard);
    const range = parseOverviewRange(new URL(request.url).searchParams.get("range"));
    const view = await (deps.load ?? ((isRoot, r) => loadAdminOverview(isRoot, r)))(actor.role === "root", range);
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load the overview right now." }, { status: 500 });
  }
}
