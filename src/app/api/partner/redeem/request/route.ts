import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import {
  CarePassError,
  initiateRedemptionRequest,
} from "@/lib/care-pass/service";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      rawCodeOrQr?: string;
      storeId?: string;
      amountKobo?: number;
    };
    const staff = await requirePartnerStoreStaff(body.storeId);
    const result = await initiateRedemptionRequest(
      {
        rawCodeOrQr: body.rawCodeOrQr,
        storeId: staff.activeStore.id,
        amountKobo: body.amountKobo,
      },
      staff.actor.email,
    );
    return NextResponse.json(result);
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
        { error: error.issues[0]?.message ?? "Check the till amount and code." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not submit redemption request right now." },
      { status: 500 },
    );
  }
}
