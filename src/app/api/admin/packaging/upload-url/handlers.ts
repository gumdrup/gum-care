import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  createPackagingImageUploadUrl,
  PresignUploadError,
  type PresignSigner,
} from "@/lib/media/r2-presign";

export interface PackagingUploadUrlRouteDeps {
  auth?: AuthGuardDeps;
  signer?: PresignSigner;
}

export async function handleCreatePackagingUploadUrl(
  request: Request,
  deps: PackagingUploadUrlRouteDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    const body: unknown = await request.json();
    const result = await createPackagingImageUploadUrl(body, {
      signer: deps.signer,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    if (error instanceof PresignUploadError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "Invalid image upload request.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON body.", code: "INVALID_JSON" },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not prepare image upload.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
