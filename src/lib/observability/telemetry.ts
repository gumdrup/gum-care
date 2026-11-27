import { redactSensitiveForLogs } from "@/lib/crypto/field-encryption";

const NIGERIAN_PHONE_PATTERN = /(?:\+?234|0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}/g;
const GENERIC_INTL_PHONE_PATTERN = /\+\d{10,15}\b/g;
const NUBAN_PATTERN = /\b\d{10}\b/g;
const CIPHERTEXT_PATTERN = /\bv1:[A-Za-z0-9+/=_-]+:[A-Za-z0-9+/=_-]+:[A-Za-z0-9+/=_-]+/g;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const EXTRA_SENSITIVE_KEYS =
  /(email|password|secret|token|cookie|authorization|deliverynote|recipientphone|giveremail|account)/i;

/**
 * Scrubs phone numbers, 10-digit NUBAN account numbers, encrypted blobs, and emails
 * out of arbitrary strings before they can reach logs or error monitoring.
 */
export function scrubSensitiveString(raw: string): string {
  return raw
    .replace(CIPHERTEXT_PATTERN, "[REDACTED_CIPHERTEXT]")
    .replace(NIGERIAN_PHONE_PATTERN, "[REDACTED_PHONE]")
    .replace(GENERIC_INTL_PHONE_PATTERN, "[REDACTED_PHONE]")
    .replace(NUBAN_PATTERN, "[REDACTED_ACCOUNT]")
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
}

/**
 * Deeply redacts addresses, phone numbers, bank details, emails, tokens, and secrets.
 * Guarantees no sensitive data enters structured logs, error monitors, or PostHog events.
 */
export function sanitizeForTelemetry(value: unknown): unknown {
  const firstPass = redactSensitiveForLogs(value);
  return deepScrub(firstPass);
}

function deepScrub(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubSensitiveString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => deepScrub(item));

  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubSensitiveString(value.message),
    };
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (EXTRA_SENSITIVE_KEYS.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = deepScrub(val);
    }
  }
  return out;
}

export interface SafeLogRecord {
  level: "info" | "warn" | "error";
  event: string;
  timestamp: string;
  context: Record<string, unknown>;
}

export function buildSafeLogRecord(
  level: "info" | "warn" | "error",
  event: string,
  context: Record<string, unknown> = {},
  now: Date = new Date(),
): SafeLogRecord {
  return {
    level,
    event: scrubSensitiveString(event),
    timestamp: now.toISOString(),
    context: sanitizeForTelemetry(context) as Record<string, unknown>,
  };
}

export function buildSafeErrorReport(
  event: string,
  error: unknown,
  context: Record<string, unknown> = {},
  now: Date = new Date(),
): SafeLogRecord {
  const errorPayload =
    error instanceof Error
      ? {
          name: error.name,
          message: scrubSensitiveString(error.message),
          stack: error.stack ? scrubSensitiveString(error.stack) : undefined,
        }
      : { message: scrubSensitiveString(String(error)) };

  return buildSafeLogRecord(
    "error",
    event,
    { ...context, error: errorPayload },
    now,
  );
}

export type PrdMetricEvent =
  | "list_created"
  | "gift_paid"
  | "package_delivered"
  | "reminder_sent"
  | "account_deleted";

export interface TelemetryDeps {
  fetchImpl?: typeof fetch;
  posthogApiKey?: string;
  posthogHost?: string;
  errorWebhookUrl?: string;
  now?: () => Date;
}

/**
 * Sends a redacted, non-PII product metric event to PostHog for the PRD success metrics.
 * Fails silently when POSTHOG_API_KEY is unset or when the network is unreachable.
 */
export async function trackPrdMetric(
  event: PrdMetricEvent,
  distinctId: string,
  properties: Record<string, unknown> = {},
  deps: TelemetryDeps = {},
): Promise<{ sent: boolean; payload: Record<string, unknown> }> {
  const safeProperties = sanitizeForTelemetry(properties) as Record<
    string,
    unknown
  >;
  const payload = {
    event,
    distinct_id: scrubSensitiveString(distinctId),
    properties: {
      ...safeProperties,
      app: "gumdrup",
    },
    timestamp: (deps.now ?? (() => new Date()))().toISOString(),
  };

  const apiKey = (deps.posthogApiKey ?? process.env.POSTHOG_API_KEY)?.trim();
  if (!apiKey) {
    return { sent: false, payload };
  }

  const host = (
    deps.posthogHost ??
    process.env.POSTHOG_HOST ??
    "https://eu.i.posthog.com"
  )
    .trim()
    .replace(/\/+$/, "");

  const fetchFn = deps.fetchImpl ?? fetch;
  try {
    await fetchFn(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey, ...payload }),
    });
    return { sent: true, payload };
  } catch {
    return { sent: false, payload };
  }
}

/**
 * Emits a strictly redacted error report to the configured monitoring webhook (if set).
 */
export async function reportMonitoredError(
  event: string,
  error: unknown,
  context: Record<string, unknown> = {},
  deps: TelemetryDeps = {},
): Promise<SafeLogRecord> {
  const report = buildSafeErrorReport(
    event,
    error,
    context,
    (deps.now ?? (() => new Date()))(),
  );

  const webhookUrl = (
    deps.errorWebhookUrl ?? process.env.ERROR_MONITOR_WEBHOOK_URL
  )?.trim();
  if (webhookUrl) {
    const fetchFn = deps.fetchImpl ?? fetch;
    try {
      await fetchFn(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(report),
      });
    } catch {
      // Never crash request handling on telemetry failure.
    }
  }

  return report;
}
