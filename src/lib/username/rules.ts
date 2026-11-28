export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;

export const RESERVED_USERNAMES = new Set<string>([
  "admin",
  "administrator",
  "login",
  "signin",
  "signup",
  "signout",
  "logout",
  "api",
  "settings",
  "checkout",
  "order",
  "orders",
  "cart",
  "help",
  "support",
  "about",
  "privacy",
  "terms",
  "contact",
  "refund-policy",
  "partner",
  "partners",
  "partner-with-us",
  "waitlist",
  "list",
  "lists",
  "my-list",
  "mylist",
  "dashboard",
  "onboarding",
  "account",
  "profile",
  "auth",
  "gumdrup",
  "root",
  "vendor",
  "vendors",
  "payables",
  "cities",
  "catalogue",
  "catalog",
  "health",
  "status",
  "public",
  "static",
  "assets",
  "brand",
  "images",
  "media",
  "webhooks",
  "webhook",
  "refund",
  "refunds",
  "reminders",
  "reminder",
  "self-buy",
  "cancel",
  "forbidden",
  "error",
  "_next",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
]);

/** Basic offensive-name blocklist checked case-insensitively against username tokens. */
const OFFENSIVE_SUBSTRINGS = [
  "fuck",
  "shit",
  "bitch",
  "cunt",
  "slut",
  "whore",
  "nigger",
  "nigga",
  "faggot",
  "retard",
  "rape",
  "nazi",
  "hitler",
  "porn",
  "pussy",
  "dickhead",
  "bastard",
  "asshole",
] as const;

export type UsernameValidationResult =
  | { ok: true; username: string; usernameNormalized: string }
  | { ok: false; code: "INVALID_FORMAT" | "RESERVED" | "OFFENSIVE"; message: string };

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): UsernameValidationResult {
  const normalized = normalizeUsername(raw);

  if (
    normalized.length < USERNAME_MIN_LENGTH ||
    normalized.length > USERNAME_MAX_LENGTH
  ) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message: `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`,
    };
  }

  if (!/^[a-z0-9._]+$/.test(normalized)) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message:
        "Username may only use lowercase letters, numbers, dots, and underscores.",
    };
  }

  if (
    normalized.startsWith(".") ||
    normalized.endsWith(".") ||
    normalized.includes("..")
  ) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message:
        "Username cannot start or end with a dot, or contain consecutive dots.",
    };
  }

  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      ok: false,
      code: "RESERVED",
      message: "That username is reserved. Please pick another one.",
    };
  }

  const compact = normalized.replace(/[._]/g, "");
  for (const term of OFFENSIVE_SUBSTRINGS) {
    if (normalized.includes(term) || compact.includes(term)) {
      return {
        ok: false,
        code: "OFFENSIVE",
        message: "That username is not allowed. Please choose another.",
      };
    }
  }

  return {
    ok: true,
    username: normalized,
    usernameNormalized: normalized,
  };
}

export function checkUsernameChangeCooldown(params: {
  lastChangedAt: Date | null;
  cooldownDays: number;
  now?: Date;
}): { allowed: true } | { allowed: false; nextAllowedAt: Date; daysRemaining: number } {
  if (!params.lastChangedAt) {
    return { allowed: true };
  }

  const now = params.now ?? new Date();
  const cooldownMs = params.cooldownDays * 24 * 60 * 60 * 1000;
  const nextAllowedMs = params.lastChangedAt.getTime() + cooldownMs;

  if (now.getTime() >= nextAllowedMs) {
    return { allowed: true };
  }

  const remainingMs = nextAllowedMs - now.getTime();
  const daysRemaining = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
  return {
    allowed: false,
    nextAllowedAt: new Date(nextAllowedMs),
    daysRemaining,
  };
}
