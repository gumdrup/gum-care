import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import {
  emailSchema,
  requestEmailSignInCode,
  type EmailCodeDeps,
} from "@/lib/auth/email-code";

const requestBodySchema = z.object({
  email: emailSchema,
});

export async function handleRequestEmailCode(
  request: Request,
  deps: EmailCodeDeps = {},
): Promise<NextResponse> {
  try {
    const rawBody: unknown = await request.json();
    const { email } = requestBodySchema.parse(rawBody);
    const result = await requestEmailSignInCode(email, deps);

    return NextResponse.json(
      {
        ok: true,
        email: result.email,
        expiresAt: result.expiresAt.toISOString(),
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "Enter a valid email address.",
          code: "INVALID_EMAIL",
        },
        { status: 400 },
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON request body.", code: "INVALID_JSON" },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        error:
          "Could not send a sign-in code right now. Please try again shortly.",
        code: "EMAIL_SEND_FAILED",
      },
      { status: 500 },
    );
  }
}
