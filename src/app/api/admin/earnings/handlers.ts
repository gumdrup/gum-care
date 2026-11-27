import { NextResponse } from "next/server";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  getEarningsSummaryForActor,
  type FulfilmentServiceDeps,
} from "@/lib/fulfilment/service";

export interface AdminEarningsHandlerDeps {
  guard?: AuthGuardDeps;
  fulfilment?: FulfilmentServiceDeps;
}

export async function handleGetAdminEarnings(
  deps: AdminEarningsHandlerDeps = {},
): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor(
      { allowedRoles: ["root", "location_admin"] },
      deps.guard,
    );
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const summary = await getEarningsSummaryForActor(actor, deps.fulfilment);
  return NextResponse.json(summary, { status: 200 });
}
