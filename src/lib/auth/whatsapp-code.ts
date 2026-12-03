import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getAuthSecret } from "@/lib/env";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type RecipientProfileDocument,
  type UserDocument,
  type WhatsAppLoginCodeDocument,
} from "@/lib/db/collections";
import {
  createMetaWhatsAppSender,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { parseAndValidatePhone } from "@/lib/phone/validate";
import { deliverWhatsAppCode } from "@/lib/profile/whatsapp-verify";
import { normalizeUsername } from "@/lib/username/rules";
import {
  generateSixDigitCode,
  safeCompareHex,
  sixDigitCodeSchema,
} from "./email-code";

export const WHATSAPP_LOGIN_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const WHATSAPP_LOGIN_MAX_ATTEMPTS = 5;

export const whatsappIdentifierSchema = z
  .string()
  .trim()
  .min(3, "Enter your verified WhatsApp phone number or Gumdrup username.")
  .max(64, "Enter a valid phone number or username.");

export interface StoredWhatsAppCode {
  id: string;
  userId: string;
  phoneE164: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface WhatsAppCodeStore {
  findVerifiedProfileByPhone(phoneE164: string): Promise<RecipientProfileDocument | null>;
  findVerifiedProfileByUsername(usernameNormalized: string): Promise<RecipientProfileDocument | null>;
  findUserById(userId: string): Promise<UserDocument | null>;
  touchUserWhatsAppSignIn(userId: string, now: Date): Promise<void>;
  createCode(record: Omit<WhatsAppLoginCodeDocument, "_id">): Promise<void>;
  findLatestActiveCode(userId: string, now: Date): Promise<StoredWhatsAppCode | null>;
  consumeCodeAtomically(id: string, codeHash: string, now: Date): Promise<boolean>;
  incrementAttempts(id: string): Promise<void>;
}

export function hashWhatsAppCode(userId: string, code: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`wa:${userId}:${code}`)
    .digest("hex");
}

export function createMongoWhatsAppCodeStore(): WhatsAppCodeStore {
  return {
    async findVerifiedProfileByPhone(phoneE164) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({
        whatsappVerified: true,
        whatsappPhone: phoneE164,
      });
    },

    async findVerifiedProfileByUsername(usernameNormalized) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({
        usernameNormalized,
        whatsappVerified: true,
        whatsappPhone: { $type: "string" },
      });
    },

    async findUserById(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const db = await getDb();
      const { users } = getCollections(db);
      return users.findOne({ _id: new ObjectId(userId) });
    },

    async touchUserWhatsAppSignIn(userId, now) {
      if (!ObjectId.isValid(userId)) return;
      const db = await getDb();
      const { users } = getCollections(db);
      await users.updateOne(
        { _id: new ObjectId(userId) },
        { $set: { lastAuthProvider: "whatsapp-code", lastActiveAt: now, updatedAt: now } },
      );
    },

    async createCode(record) {
      const db = await getDb();
      const { whatsappLoginCodes } = getCollections(db);
      await whatsappLoginCodes.updateMany(
        { userId: record.userId, consumedAt: null },
        { $set: { consumedAt: record.createdAt } },
      );
      await whatsappLoginCodes.insertOne(record);
    },

    async findLatestActiveCode(userId, now) {
      const db = await getDb();
      const { whatsappLoginCodes } = getCollections(db);
      const doc = await whatsappLoginCodes.findOne(
        { userId, consumedAt: null, expiresAt: { $gt: now } },
        { sort: { createdAt: -1 } },
      );
      if (!doc || !doc._id) return null;
      return {
        id: doc._id.toHexString(),
        userId: doc.userId,
        phoneE164: doc.phoneE164,
        codeHash: doc.codeHash,
        attempts: doc.attempts,
        maxAttempts: doc.maxAttempts,
        expiresAt: doc.expiresAt,
        consumedAt: doc.consumedAt,
        createdAt: doc.createdAt,
      };
    },

    async consumeCodeAtomically(id, codeHash, now) {
      if (!ObjectId.isValid(id)) return false;
      const db = await getDb();
      const { whatsappLoginCodes } = getCollections(db);
      const result = await whatsappLoginCodes.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          codeHash,
          consumedAt: null,
          expiresAt: { $gt: now },
          $expr: { $lt: ["$attempts", "$maxAttempts"] },
        },
        { $set: { consumedAt: now } },
        { returnDocument: "after" },
      );
      return result !== null;
    },

    async incrementAttempts(id) {
      if (!ObjectId.isValid(id)) return;
      const db = await getDb();
      const { whatsappLoginCodes } = getCollections(db);
      await whatsappLoginCodes.updateOne(
        { _id: new ObjectId(id) },
        { $inc: { attempts: 1 } },
      );
    },
  };
}

