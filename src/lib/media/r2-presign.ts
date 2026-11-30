import crypto from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";

export const CATALOGUE_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRESIGN_EXPIRES_SECONDS = 120;

const MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  // Receipts only: many POS / inventory systems download receipts as PDFs.
  "application/pdf": "pdf",
} as const;

export type AllowedUploadMimeType = keyof typeof MIME_TO_EXT;
export type AllowedCatalogueMimeType = Exclude<AllowedUploadMimeType, "application/pdf">;

export const catalogueUploadRequestSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"], {
    errorMap: () => ({
      message: "Product image must be a JPG, PNG, or WebP file.",
    }),
  }),
  sizeBytes: z
    .number({ invalid_type_error: "File size must be a number." })
    .int("File size must be an integer byte count.")
    .min(1, "Image file cannot be empty.")
    .max(
      CATALOGUE_IMAGE_MAX_BYTES,
      "Product image must be 5 MB or smaller.",
    ),
});

/** Till and rider receipts: a photo, or the PDF a POS / inventory system downloads. */
export const receiptUploadRequestSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"], {
    errorMap: () => ({
      message: "Receipt must be a photo (JPG, PNG or WebP) or a PDF.",
    }),
  }),
  sizeBytes: z
    .number({ invalid_type_error: "File size must be a number." })
    .int("File size must be an integer byte count.")
    .min(1, "Receipt file cannot be empty.")
    .max(CATALOGUE_IMAGE_MAX_BYTES, "Receipt must be 5 MB or smaller."),
});

export class PresignUploadError extends Error {
  readonly status: number;
  readonly code: "STORAGE_NOT_CONFIGURED";

  constructor(status: number, code: "STORAGE_NOT_CONFIGURED", message: string) {
    super(message);
    this.name = "PresignUploadError";
    this.status = status;
    this.code = code;
  }
}

export interface SignedUploadResult {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  expiresInSeconds: number;
}

export interface PresignSigner {
  signPutObject(params: {
    key: string;
    contentType: AllowedUploadMimeType;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<{ uploadUrl: string; publicUrl: string }>;
}

export function createR2PresignSigner(): PresignSigner {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const publicBaseUrl = process.env.R2_PUBLIC_URL?.trim()?.replace(/\/+$/, "");

  if (
    !accountId ||
    !accessKeyId ||
    !secretAccessKey ||
    !bucket ||
    !publicBaseUrl
  ) {
    throw new PresignUploadError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Cloudflare R2 storage is not configured yet.",
    );
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return {
    async signPutObject({ key, contentType, sizeBytes, expiresInSeconds }) {
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
        CacheControl: "public, max-age=31536000, immutable",
      });

      const uploadUrl = await getSignedUrl(client, command, {
        expiresIn: expiresInSeconds,
      });

      return {
        uploadUrl,
        publicUrl: `${publicBaseUrl}/${key}`,
      };
    },
  };
}

export async function createCatalogueImageUploadUrl(
  rawInput: unknown,
  deps: { signer?: PresignSigner; randomId?: () => string } = {},
): Promise<SignedUploadResult> {
  return createPrefixedImageUploadUrl("catalogue", rawInput, deps);
}

export async function createPackagingImageUploadUrl(
  rawInput: unknown,
  deps: { signer?: PresignSigner; randomId?: () => string } = {},
): Promise<SignedUploadResult> {
  return createPrefixedImageUploadUrl("packaging", rawInput, deps);
}

export async function createTillReceiptUploadUrl(
  rawInput: unknown,
  deps: { signer?: PresignSigner; randomId?: () => string } = {},
): Promise<SignedUploadResult> {
  return createPrefixedImageUploadUrl("receipts", rawInput, deps);
}

async function createPrefixedImageUploadUrl(
  prefix: "catalogue" | "packaging" | "receipts",
  rawInput: unknown,
  deps: { signer?: PresignSigner; randomId?: () => string } = {},
): Promise<SignedUploadResult> {
  const parsed = (prefix === "receipts" ? receiptUploadRequestSchema : catalogueUploadRequestSchema).parse(rawInput);
  const ext = MIME_TO_EXT[parsed.contentType];
  const id = (deps.randomId ?? (() => crypto.randomBytes(12).toString("hex")))();
  const key = `${prefix}/${id}.${ext}`;

  const signer = deps.signer ?? createR2PresignSigner();
  const signed = await signer.signPutObject({
    key,
    contentType: parsed.contentType,
    sizeBytes: parsed.sizeBytes,
    expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
  });

  return {
    uploadUrl: signed.uploadUrl,
    publicUrl: signed.publicUrl,
    key,
    expiresInSeconds: PRESIGN_EXPIRES_SECONDS,
  };
}
