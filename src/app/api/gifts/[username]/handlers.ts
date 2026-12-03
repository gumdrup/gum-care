import { NextResponse } from "next/server";
import { readHoldTokenFromRequest } from "@/lib/gifting/hold-cookie";
import { getGiftPage, type GiftingDeps } from "@/lib/gifting/service";
import {
  getClientIp,
  publicLookupLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

const NOINDEX_HEADERS = { "X-Robots-Tag": "noindex, nofollow" } as const;

export async function handleGetGiftPage(
  username: string,
  request: Request,
  options: { deps?: GiftingDeps; limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  const limiter = options.limiter ?? publicLookupLimiter;
  const decision = limiter.check(`gift:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      {
        status: 429,
        headers: {
          ...NOINDEX_HEADERS,
          "Retry-After": String(decision.retryAfterSeconds),
        },
      },
    );
  }

  const token = readHoldTokenFromRequest(request);
  const basketSlug = new URL(request.url).searchParams.get("basket")?.trim().slice(0, 40) || null;
  const result = await getGiftPage(username, token, options.deps, { basketSlug });

  if (result.kind === "redirect") {
    return NextResponse.json(
      { redirectTo: `/${result.targetUsername}` },
      {
        status: 308,
        headers: { ...NOINDEX_HEADERS, Location: `/${result.targetUsername}` },
      },
    );
  }

  if (result.kind === "not_found") {
    return NextResponse.json(
      { error: "List not found." },
      { status: 404, headers: NOINDEX_HEADERS },
    );
  }

  if (result.kind === "paused") {
    return NextResponse.json(
      {
        paused: true,
        closed: result.closed,
        error: result.closed
          ? "This basket is no longer active."
          : "This basket is currently paused and not accepting new gifts right now.",
      },
      { status: 409, headers: NOINDEX_HEADERS },
    );
  }

  return NextResponse.json(result.data, { status: 200, headers: NOINDEX_HEADERS });
}
