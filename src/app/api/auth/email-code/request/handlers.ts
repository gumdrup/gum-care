import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import {
  emailSchema,
  requestEmailSignInCode,
  type EmailCodeDeps,
} from "@/lib/auth/email-code";
import {
  isExistingAccountOrAdmin,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/auth/signup-gate";
import {
  getClientIp,
  signInLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

const requestBodySchema = z.object({
  email: emailSchema,
  intent: z.enum(["signin", "onboarding"]).default("signin"),
});

export interface RequestEmailCodeDeps extends EmailCodeDeps {
  checkExistingAccount?: (email: string) => Promise<boolean>;
  limiter?: RateLimiter;
}

function hasOnboardingCookie(request: Request): boolean {
  const cookieHeader = request.headers.get("cookie") ?? "";
  return cookieHeader
    .split(";")
    .some((part) => part.trim() === `${ONBOARDING_COOKIE_NAME}=1`);
}

export async function handleRequestEmailCode(
  request: Request,
  deps: RequestEmailCodeDeps = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? signInLimiter;
  const ipDecision = limiter.check(`signin:${getClientIp(request.headers)}`);
  if (!ipDecision.allowed) {
    return NextResponse.json(
      {
        error: "Too many sign-in attempts. Please wait a minute and try again.",
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipDecision.retryAfterSeconds) },
      },
    );
  }

  try {
    const rawBody: unknown = await request.json();
    const { email, intent } = requestBodySchema.parse(rawBody);

    const checkExisting = deps.checkExistingAccount ?? isExistingAccountOrAdmin;
    const isExisting = await checkExisting(email);

    if (intent === "signin" && !isExisting) {
      return NextResponse.json(
        {
          error:
            "No account found for that email. Create your list first to get started.",
          code: "SIGNUP_REQUIRES_LIST",
        },
        { status: 403 },
      );
    }

    if (intent === "onboarding" && !isExisting && !hasOnboardingCookie(request)) {
      return NextResponse.json(
        {
          error: "Complete your list setup before signing up.",
          code: "SIGNUP_REQUIRES_LIST",
        },
        { status: 403 },
      );
    }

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
