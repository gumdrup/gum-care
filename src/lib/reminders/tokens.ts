import crypto from "node:crypto";
import { z } from "zod";
import { getAuthSecret } from "@/lib/env";

const DEFAULT_TOKEN_TTL_DAYS = 30;

const fillBasketPayloadSchema = z.object({
  purpose: z.literal("fill_basket"),
  username: z.string().min(1),
  ownerUserId: z.string().min(1),
  giverEmail: z.string().email(),
  productIds: z.array(z.string().min(1)).max(50),
  exp: z.number().int(),
});

const selfBuyPayloadSchema = z.object({
  purpose: z.literal("self_buy"),
  username: z.string().min(1),
  ownerUserId: z.string().min(1),
  ownerEmail: z.string().email(),
  exp: z.number().int(),
});

const cancelReminderPayloadSchema = z.object({
  purpose: z.literal("cancel_reminder"),
  kind: z.enum(["giver", "owner"]),
  ownerUserId: z.string().min(1),
  email: z.string().email(),
  exp: z.number().int(),
});

const reminderTokenPayloadSchema = z.discriminatedUnion("purpose", [
  fillBasketPayloadSchema,
  selfBuyPayloadSchema,
  cancelReminderPayloadSchema,
]);

export type FillBasketTokenPayload = z.infer<typeof fillBasketPayloadSchema>;
export type SelfBuyTokenPayload = z.infer<typeof selfBuyPayloadSchema>;
export type CancelReminderTokenPayload = z.infer<
  typeof cancelReminderPayloadSchema
>;
export type ReminderTokenPayload = z.infer<typeof reminderTokenPayloadSchema>;

function secretOf(override?: string): string {
  return override?.trim() || getAuthSecret();
}

function hmacSign(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`gumdrup-reminder-v1:${encodedPayload}`)
    .digest("base64url");
}

export function createReminderToken(
  payload:
    | Omit<FillBasketTokenPayload, "exp">
    | Omit<SelfBuyTokenPayload, "exp">
    | Omit<CancelReminderTokenPayload, "exp">,
  options: { secret?: string; now?: Date; ttlDays?: number } = {},
): string {
  const now = options.now ?? new Date();
  const ttlMs = (options.ttlDays ?? DEFAULT_TOKEN_TTL_DAYS) * 24 * 60 * 60 * 1000;
  const full = {
    ...payload,
    exp: Math.floor((now.getTime() + ttlMs) / 1000),
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = hmacSign(encoded, secretOf(options.secret));
  return `${encoded}.${sig}`;
}

export function verifyReminderToken<
  P extends ReminderTokenPayload["purpose"],
>(
  token: string,
  expectedPurpose: P,
  options: { secret?: string; now?: Date } = {},
): Extract<ReminderTokenPayload, { purpose: P }> | null {
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  let expectedSig: string;
  try {
    expectedSig = hmacSign(encoded, secretOf(options.secret));
  } catch {
    return null;
  }

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  const parsed = reminderTokenPayloadSchema.safeParse(parsedRaw);
  if (!parsed.success || parsed.data.purpose !== expectedPurpose) {
    return null;
  }

  const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (parsed.data.exp <= nowSec) {
    return null;
  }

  return parsed.data as Extract<ReminderTokenPayload, { purpose: P }>;
}
