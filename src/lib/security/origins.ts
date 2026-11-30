/**
 * Which browser origins may call the Gumdrup API with credentials, and which
 * absolute URLs sign-in may send people back to.
 *
 * Trusted: https://gumdrup.com and any https://*.gumdrup.com (store., control.,
 * www.), plus exact origins in CORS_EXTRA_ORIGINS (e.g. a Vercel preview of the
 * store app). Outside production, http://localhost:<port> and 127.0.0.1 are
 * trusted too so the Vite dev servers can reach `next dev`.
 *
 * Edge-safe: used by middleware, so no Node APIs here.
 */

export const GUMDRUP_ROOT_DOMAIN = "gumdrup.com";

export interface OriginPolicy {
  allowLocalhost: boolean;
  extraOrigins: readonly string[];
}

export function parseOriginList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
}

export function originPolicyFromEnv(
  env: { NODE_ENV?: string; CORS_EXTRA_ORIGINS?: string } = process.env,
): OriginPolicy {
  return {
    allowLocalhost: env.NODE_ENV !== "production",
    extraOrigins: parseOriginList(env.CORS_EXTRA_ORIGINS),
  };
}

export function isTrustedOrigin(origin: string | null | undefined, policy: OriginPolicy): boolean {
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  // A real Origin header is scheme://host[:port] only. Reject "null", paths and userinfo.
  if (url.origin === "null" || url.origin !== origin.toLowerCase()) return false;

  if (policy.extraOrigins.includes(url.origin)) return true;

  const host = url.hostname;
  if (
    url.protocol === "https:" &&
    url.port === "" &&
    (host === GUMDRUP_ROOT_DOMAIN || host.endsWith(`.${GUMDRUP_ROOT_DOMAIN}`))
  ) {
    return true;
  }

  if (policy.allowLocalhost && url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) {
    return true;
  }

  return false;
}

/**
 * Where sign-in may redirect after success: a same-site path ("/partner"), or an
 * absolute URL on a trusted origin ("https://store.gumdrup.com/redeem"). Anything
 * else falls back, so the sign-in page can't be used as an open redirect.
 */
export function safeCallbackUrl(
  raw: string | null | undefined,
  policy: OriginPolicy,
  fallback = "/",
): string {
  const value = raw?.trim();
  if (!value) return fallback;
  if (value.startsWith("/")) {
    return value.startsWith("//") || value.startsWith("/\\") ? fallback : value;
  }
  try {
    const url = new URL(value);
    return isTrustedOrigin(url.origin, policy) ? url.href : fallback;
  } catch {
    return fallback;
  }
}
