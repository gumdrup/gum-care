import { NextResponse } from "next/server";
import {
  ONBOARDING_COOKIE_MAX_AGE_SECONDS,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/auth/signup-gate";

/**
 * Marks that the visitor has completed the guest list onboarding steps
 * and is ready to sign up to publish their list.
 */
export async function POST(): Promise<NextResponse> {
  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(ONBOARDING_COOKIE_NAME, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ONBOARDING_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}
