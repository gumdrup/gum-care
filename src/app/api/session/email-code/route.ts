import { AuthError } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { signIn } from "@/lib/auth/config";
import { emailSchema } from "@/lib/auth/email-code";
import { getClientIp, signInLimiter } from "@/lib/rate-limit";

const bodySchema = z.object({
  email: emailSchema,
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your email."),
});

const INVALID = { error: "That 6-digit code is incorrect or expired. Check it or send a new code.", code: "INVALID_CODE" };

/**
 * Signs in with an email code from the store and control apps' own login screens.
 * Request the code first with POST /api/auth/email-code/request. On success this
 * sets the same Auth.js session cookie the main site uses.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const decision = signInLimiter.check(`signin-verify:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute and try again.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(decision.retryAfterSeconds) } },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check your email and code." }, { status: 400 });
  }

  try {
    const redirectUrl = await signIn("email-code", { ...parsed.data, redirect: false });
    if (typeof redirectUrl === "string" && redirectUrl.includes("error=")) {
      return NextResponse.json(INVALID, { status: 401 });
    }
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthError) return NextResponse.json(INVALID, { status: 401 });
    return NextResponse.json({ error: "Could not verify your code right now. Please try again." }, { status: 500 });
  }
}
