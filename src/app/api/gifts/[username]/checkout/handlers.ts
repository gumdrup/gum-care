import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { readHoldTokenFromRequest } from "@/lib/gifting/hold-cookie";
import {
  createCheckout,
  GiftingError,
  type GiftingDeps,
} from "@/lib/gifting/service";
import {
  checkoutLimiter,
  getClientIp,
  type RateLimiter,
} from "@/lib/rate-limit";

const NOINDEX_HEADERS = { "X-Robots-Tag": "noindex, nofollow" } as const;

function resolveReturnOrigin(request: Request): string {
  const configured = process.env.AUTH_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to request URL.
    }
  }
  return new URL(request.url).origin;
}

export async function handlePostCheckout(
  username: string,
  request: Request,
  deps: GiftingDeps & { limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? checkoutLimiter;
  const decision = limiter.check(`checkout:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many checkout requests. Please wait a moment and try again.",
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: {
          ...NOINDEX_HEADERS,
          "Retry-After": String(decision.retryAfterSeconds),
        },
      },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const wantsPersonalShopperOnly =
    typeof raw === "object" &&
    raw !== null &&
    "includePersonalShopper" in raw &&
    (raw as { includePersonalShopper?: unknown }).includePersonalShopper === true;

  const token = readHoldTokenFromRequest(request);
  if (!token && !wantsPersonalShopperOnly) {
    return NextResponse.json(
      { error: "Your cart is empty. Pick an item to gift first.", code: "EMPTY_CART" },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  try {
    const result = await createCheckout(
      username,
      token ?? "",
      raw,
      { returnOrigin: resolveReturnOrigin(request) },
      deps,
    );
    return NextResponse.json(result, { status: 200, headers: NOINDEX_HEADERS });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "Please check the form details.",
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400, headers: NOINDEX_HEADERS },
      );
    }
    if (error instanceof GiftingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: NOINDEX_HEADERS },
      );
    }
    throw error;
  }
}
