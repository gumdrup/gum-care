import { NextResponse } from "next/server";
import {
  lookupPublicListByUsername,
  type ProfileServiceDeps,
} from "@/lib/profile/service";
import {
  getClientIp,
  publicLookupLimiter,
  type RateLimiter,
} from "@/lib/rate-limit";

export async function handleGetPublicList(
  username: string,
  deps: ProfileServiceDeps & { request?: Request; limiter?: RateLimiter } = {},
): Promise<NextResponse> {
  if (deps.request) {
    const limiter = deps.limiter ?? publicLookupLimiter;
    const decision = limiter.check(`public-list:${getClientIp(deps.request.headers)}`);
    if (!decision.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        {
          status: 429,
          headers: {
            "Retry-After": String(decision.retryAfterSeconds),
            "X-Robots-Tag": "noindex, nofollow",
          },
        },
      );
    }
  }

  const result = await lookupPublicListByUsername(username, deps);

  if (result.kind === "redirect") {
    return NextResponse.json(
      { redirectTo: `/${result.targetUsername}` },
      {
        status: 308,
        headers: {
          Location: `/${result.targetUsername}`,
          "X-Robots-Tag": "noindex, nofollow",
        },
      },
    );
  }

  if (result.kind === "not_found") {
    return NextResponse.json(
      { error: "List not found." },
      { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: { "X-Robots-Tag": "noindex, nofollow" },
  });
}
