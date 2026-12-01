/** Worker / socket service settings. The rest (MONGODB_URI, SMTP_URL, …) is read by the shared app code. */
import { isTrustedOrigin, originPolicyFromEnv } from "@/lib/security/origins";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function redisUrl(): string {
  return required("REDIS_URL");
}

export function sharedSecret(): string {
  return required("WORKER_SHARED_SECRET");
}

export function port(fallback: number): number {
  const raw = Number(process.env.PORT);
  return Number.isInteger(raw) && raw > 0 ? raw : fallback;
}

export function concurrency(): number {
  const raw = Number(process.env.WORKER_CONCURRENCY);
  return Number.isInteger(raw) && raw > 0 ? raw : 2;
}

/** Browser origins allowed to open a socket: the same policy as Next's API CORS. */
export function isAllowedOrigin(origin: string | undefined): boolean {
  return isTrustedOrigin(origin, originPolicyFromEnv());
}
