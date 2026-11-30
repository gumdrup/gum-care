import { NextResponse, type NextRequest } from "next/server";
import { isTrustedOrigin, originPolicyFromEnv } from "@/lib/security/origins";

/**
 * CORS for /api/*. The store (store.gumdrup.com) and control (control.gumdrup.com)
 * apps call this API cross-origin with the Gumdrup session cookie.
 *
 * - Webhooks are exempt: providers call them server to server, and each webhook
 *   checks its own signature.
 * - No Origin header: passes through (Vercel cron, server-to-server calls, and the
 *   site's own same-origin GETs, which browsers send without an Origin).
 * - Same origin, or a trusted *.gumdrup.com origin: allowed, with CORS headers for
 *   cross-origin callers.
 * - Any other Origin: 403, so a foreign site can never drive the API with a
 *   signed-in user's cookie.
 */
const policy = originPolicyFromEnv();

const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Content-Type, Authorization, X-Requested-With";

function corsHeaders(origin: string): Headers {
  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return headers;
}

export function middleware(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith("/api/webhooks/")) {
    return NextResponse.next();
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    return NextResponse.next();
  }

  const sameOrigin = origin === request.nextUrl.origin;
  if (!sameOrigin && !isTrustedOrigin(origin, policy)) {
    return NextResponse.json(
      { error: "This origin is not allowed to call the Gumdrup API.", code: "ORIGIN_FORBIDDEN" },
      { status: 403, headers: { Vary: "Origin" } },
    );
  }

  if (sameOrigin) {
    return NextResponse.next();
  }

  if (request.method === "OPTIONS") {
    return new NextResponse(null, { status: 204, headers: corsHeaders(origin) });
  }

  const response = NextResponse.next();
  corsHeaders(origin).forEach((value, key) => response.headers.set(key, value));
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
