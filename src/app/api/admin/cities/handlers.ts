import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listCitiesWithWaitlistCounts,
  saveAdminCity,
  type AdminCitiesDeps,
} from "@/lib/fulfilment/cities-admin";

export interface AdminCitiesHandlerDeps {
  guard?: AuthGuardDeps;
  cities?: AdminCitiesDeps;
}

function resolveOrigin(request: Request): string {
  const envUrl = process.env.AUTH_URL?.trim();
  if (envUrl) {
    try {
      return new URL(envUrl).origin;
    } catch {
      // fall through
    }
  }
  return new URL(request.url).origin;
}

export async function handleGetAdminCities(
  deps: AdminCitiesHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const cities = await listCitiesWithWaitlistCounts(deps.cities);
  return NextResponse.json({ cities }, { status: 200 });
}

export async function handlePostAdminCity(
  request: Request,
  deps: AdminCitiesHandlerDeps = {},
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
    const result = await saveAdminCity(
      raw,
      { userId: actor.userId, email: actor.email },
      { appOrigin: resolveOrigin(request) },
      deps.cities,
    );
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid city details." },
        { status: 400 },
      );
    }
    if (error instanceof Error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