export interface WhatsAppCodeDeps {
  store?: WhatsAppCodeStore;
  whatsapp?: WhatsAppSender;
  secret?: string;
  now?: () => Date;
  generateCode?: () => string;
}

async function resolveVerifiedProfile(
  rawIdentifier: string,
  store: WhatsAppCodeStore,
): Promise<RecipientProfileDocument | null> {
  const cleaned = rawIdentifier.trim();
  const phone = parseAndValidatePhone(cleaned);
  if (phone.ok) {
    const byPhone = await store.findVerifiedProfileByPhone(phone.e164);
    if (byPhone) return byPhone;
  }
  const normalizedUsername = normalizeUsername(cleaned.replace(/^@+/, ""));
  if (normalizedUsername) {
    const byUsername = await store.findVerifiedProfileByUsername(normalizedUsername);
    if (byUsername) return byUsername;
  }
  return null;
}

/**
 * Issues a 6-digit WhatsApp sign-in code for account recovery when she lost or forgot
 * her login email. Never leaks whether an account exists or reveals her email.
 */
export async function requestWhatsAppSignInCode(
  rawIdentifier: string,
  deps: WhatsAppCodeDeps = {},
): Promise<{
  ok: true;
  sent: boolean;
  deliveryMode?: "whatsapp" | "dev_fallback";
  devCode?: string;
}> {
  const identifier = whatsappIdentifierSchema.parse(rawIdentifier);
  const store = deps.store ?? createMongoWhatsAppCodeStore();
  const now = (deps.now ?? (() => new Date()))();
  const secret = deps.secret ?? getAuthSecret();

  const profile = await resolveVerifiedProfile(identifier, store);
  if (!profile || !profile.whatsappVerified || !profile.whatsappPhone) {
    // Anti-enumeration: return neutral success without leaking account existence.
    return { ok: true, sent: false };
  }

  const code = (deps.generateCode ?? generateSixDigitCode)();
  const codeHash = hashWhatsAppCode(profile.userId, code, secret);
  const expiresAt = new Date(now.getTime() + WHATSAPP_LOGIN_TTL_MS);

  await store.createCode({
    userId: profile.userId,
    phoneE164: profile.whatsappPhone,
    codeHash,
    attempts: 0,
    maxAttempts: WHATSAPP_LOGIN_MAX_ATTEMPTS,
    expiresAt,
    consumedAt: null,
    createdAt: now,
  });

  const delivery = await deliverWhatsAppCode(
    deps.whatsapp ?? createMetaWhatsAppSender(),
    profile.whatsappPhone,
    code,
  );

  return {
    ok: true,
    sent: true,
    deliveryMode: delivery.deliveryMode,
    ...(delivery.devCode ? { devCode: delivery.devCode } : {}),
  };
}

export type VerifyWhatsAppCodeResult =
  | { ok: true; user: { id: string; email: string; name: string | null } }
  | { ok: false; reason: "invalid_input" | "not_found" | "expired" | "locked" | "mismatch" };

export async function verifyWhatsAppSignInCode(
  rawIdentifier: string,
  rawCode: string,
  deps: WhatsAppCodeDeps = {},
): Promise<VerifyWhatsAppCodeResult> {
  const idParsed = whatsappIdentifierSchema.safeParse(rawIdentifier);
  const codeParsed = sixDigitCodeSchema.safeParse(rawCode);
  if (!idParsed.success || !codeParsed.success) {
    return { ok: false, reason: "invalid_input" };
  }

  const store = deps.store ?? createMongoWhatsAppCodeStore();
  const now = (deps.now ?? (() => new Date()))();
  const secret = deps.secret ?? getAuthSecret();

  const profile = await resolveVerifiedProfile(idParsed.data, store);
  if (!profile) {
    return { ok: false, reason: "not_found" };
  }

  const active = await store.findLatestActiveCode(profile.userId, now);
  if (!active) {
    return { ok: false, reason: "expired" };
  }
  if (active.attempts >= active.maxAttempts) {
    return { ok: false, reason: "locked" };
  }

  const expectedHash = hashWhatsAppCode(profile.userId, codeParsed.data, secret);
  if (!safeCompareHex(active.codeHash, expectedHash)) {
    await store.incrementAttempts(active.id);
    return { ok: false, reason: "mismatch" };
  }

  const consumed = await store.consumeCodeAtomically(active.id, expectedHash, now);
  if (!consumed) {
    return { ok: false, reason: "expired" };
  }

  const user = await store.findUserById(profile.userId);
  if (!user) {
    return { ok: false, reason: "not_found" };
  }
  await store.touchUserWhatsAppSignIn(profile.userId, now);

  return {
    ok: true,
    user: {
      id: profile.userId,
      email: user.email,
      name: user.name ?? profile.name ?? null,
    },
  };
}
