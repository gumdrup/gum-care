import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import {
  CarePassError,
  verifyRedemptionPin,
} from "@/lib/care-pass/service";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      redemptionId?: string;
      storeId?: string;
      pin?: string;
    };
    const staff = await requirePartnerStoreStaff(body.storeId);
    const receipt = await verifyRedemptionPin({
      redemptionId: body.redemptionId,
      storeId: staff.activeStore.id,
      pin: body.pin,
    });
    return NextResponse.json(receipt);
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    if (error instanceof CarePassError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Enter the 4-digit PIN." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not verify PIN right now." },
      { status: 500 },
    );
  }
}
