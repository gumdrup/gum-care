import { NextResponse } from "next/server";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listFulfilmentPackages,
  type FulfilmentServiceDeps,
} from "@/lib/fulfilment/service";

export interface AdminPackagesHandlerDeps {
  guard?: AuthGuardDeps;
  fulfilment?: FulfilmentServiceDeps;
}

export async function handleGetAdminPackages(
  deps: AdminPackagesHandlerDeps = {},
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

  const packages = await listFulfilmentPackages(actor, deps.fulfilment);
  return NextResponse.json({ packages }, { status: 200 });
}
