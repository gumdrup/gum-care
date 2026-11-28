import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  getOwnerHistory,
  updateOwnerPreferences,
  type RecordsServiceDeps,
} from "@/lib/records/service";

export interface OwnerHistoryHandlerDeps {
  guard?: AuthGuardDeps;
  records?: RecordsServiceDeps;
}

const preferencesSchema = z.object({
  showTopCarerPublicly: z.boolean().optional(),
  selfBuyOptedIn: z.boolean().optional(),
  selfBuyWhatsappOptedIn: z.boolean().optional(),
});

export async function handleGetOwnerHistory(
  deps: OwnerHistoryHandlerDeps = {},
): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor({}, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const history = await getOwnerHistory(actor.userId, deps.records);
  return NextResponse.json(history, { status: 200 });
}

export async function handlePatchOwnerPreferences(
  request: Request,
  deps: OwnerHistoryHandlerDeps = {},
): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor({}, deps.guard);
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

  const parsed = preferencesSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid preferences update." },
      { status: 400 },
    );
  }

  const history = await updateOwnerPreferences(
    actor.userId,
    parsed.data,
    deps.records,
  );
  return NextResponse.json(history, { status: 200 });
}
