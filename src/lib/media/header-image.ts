import crypto from "node:crypto";
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp, { type Metadata } from "sharp";
import type {
  HeaderImageModerationStatus,
  HeaderImageRecord,
} from "@/lib/db/collections";

export const HEADER_BANNER_WIDTH = 1200;
export const HEADER_BANNER_HEIGHT = 400;
export const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png"]);

export class HeaderImageError extends Error {
  readonly status: number;
  readonly code:
    | "UNSUPPORTED_FORMAT"
    | "FILE_TOO_LARGE"
    | "INVALID_IMAGE"
    | "STORAGE_NOT_CONFIGURED";

  constructor(
    status: number,
    code:
      | "UNSUPPORTED_FORMAT"
      | "FILE_TOO_LARGE"
      | "INVALID_IMAGE"
      | "STORAGE_NOT_CONFIGURED",
    message: string,
  ) {
    super(message);
    this.name = "HeaderImageError";
    this.status = status;
    this.code = code;
  }
}

export interface MediaStorage {
  putObject(params: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ key: string; url: string }>;
  deleteObject(key: string): Promise<void>;
}

export function createR2MediaStorage(): MediaStorage {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const publicBaseUrl = process.env.R2_PUBLIC_URL?.trim()?.replace(/\/+$/, "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBaseUrl) {
    throw new HeaderImageError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Header image storage (Cloudflare R2) is not configured yet.",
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
    async putObject({ key, body, contentType }) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
      return { key, url: `${publicBaseUrl}/${key}` };
    },

    async deleteObject(key) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );
    },
  };
}

export interface ImageModerator {
  moderateImage(params: {
    buffer: Buffer;
    contentType: string;
  }): Promise<HeaderImageModerationStatus>;
}

/**
 * Checks the image using OpenAI's moderation API (omni-moderation-latest).
 * Fail-closed: if the API key is missing, unreachable, or returns an error,
 * returns "pending" so an unverified image is never published.
 */
export function createOpenAiImageModerator(
  fetchImpl: typeof fetch = fetch,
): ImageModerator {
  return {
    async moderateImage({ buffer, contentType }) {
      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) {
        return "pending";
      }

      const dataUrl = `data:${contentType};base64,${buffer.toString("base64")}`;

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);

        const response = await fetchImpl(
          "https://api.openai.com/v1/moderations",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "omni-moderation-latest",
              input: [
                {
                  type: "image_url",
                  image_url: { url: dataUrl },
                },
              ],
            }),
            signal: controller.signal,
          },
        );

        clearTimeout(timeout);

        if (!response.ok) {
          return "pending";
        }

        const payload = (await response.json()) as {
          results?: Array<{ flagged?: boolean }>;
        };
        const first = payload.results?.[0];
        if (!first || typeof first.flagged !== "boolean") {
          return "pending";
        }

        return first.flagged ? "rejected" : "approved";
      } catch {
        // Network error, timeout, or invalid payload -> leave pending, never publish.
        return "pending";
      }
    },
  };
}

export async function cropHeaderBanner(
  buffer: Buffer,
): Promise<{ outputBuffer: Buffer; contentType: "image/jpeg" }> {
  let metadata: Metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw new HeaderImageError(
      400,
      "INVALID_IMAGE",
      "The uploaded file is not a valid JPG or PNG image.",
    );
  }

  if (metadata.format !== "jpeg" && metadata.format !== "png") {
    throw new HeaderImageError(
      400,
      "UNSUPPORTED_FORMAT",
      "Only JPG and PNG header images are supported.",
    );
  }

  // sharp strips EXIF/GPS metadata by default when not calling .keepMetadata().
  const outputBuffer = await sharp(buffer)
    .rotate()
    .resize(HEADER_BANNER_WIDTH, HEADER_BANNER_HEIGHT, {
      fit: "cover",
      position: "attention",
    })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();

  return { outputBuffer, contentType: "image/jpeg" };
}

export interface HeaderImageDeps {
  storage?: MediaStorage;
  moderator?: ImageModerator;
  now?: () => Date;
}

export async function processAndUploadHeaderImage(
  params: {
    userId: string;
    buffer: Buffer;
    contentType: string;
    maxSizeBytes: number;
  },
  deps: HeaderImageDeps = {},
): Promise<HeaderImageRecord> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(params.contentType.toLowerCase())) {
    throw new HeaderImageError(
      400,
      "UNSUPPORTED_FORMAT",
      "Only JPG and PNG header images are supported.",
    );
  }

  if (params.buffer.byteLength === 0) {
    throw new HeaderImageError(400, "INVALID_IMAGE", "Uploaded image is empty.");
  }

  if (params.buffer.byteLength > params.maxSizeBytes) {
    const maxMb = (params.maxSizeBytes / (1024 * 1024)).toFixed(1);
    throw new HeaderImageError(
      400,
      "FILE_TOO_LARGE",
      `Header image must be ${maxMb} MB or smaller.`,
    );
  }

  const { outputBuffer, contentType } = await cropHeaderBanner(params.buffer);

  const storage = deps.storage ?? createR2MediaStorage();
  const moderator = deps.moderator ?? createOpenAiImageModerator();
  const now = (deps.now ?? (() => new Date()))();

  const fileId = crypto.randomBytes(12).toString("hex");
  const key = `headers/${params.userId}/${fileId}.jpg`;
  const uploaded = await storage.putObject({
    key,
    body: outputBuffer,
    contentType,
  });

  let moderationStatus: HeaderImageModerationStatus;
  try {
    moderationStatus = await moderator.moderateImage({
      buffer: outputBuffer,
      contentType,
    });
  } catch {
    moderationStatus = "pending";
  }

  return {
    key: uploaded.key,
    url: uploaded.url,
    contentType,
    sizeBytes: outputBuffer.byteLength,
    moderationStatus,
    uploadedAt: now,
    moderatedAt: moderationStatus === "pending" ? null : now,
  };
}

export async function removeHeaderImageObject(
  key: string,
  deps: Pick<HeaderImageDeps, "storage"> = {},
): Promise<void> {
  try {
    const storage = deps.storage ?? createR2MediaStorage();
    await storage.deleteObject(key);
  } catch {
    // Best-effort cleanup so DB removal still succeeds if R2 is unreachable.
  }
}
