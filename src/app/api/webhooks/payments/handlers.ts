import { NextResponse } from "next/server";
import {
  handlePaymentWebhook,
  type GiftingDeps,
} from "@/lib/gifting/service";
import {
  getClientIp,
  webhookLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

export async function handlePostPaymentWebhook(
  request: Request,
  deps: GiftingDeps & { limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? webhookLimiter;
  const decision = limiter.check(`webhook:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded." },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  const rawBody = await request.text();
  const outcome = await handlePaymentWebhook(rawBody, request.headers, deps);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
