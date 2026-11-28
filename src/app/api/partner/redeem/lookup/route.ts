import { NextResponse } from "next/server";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import {
  CarePassError,
  lookupPassForCashier,
} from "@/lib/care-pass/service";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      rawCodeOrQr?: string;
      storeId?: string;
    };
    await requirePartnerStoreStaff(body.storeId);
    const result = await lookupPassForCashier(body.rawCodeOrQr ?? "");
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
    return NextResponse.json(
      { error: "Could not look up Care Pass right now." },
      { status: 500 },
    );
  }
}
