import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  submitPartnerApplication,
  type InquiriesServiceDeps,
} from "@/lib/inquiries/service";
import {
  getClientIp,
  publicFormLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

export async function handlePostPartnerApplication(
  request: Request,
  deps: InquiriesServiceDeps & { limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? publicFormLimiter;
  const decision = limiter.check(`partner-apply:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many submissions from this connection. Please wait a minute and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  try {
    const result = await submitPartnerApplication(raw, deps);
    return NextResponse.json(
      {
        ok: true,
        id: result.id,
        message:
          "Application received! Our partnerships team will review your store details and reach out within 24 hours.",
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Please check the form fields." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not submit your application right now. Please try again." },
      { status: 500 },
    );
  }
}
