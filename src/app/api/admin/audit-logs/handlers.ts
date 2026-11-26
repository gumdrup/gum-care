import { NextResponse } from "next/server";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  getRecentSettingsAuditLogs,
  type SettingsServiceDeps,
} from "@/lib/settings/service";

export async function handleGetAuditLogs(
  request: Request,
  deps: { auth?: AuthGuardDeps; settings?: SettingsServiceDeps } = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);

    const url = new URL(request.url);
    const limitParam = Number(url.searchParams.get("limit") ?? "25");
    const limit = Number.isFinite(limitParam) ? limitParam : 25;

    const auditLogs = await getRecentSettingsAuditLogs(limit, deps.settings);
    return NextResponse.json({ auditLogs }, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Unable to load audit logs.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
