import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  submitContactInquiry,
  type InquiriesServiceDeps,
} from "@/lib/inquiries/service";
import {
  getClientIp,
  publicFormLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

export async function handlePostContactInquiry(
  request: Request,
  deps: InquiriesServiceDeps & { limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? publicFormLimiter;
  const decision = limiter.check(`contact:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many messages sent from this connection. Please wait a minute and try again.",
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
    const result = await submitContactInquiry(raw, deps);
    return NextResponse.json(
      {
        ok: true,
        id: result.id,
        message:
          "Thanks for reaching out — our team at Gumdrup has received your message and will reply shortly.",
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
      { error: "Could not send your message right now. Please try again." },
      { status: 500 },
    );
  }
}
