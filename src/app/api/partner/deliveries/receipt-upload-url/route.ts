import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/auth/guard";
import {
  createTillReceiptUploadUrl,
  PresignUploadError,
} from "@/lib/media/r2-presign";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      storeId?: string;
      contentType?: string;
      sizeBytes?: number;
    };
    await requirePartnerStoreStaff(body.storeId);
    const signed = await createTillReceiptUploadUrl({
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
    });
    return NextResponse.json(signed, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid receipt photo." },
        { status: 400 },
      );
    }
    if (error instanceof PresignUploadError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: "Could not prepare till receipt upload." },
      { status: 500 },
    );
  }
}
