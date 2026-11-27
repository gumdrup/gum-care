import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  assignVendorToPackage,
  claimPackageForActor,
  getFulfilmentPackageDetail,
  overridePackageCommissionForRoot,
  updatePackageStatusForActor,
  type FulfilmentServiceDeps,
} from "@/lib/fulfilment/service";
import { FulfilmentError } from "@/lib/fulfilment/vendors";

export interface AdminPackageDetailHandlerDeps {
  guard?: AuthGuardDeps;
  fulfilment?: FulfilmentServiceDeps;
}

const packageActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim") }),
  z.object({
    action: z.literal("assign_vendor"),
    vendorId: z.string().trim().min(1, "Select a vendor."),
  }),
  z.object({
    action: z.literal("status"),
    status: z.enum(["packed", "out_for_delivery", "delivered", "failed"]),
    failureReason: z.string().trim().max(280).optional(),
  }),
  z.object({
    action: z.literal("override_commission"),
    commissionKobo: z.number().int().min(0).max(10_000_000),
  }),
]);

export async function handleGetAdminPackageDetail(
  packageId: string,
  deps: AdminPackageDetailHandlerDeps = {},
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

  try {
    const pkg = await getFulfilmentPackageDetail(actor, packageId, deps.fulfilment);
    return NextResponse.json({ package: pkg }, { status: 200 });
  } catch (error) {
    if (error instanceof FulfilmentError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    throw error;
  }
}

export async function handlePostAdminPackageAction(
  packageId: string,
  request: Request,
  deps: AdminPackageDetailHandlerDeps = {},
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
    const parsed = packageActionSchema.parse(raw);

    if (parsed.action === "claim") {
      const pkg = await claimPackageForActor(actor, packageId, deps.fulfilment);
      return NextResponse.json({ package: pkg }, { status: 200 });
    }

    if (parsed.action === "assign_vendor") {
      const pkg = await assignVendorToPackage(
        actor,
        packageId,
        parsed.vendorId,
        deps.fulfilment,
      );
      return NextResponse.json({ package: pkg }, { status: 200 });
    }

    if (parsed.action === "status") {
      const pkg = await updatePackageStatusForActor(
        actor,
        packageId,
        { status: parsed.status, failureReason: parsed.failureReason },
        deps.fulfilment,
      );
      return NextResponse.json({ package: pkg }, { status: 200 });
    }

    const override = await overridePackageCommissionForRoot(
      actor,
      packageId,
      parsed.commissionKobo,
      deps.fulfilment,
    );
    const pkg = await getFulfilmentPackageDetail(actor, packageId, deps.fulfilment);
    return NextResponse.json({ package: pkg, override }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid action payload." },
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
