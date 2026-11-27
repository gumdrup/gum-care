import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  deleteOwnerAccountAndData,
  type RecordsServiceDeps,
} from "@/lib/records/service";

export interface DeleteAccountHandlerDeps {
  guard?: AuthGuardDeps;
  records?: RecordsServiceDeps;
}

const deleteSchema = z.object({
  confirm: z.literal("DELETE", {
    errorMap: () => ({ message: 'Type DELETE to confirm account deletion.' }),
  }),
});

export async function handleDeleteOwnerAccount(
  request: Request,
  deps: DeleteAccountHandlerDeps = {},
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

  const parsed = deleteSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Confirmation required." },
      { status: 400 },
    );
  }

  await deleteOwnerAccountAndData(actor.userId, deps.records);
  return NextResponse.json({ ok: true }, { status: 200 });
}
