import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listRootVendorPayables,
  markVendorPayablePaidForRoot,
  type FulfilmentServiceDeps,
} from "@/lib/fulfilment/service";
import { FulfilmentError } from "@/lib/fulfilment/vendors";

export interface AdminPayablesHandlerDeps {
  guard?: AuthGuardDeps;
  fulfilment?: FulfilmentServiceDeps;
}

const markPaidSchema = z.object({
  payableId: z.string().trim().min(1, "Payable ID is required."),
  paymentReference: z
    .string()
    .trim()
    .min(2, "Enter the payment transfer reference.")
    .max(120),
});

export async function handleGetAdminPayables(
  deps: AdminPayablesHandlerDeps = {},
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

  const groups = await listRootVendorPayables(actor, deps.fulfilment);
  return NextResponse.json({ groups }, { status: 200 });
}

export async function handlePatchAdminPayable(
  request: Request,
  deps: AdminPayablesHandlerDeps = {},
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
    const parsed = markPaidSchema.parse(raw);
    const result = await markVendorPayablePaidForRoot(
      actor,
      parsed.payableId,
      parsed.paymentReference,
      deps.fulfilment,
    );
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid payment reference." },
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
