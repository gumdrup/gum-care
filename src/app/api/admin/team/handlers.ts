import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listLocationAdmins,
  saveLocationAdmin,
  type TeamServiceDeps,
} from "@/lib/fulfilment/team";

export interface AdminTeamHandlerDeps {
  guard?: AuthGuardDeps;
  team?: TeamServiceDeps;
}

export async function handleGetAdminTeam(
  deps: AdminTeamHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const admins = await listLocationAdmins(deps.team);
  return NextResponse.json({ admins }, { status: 200 });
}

export async function handlePostAdminTeam(
  request: Request,
  deps: AdminTeamHandlerDeps = {},
): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root"] }, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const admin = await saveLocationAdmin(raw, actor.email, deps.team);
    return NextResponse.json({ admin }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid admin details." },
        { status: 400 },
      );
    }
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
