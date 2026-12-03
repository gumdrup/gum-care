import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import {
  requestWhatsAppSignInCode,
  whatsappIdentifierSchema,
} from "@/lib/auth/whatsapp-code";
import { WhatsAppVerifyError } from "@/lib/profile/whatsapp-verify";
import { getClientIp, signInLimiter } from "@/lib/rate-limit";

const bodySchema = z.object({
  identifier: whatsappIdentifierSchema,
});

export async function POST(request: Request): Promise<NextResponse> {
  const decision = signInLimiter.check(`signin-wa:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many recovery attempts. Please wait a minute and try again.",
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  try {
    const raw: unknown = await request.json();
    const { identifier } = bodySchema.parse(raw);
    const result = await requestWhatsAppSignInCode(identifier);
    return NextResponse.json(
      {
        ok: true,
        message:
          "If that WhatsApp number or username matches a verified Gumdrup account, we sent a 6-digit sign-in code on WhatsApp.",
        ...(result.devCode ? { devCode: result.devCode } : {}),
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Enter your verified WhatsApp number or username." },
        { status: 400 },
      );
    }
    if (error instanceof WhatsAppVerifyError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Unable to send a WhatsApp sign-in code right now." },
      { status: 500 },
    );
  }
}
