import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  FulfilmentError,
  listVendorsForActor,
  saveVendorForActor,
  type VendorServiceDeps,
} from "@/lib/fulfilment/vendors";

export interface AdminVendorsHandlerDeps {
  guard?: AuthGuardDeps;
  vendors?: VendorServiceDeps;
}

export async function handleGetAdminVendors(
  deps: AdminVendorsHandlerDeps = {},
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

  const vendors = await listVendorsForActor(actor, deps.vendors);
  return NextResponse.json({ vendors }, { status: 200 });
}

export async function handlePostAdminVendor(
  request: Request,
  deps: AdminVendorsHandlerDeps = {},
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

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const vendor = await saveVendorForActor(actor, raw, deps.vendors);
    return NextResponse.json({ vendor }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid vendor details." },
        { status: 400 },
      );
    }
    if (error instanceof FulfilmentError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    throw error;
  }
}
