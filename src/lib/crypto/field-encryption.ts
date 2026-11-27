import crypto from "node:crypto";
import { z } from "zod";

const CIPHER_ALGORITHM = "aes-256-gcm";
const CIPHERTEXT_PREFIX = "v1";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;

export const vendorBankDetailsSchema = z.object({
  bankName: z.string().trim().min(2, "Enter the bank name.").max(80),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{6,20}$/, "Account number must be 6–20 digits."),
  accountName: z.string().trim().min(2, "Enter the account name.").max(120),
});

export type VendorBankDetails = z.infer<typeof vendorBankDetailsSchema>;

export interface EncryptedBankDetails {
  ciphertext: string;
  bankName: string;
  last4: string;
}

export function parseEncryptionKey(base64Key?: string): Buffer {
  const raw = (base64Key ?? process.env.FIELD_ENCRYPTION_KEY)?.trim();
  if (!raw) {
    throw new Error("FIELD_ENCRYPTION_KEY is not configured.");
  }
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== KEY_LENGTH_BYTES) {
    throw new Error(
      `FIELD_ENCRYPTION_KEY must decode to exactly ${KEY_LENGTH_BYTES} bytes.`,
    );
  }
  return buf;
}

/**
 * Encrypts vendor bank details using AES-256-GCM with a fresh random 12-byte IV.
 * Returns ciphertext for storage plus safe display metadata (bankName, last4).
 */
export function encryptBankDetails(
  input: VendorBankDetails,
  keyBase64?: string,
): EncryptedBankDetails {
  const validated = vendorBankDetailsSchema.parse(input);
  const key = parseEncryptionKey(keyBase64);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);

  const cipher = crypto.createCipheriv(CIPHER_ALGORITHM, key, iv);
  const plaintext = Buffer.from(JSON.stringify(validated), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const ciphertext = [
    CIPHERTEXT_PREFIX,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");

  return {
    ciphertext,
    bankName: validated.bankName,
    last4: validated.accountNumber.slice(-4),
  };
}

/**
 * Decrypts AES-256-GCM bank details. Must only be called on root-authorised paths.
 * Errors intentionally omit ciphertext and plaintext so secrets never enter logs.
 */
export function decryptBankDetails(
  ciphertext: string,
  keyBase64?: string,
): VendorBankDetails {
  const key = parseEncryptionKey(keyBase64);
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== CIPHERTEXT_PREFIX) {
    throw new Error("Invalid encrypted bank details format.");
  }

  const iv = Buffer.from(parts[1] ?? "", "base64");
  const authTag = Buffer.from(parts[2] ?? "", "base64");
  const data = Buffer.from(parts[3] ?? "", "base64");

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error("Invalid encrypted bank details parameters.");
  }

  try {
    const decipher = crypto.createDecipheriv(CIPHER_ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    const parsed: unknown = JSON.parse(decrypted.toString("utf8"));
    return vendorBankDetailsSchema.parse(parsed);
  } catch {
    throw new Error("Failed to decrypt vendor bank details.");
  }
}

const SENSITIVE_KEY_PATTERN =
  /(bankdetails|accountnumber|accountname|bankdetailsencrypted|address|street|landmark|phone)/i;

/**
 * Deeply redacts bank details, addresses, and phone numbers before logging.
 */
export function redactSensitiveForLogs(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveForLogs(item));
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveForLogs(v);
      }
    }
    return out;
  }
  return value;
}
