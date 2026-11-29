import crypto from "node:crypto";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type RecipientProfileDocument,
  type WhatsAppVerificationChallenge,
} from "@/lib/db/collections";
import {
  createMetaWhatsAppSender,
  WHATSAPP_TEMPLATES,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { parseAndValidatePhone } from "@/lib/phone/validate";

export class WhatsAppVerifyError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WhatsAppVerifyError";
    this.status = status;
    this.code = code;
  }
}

export const WHATSAPP_CODE_TTL_MS = 10 * 60 * 1000;
export const WHATSAPP_MAX_ATTEMPTS = 5;

function hashCode(code: string, salt: string): string {
  return crypto.scryptSync(code, salt, 32).toString("hex");
}

function constantTimeMatch(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface WhatsAppVerifyStore {
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  updateWhatsAppFields(
    userId: string,
    patch: Partial<
      Pick<
        RecipientProfileDocument,
        | "whatsappPhone"
        | "whatsappVerified"
        | "whatsappVerifiedAt"
        | "noWhatsappConfirmed"
        | "whatsappVerification"
      >
    >,
    now: Date,
  ): Promise<void>;
}

export function createMongoWhatsAppVerifyStore(): WhatsAppVerifyStore {
  return {
    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },
    async updateWhatsAppFields(userId, patch, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      await recipientProfiles.updateOne(
        { userId },
        {
          $set: {
            ...patch,
            updatedAt: now,
          },
        },
      );
    },
  };
}

export interface WhatsAppVerifyDeps {
  store?: WhatsAppVerifyStore;
  whatsapp?: WhatsAppSender;
  generateCode?: () => string;
  now?: () => Date;
}

export async function sendWhatsAppVerificationCode(
  userId: string,
  rawPhone: string,
  deps: WhatsAppVerifyDeps = {},
): Promise<{
  sent: boolean;
  pendingPhone: string;
  deliveryMode: "whatsapp" | "dev_fallback";
  devCode?: string;
}> {
  const checked = parseAndValidatePhone(rawPhone);
  if (!checked.ok) {
    throw new WhatsAppVerifyError(400, "INVALID_PHONE", checked.message);
  }

  const store = deps.store ?? createMongoWhatsAppVerifyStore();
  const profile = await store.findProfileByUserId(userId);
  if (!profile) {
    throw new WhatsAppVerifyError(
      404,
      "PROFILE_NOT_FOUND",
      "Save your details before verifying WhatsApp.",
    );
  }

  const now = (deps.now ?? (() => new Date()))();
  const code = (
    deps.generateCode ?? (() => String(crypto.randomInt(100_000, 1_000_000)))
  )();
  const salt = crypto.randomBytes(16).toString("hex");
  const challenge: WhatsAppVerificationChallenge = {
    pendingPhone: checked.e164,
    codeHash: hashCode(code, salt),
    salt,
    expiresAt: new Date(now.getTime() + WHATSAPP_CODE_TTL_MS),
    attempts: 0,
  };

  await store.updateWhatsAppFields(
    userId,
    {
      whatsappVerification: challenge,
    },
    now,
  );

  const sender = deps.whatsapp ?? createMetaWhatsAppSender();
  const res = await sender.send({
    toPhone: checked.e164,
    templateName: WHATSAPP_TEMPLATES.whatsappVerifyCode,
    templateParams: [code],
    templateButtons: [{ index: 0, subType: "url", text: code }],
    bodyText: `Your Gumdrup WhatsApp verification code is ${code}. It expires in 10 minutes.`,
  });

  if (res.sent) {
    return {
      sent: true,
      pendingPhone: checked.e164,
      deliveryMode: "whatsapp",
    };
  }

  if (res.reason === "not_configured" && process.env.NODE_ENV !== "production") {
    return {
      sent: true,
      pendingPhone: checked.e164,
      deliveryMode: "dev_fallback",
      devCode: code,
    };
  }

  const devDetail =
    process.env.NODE_ENV !== "production" && (res.errorDetail || res.reason)
      ? ` (Meta API: ${res.errorDetail ?? res.reason})`
      : "";

  throw new WhatsAppVerifyError(
    502,
    "WHATSAPP_SEND_FAILED",
    `Could not send WhatsApp code right now. Double-check the number or try again shortly.${devDetail}`,
  );
}

export async function verifyWhatsAppCode(
  userId: string,
  rawCode: string,
  deps: WhatsAppVerifyDeps = {},
): Promise<{ whatsappPhone: string }> {
  const cleaned = rawCode.replace(/\D/g, "");
  if (cleaned.length !== 6) {
    throw new WhatsAppVerifyError(
      400,
      "INVALID_CODE",
      "Enter the 6-digit verification code from WhatsApp.",
    );
  }

  const store = deps.store ?? createMongoWhatsAppVerifyStore();
  const now = (deps.now ?? (() => new Date()))();
  const profile = await store.findProfileByUserId(userId);
  const challenge = profile?.whatsappVerification;

  if (!challenge) {
    throw new WhatsAppVerifyError(
      400,
      "NO_ACTIVE_CODE",
      "Request a WhatsApp verification code first.",
    );
  }

  if (now.getTime() > new Date(challenge.expiresAt).getTime()) {
    await store.updateWhatsAppFields(
      userId,
      { whatsappVerification: null },
      now,
    );
    throw new WhatsAppVerifyError(
      400,
      "CODE_EXPIRED",
      "That verification code expired. Request a new code.",
    );
  }

  const candidateHash = hashCode(cleaned, challenge.salt);
  if (!constantTimeMatch(candidateHash, challenge.codeHash)) {
    const nextAttempts = challenge.attempts + 1;
    await store.updateWhatsAppFields(
      userId,
      {
        whatsappVerification:
          nextAttempts >= WHATSAPP_MAX_ATTEMPTS
            ? null
            : { ...challenge, attempts: nextAttempts },
      },
      now,
    );
    throw new WhatsAppVerifyError(
      400,
      nextAttempts >= WHATSAPP_MAX_ATTEMPTS ? "TOO_MANY_ATTEMPTS" : "WRONG_CODE",
      nextAttempts >= WHATSAPP_MAX_ATTEMPTS
        ? "Too many incorrect attempts. Request a fresh code."
        : "That 6-digit code is incorrect.",
    );
  }

  await store.updateWhatsAppFields(
    userId,
    {
      whatsappPhone: challenge.pendingPhone,
      whatsappVerified: true,
      whatsappVerifiedAt: now,
      noWhatsappConfirmed: false,
      whatsappVerification: null,
    },
    now,
  );

  return { whatsappPhone: challenge.pendingPhone };
}

export async function confirmNoWhatsApp(
  userId: string,
  deps: WhatsAppVerifyDeps = {},
): Promise<{ noWhatsappConfirmed: true }> {
  const store = deps.store ?? createMongoWhatsAppVerifyStore();
  const now = (deps.now ?? (() => new Date()))();
  const profile = await store.findProfileByUserId(userId);
  if (!profile) {
    throw new WhatsAppVerifyError(
      404,
      "PROFILE_NOT_FOUND",
      "Save your details first.",
    );
  }

  await store.updateWhatsAppFields(
    userId,
    {
      whatsappPhone: null,
      whatsappVerified: false,
      whatsappVerifiedAt: null,
      noWhatsappConfirmed: true,
      whatsappVerification: null,
    },
    now,
  );

  return { noWhatsappConfirmed: true };
}
