export function parseRootAdminEmails(raw: string | undefined): Set<string> {
  if (!raw) {
    return new Set();
  }

  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0 && entry.includes("@")),
  );
}

export function getRootAdminEmails(): Set<string> {
  return parseRootAdminEmails(process.env.ROOT_ADMIN_EMAILS);
}

export function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getMongoUri(): string {
  return getRequiredEnv("MONGODB_URI");
}

export function getMongoDbName(): string {
  const explicit = process.env.MONGODB_DB_NAME?.trim();
  if (explicit) {
    return explicit;
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (uri) {
    try {
      const parsed = new URL(uri);
      const pathname = parsed.pathname.replace(/^\//, "").trim();
      if (pathname) {
        return pathname;
      }
    } catch {
      // Fall back to default db name when URI parsing cannot infer pathname.
    }
  }

  return "gumdrup";
}

export function getAuthSecret(): string {
  return getRequiredEnv("AUTH_SECRET");
}

export interface SmtpConfig {
  url: string;
  from: string;
}

export function getSmtpConfig(): SmtpConfig {
  const url = getRequiredEnv("SMTP_URL");
  const from = process.env.SMTP_FROM?.trim() || "Gumdrup <noreply@gumdrup.com>";
  return { url, from };
}

function appUrlFromEnv(raw: string | undefined, fallback: string): string {
  const value = raw?.trim();
  if (!value) return fallback;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
    }
  } catch {
    // Fall back below.
  }
  return fallback;
}

/** The store app (partner portal). Set STORE_APP_URL locally, e.g. http://localhost:5173. */
export function getStoreAppUrl(): string {
  return appUrlFromEnv(process.env.STORE_APP_URL, "https://store.gumdrup.com");
}

/** The control app (admin). Set CONTROL_APP_URL locally, e.g. http://localhost:5174. */
export function getControlAppUrl(): string {
  return appUrlFromEnv(process.env.CONTROL_APP_URL, "https://control.gumdrup.com");
}

/**
 * When `WAITLIST_MODE=true`, `/auth/signin` on the web app switches to a Join Waitlist
 * screen and the homepage hero shows "I own a beauty store" alongside "Build my basket".
 * Store Portal and Control login screens remain unaffected.
 */
export function isWaitlistMode(raw: string | undefined = process.env.WAITLIST_MODE): boolean {
  return raw?.trim().toLowerCase() === "true";
}
