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
