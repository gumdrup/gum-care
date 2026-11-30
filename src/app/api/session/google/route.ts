import { NextResponse } from "next/server";
import { signIn } from "@/lib/auth/config";
import { originPolicyFromEnv, safeCallbackUrl } from "@/lib/security/origins";

/**
 * Starts Google sign-in for the store and control apps: they navigate here, Google
 * runs as usual, and Auth.js returns the user to `callbackUrl` (trusted origins only).
 */
export async function GET(request: Request): Promise<NextResponse> {
  const raw = new URL(request.url).searchParams.get("callbackUrl");
  const redirectTo = safeCallbackUrl(raw, originPolicyFromEnv());
  const googleUrl = await signIn("google", { redirectTo, redirect: false });
  return NextResponse.redirect(googleUrl);
}
