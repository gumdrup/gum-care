export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string, nowMs?: number): RateLimitDecision;
  reset(): void;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

/**
 * Lightweight per-instance fixed-window rate limiter for public username lookups.
 * Keeps bounded memory by pruning expired buckets when the map grows.
 */
export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  maxEntries?: number;
}): RateLimiter {
  const buckets = new Map<string, Bucket>();
  const maxEntries = options.maxEntries ?? 10_000;

  function prune(nowMs: number): void {
    if (buckets.size < maxEntries) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAtMs <= nowMs) {
        buckets.delete(key);
      }
    }
    if (buckets.size >= maxEntries) {
      buckets.clear();
    }
  }

  return {
    check(key: string, nowMs = Date.now()): RateLimitDecision {
      prune(nowMs);
      const existing = buckets.get(key);
      if (!existing || existing.resetAtMs <= nowMs) {
        buckets.set(key, { count: 1, resetAtMs: nowMs + options.windowMs });
        return {
          allowed: true,
          remaining: Math.max(0, options.limit - 1),
          retryAfterSeconds: Math.ceil(options.windowMs / 1000),
        };
      }

      if (existing.count >= options.limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
        };
      }

      existing.count += 1;
      return {
        allowed: true,
        remaining: Math.max(0, options.limit - existing.count),
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
      };
    },

    reset(): void {
      buckets.clear();
    },
  };
}

export function getClientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

/** Shared limiter for public /[username] and username lookup endpoints (60/min/IP). */
export const publicLookupLimiter = createRateLimiter({
  limit: 60,
  windowMs: 60_000,
});

/** Sign-in email code requests (10/min/IP). */
export const signInLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
});

/** Checkout initiation endpoints (20/min/IP). */
export const checkoutLimiter = createRateLimiter({
  limit: 20,
  windowMs: 60_000,
});

/** Payment webhook ingress (120/min/IP to allow provider retries while blocking floods). */
export const webhookLimiter = createRateLimiter({
  limit: 120,
  windowMs: 60_000,
});

/** Public contact and partner application forms (10/min/IP). */
export const publicFormLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
});
