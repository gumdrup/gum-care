import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { z } from "zod";
import { getAuthSecret, getSmtpConfig } from "@/lib/env";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";

export const EMAIL_CODE_LENGTH = 6;
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.");

export const sixDigitCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from your email.");

export interface StoredEmailCode {
  id: string;
  email: string;
  emailNormalized: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface EmailCodeStore {
  createCode(record: Omit<StoredEmailCode, "id">): Promise<void>;
  findLatestActiveCode(
    emailNormalized: string,
    now: Date,
  ): Promise<StoredEmailCode | null>;
  consumeCodeAtomically(
    id: string,
    codeHash: string,
    now: Date,
  ): Promise<boolean>;
  incrementAttempts(id: string): Promise<void>;
}

export interface EmailCodeSender {
  sendSignInCode(params: {
    to: string;
    code: string;
    expiresMinutes: number;
  }): Promise<void>;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function generateSixDigitCode(): string {
  return crypto.randomInt(100_000, 1_000_000).toString();
}

export function hashEmailCode(
  emailNormalized: string,
  code: string,
  secret: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${emailNormalized}:${code}`)
    .digest("hex");
}

export function safeCompareHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createMongoEmailCodeStore(): EmailCodeStore {
  return {
    async createCode(record) {
      const db = await getDb();
      const { emailLoginCodes } = getCollections(db);

      // Invalidate any previously issued unconsumed codes for this address.
      await emailLoginCodes.updateMany(
        { emailNormalized: record.emailNormalized, consumedAt: null },
        { $set: { consumedAt: record.createdAt } },
      );

      await emailLoginCodes.insertOne({
        email: record.email,
        emailNormalized: record.emailNormalized,
        codeHash: record.codeHash,
        attempts: record.attempts,
        maxAttempts: record.maxAttempts,
        expiresAt: record.expiresAt,
        consumedAt: record.consumedAt,
        createdAt: record.createdAt,
      });
    },

    async findLatestActiveCode(emailNormalized, now) {
      const db = await getDb();
      const { emailLoginCodes } = getCollections(db);

      const doc = await emailLoginCodes.findOne(
        {
          emailNormalized,
          consumedAt: null,
          expiresAt: { $gt: now },
        },
        { sort: { createdAt: -1 } },
      );

      if (!doc || !doc._id) {
        return null;
      }

      return {
        id: doc._id.toHexString(),
        email: doc.email,
        emailNormalized: doc.emailNormalized,
        codeHash: doc.codeHash,
        attempts: doc.attempts,
        maxAttempts: doc.maxAttempts,
        expiresAt: doc.expiresAt,
        consumedAt: doc.consumedAt,
        createdAt: doc.createdAt,
      };
    },

    async consumeCodeAtomically(id, codeHash, now) {
      const { ObjectId } = await import("mongodb");
      const db = await getDb();
      const { emailLoginCodes } = getCollections(db);

      const result = await emailLoginCodes.findOneAndUpdate(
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
      const { ObjectId } = await import("mongodb");
      const db = await getDb();
      const { emailLoginCodes } = getCollections(db);

      await emailLoginCodes.updateOne(
        { _id: new ObjectId(id), consumedAt: null },
        { $inc: { attempts: 1 } },
      );
    },
  };
}

export function createSmtpEmailCodeSender(): EmailCodeSender {
  return {
    async sendSignInCode({ to, code, expiresMinutes }) {
      const { url, from } = getSmtpConfig();
      const transporter = nodemailer.createTransport(url);

      const text = [
        `Your Gumdrup sign-in code is: ${code}`,
        "",
        `It expires in ${expiresMinutes} minutes.`,
        "If you did not ask for this code, you can ignore this email.",
      ].join("\n");

      const html = `
        <div style="font-family: Onest, Arial, sans-serif; background: #FFF7F8; color: #3B1230; padding: 24px; border-radius: 16px; max-width: 460px;">
          <h1 style="margin: 0 0 12px; font-size: 20px; color: #3B1230;">Sign in to Gumdrup</h1>
          <p style="margin: 0 0 16px; color: #3B1230; line-height: 1.5;">Use this 6-digit code to sign in:</p>
          <div style="background: #F9DAE0; border-radius: 12px; padding: 16px; text-align: center; font-size: 28px; font-weight: 500; letter-spacing: 6px; color: #3B1230;">
            ${code}
          </div>
          <p style="margin: 16px 0 0; font-size: 13px; color: #7A5A68; line-height: 1.5;">
            This code expires in ${expiresMinutes} minutes. If you did not request it, you can safely ignore this message.
          </p>
        </div>
      `;

      await transporter.sendMail({
        from,
        to,
        subject: `Your Gumdrup sign-in code: ${code}`,
        text,
        html,
      });
    },
  };
}

export interface EmailCodeDeps {
  store?: EmailCodeStore;
  sender?: EmailCodeSender;
  secret?: string;
  now?: () => Date;
  generateCode?: () => string;
}

export async function requestEmailSignInCode(
  rawEmail: string,
  deps: EmailCodeDeps = {},
): Promise<{ email: string; expiresAt: Date }> {
  const emailNormalized = emailSchema.parse(rawEmail);
  const now = (deps.now ?? (() => new Date()))();
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_MS);
  const code = (deps.generateCode ?? generateSixDigitCode)();
  const secret = deps.secret ?? getAuthSecret();
  const codeHash = hashEmailCode(emailNormalized, code, secret);

  const store = deps.store ?? createMongoEmailCodeStore();
  const sender = deps.sender ?? createSmtpEmailCodeSender();

  await store.createCode({
    email: emailNormalized,
    emailNormalized,
    codeHash,
    attempts: 0,
    maxAttempts: EMAIL_CODE_MAX_ATTEMPTS,
    expiresAt,
    consumedAt: null,
    createdAt: now,
  });

  await sender.sendSignInCode({
    to: emailNormalized,
    code,
    expiresMinutes: Math.round(EMAIL_CODE_TTL_MS / 60_000),
  });

  return { email: emailNormalized, expiresAt };
}

export type VerifyEmailCodeResult =
  | { ok: true; email: string }
  | {
      ok: false;
      reason:
        | "INVALID_INPUT"
        | "NOT_FOUND_OR_EXPIRED"
        | "TOO_MANY_ATTEMPTS"
        | "INVALID_CODE";
    };

export async function verifyEmailSignInCode(
  rawEmail: string,
  rawCode: string,
  deps: Pick<EmailCodeDeps, "store" | "secret" | "now"> = {},
): Promise<VerifyEmailCodeResult> {
  const parsedEmail = emailSchema.safeParse(rawEmail);
  const parsedCode = sixDigitCodeSchema.safeParse(rawCode);
  if (!parsedEmail.success || !parsedCode.success) {
    return { ok: false, reason: "INVALID_INPUT" };
  }

  const emailNormalized = parsedEmail.data;
  const code = parsedCode.data;
  const now = (deps.now ?? (() => new Date()))();
  const store = deps.store ?? createMongoEmailCodeStore();

  const record = await store.findLatestActiveCode(emailNormalized, now);
  if (!record) {
    return { ok: false, reason: "NOT_FOUND_OR_EXPIRED" };
  }

  if (record.attempts >= record.maxAttempts) {
    return { ok: false, reason: "TOO_MANY_ATTEMPTS" };
  }

  const secret = deps.secret ?? getAuthSecret();
  const candidateHash = hashEmailCode(emailNormalized, code, secret);

  if (!safeCompareHex(record.codeHash, candidateHash)) {
    await store.incrementAttempts(record.id);
    return { ok: false, reason: "INVALID_CODE" };
  }

  const consumed = await store.consumeCodeAtomically(
    record.id,
    candidateHash,
    now,
  );
  if (!consumed) {
    return { ok: false, reason: "NOT_FOUND_OR_EXPIRED" };
  }

  return { ok: true, email: emailNormalized };
}
