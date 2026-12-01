import crypto from "node:crypto";
import sharp, { type Metadata } from "sharp";
import { parseSafeUrl, safeFetchImage, SafeFetchError } from "./safe-fetch";
import {
  createR2MediaStorage,
  HeaderImageError,
  type MediaStorage,
} from "./header-image";

export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRODUCT_IMAGE_MAX_DIM = 1000;
const ALLOWED_SHARP_FORMATS = new Set([
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "tiff",
]);

export class ProductImageError extends Error {
  readonly status: number;
  readonly code:
    | "INVALID_URL"
    | "UNSAFE_URL"
    | "FETCH_FAILED"
    | "FILE_TOO_LARGE"
    | "INVALID_IMAGE"
    | "STORAGE_NOT_CONFIGURED";

  constructor(
    status: number,
    code: ProductImageError["code"],
    message: string,
  ) {
    super(message);
    this.name = "ProductImageError";
    this.status = status;
    this.code = code;
  }
}

export interface ProductImageDeps {
  storage?: MediaStorage;
  fetchImpl?: typeof fetch;
  r2PublicBaseUrl?: string;
  randomId?: () => string;
}

function getConfiguredR2BaseUrl(override?: string): string {
  return (override ?? process.env.R2_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
}

/**
 * Returns true if the URL is empty, a local Gumdrup static asset, or already
 * hosted on Gumdrup's configured Cloudflare R2 public bucket.
 */
export function isAlreadyGumdrupHostedImage(
  rawUrl: string,
  r2PublicBaseUrl?: string,
): boolean {
  const url = rawUrl.trim();
  if (!url) return true;
  if (url.startsWith("/images/") || url.startsWith("/brand/")) {
    return !url.includes("..");
  }
  const base = getConfiguredR2BaseUrl(r2PublicBaseUrl);
  if (base && (url === base || url.startsWith(`${base}/`))) {
    return true;
  }
  return false;
}

function resolveStorage(deps: ProductImageDeps): MediaStorage {
  if (deps.storage) return deps.storage;
  try {
    return createR2MediaStorage();
  } catch (error) {
    if (error instanceof HeaderImageError && error.code === "STORAGE_NOT_CONFIGURED") {
      throw new ProductImageError(
        503,
        "STORAGE_NOT_CONFIGURED",
        "Product image storage (Cloudflare R2) is not configured yet.",
      );
    }
    throw error;
  }
}

/**
 * Validates raw image bytes via sharp, strips EXIF/GPS metadata, constrains
 * dimensions to <= 1000x1000, and converts to optimized WebP.
 */
export async function processProductImageBuffer(
  buffer: Buffer,
): Promise<{ outputBuffer: Buffer; contentType: "image/webp" }> {
  if (buffer.byteLength === 0) {
    throw new ProductImageError(
      400,
      "INVALID_IMAGE",
      "The selected image file is empty.",
    );
  }
  if (buffer.byteLength > PRODUCT_IMAGE_MAX_BYTES) {
    throw new ProductImageError(
      400,
      "FILE_TOO_LARGE",
      "Product image must be 5 MB or smaller.",
    );
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw new ProductImageError(
      400,
      "INVALID_IMAGE",
      "Please upload a valid JPG, PNG, or WebP image.",
    );
  }

  if (!metadata.format || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
    throw new ProductImageError(
      400,
      "INVALID_IMAGE",
      "Unsupported image format. Please upload a JPG, PNG, or WebP file.",
    );
  }

  const outputBuffer = await sharp(buffer)
    .rotate()
    .resize(PRODUCT_IMAGE_MAX_DIM, PRODUCT_IMAGE_MAX_DIM, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer();

  return { outputBuffer, contentType: "image/webp" };
}

/**
 * Processes an uploaded product photo buffer to WebP and stores it permanently in R2.
 */
export async function uploadProductImageBuffer(
  params: {
    storeId: string;
    buffer: Buffer;
  },
  deps: ProductImageDeps = {},
): Promise<{ key: string; url: string }> {
  const { outputBuffer, contentType } = await processProductImageBuffer(
    params.buffer,
  );
  const storage = resolveStorage(deps);
  const safeStore =
    params.storeId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "store";
  const fileId = (
    deps.randomId ?? (() => crypto.randomBytes(12).toString("hex"))
  )();
  const key = `store-products/${safeStore}/${fileId}.webp`;

  return storage.putObject({
    key,
    body: outputBuffer,
    contentType,
  });
}

/**
 * Ensures any external product image URL is downloaded server-side, validated,
 * converted to WebP, and re-uploaded to Gumdrup's R2 bucket so product images
 * never break if a third-party link changes or expires.
 */
export async function mirrorExternalProductImageUrl(
  params: {
    storeId: string;
    url: string;
  },
  deps: ProductImageDeps = {},
): Promise<string> {
  const trimmed = params.url.trim();
  if (!trimmed) return "";

  if (isAlreadyGumdrupHostedImage(trimmed, deps.r2PublicBaseUrl)) {
    return trimmed;
  }

  let rawBuffer: Buffer;
  try {
    rawBuffer = deps.fetchImpl
      ? await legacyFetch(trimmed, deps.fetchImpl)
      : (await safeFetchImage(trimmed, { maxBytes: PRODUCT_IMAGE_MAX_BYTES, timeoutMs: 10_000 })).buffer;
  } catch (error) {
    throw toProductImageError(error);
  }

  const uploaded = await uploadProductImageBuffer(
    { storeId: params.storeId, buffer: rawBuffer },
    deps,
  );
  return uploaded.url;
}

function toProductImageError(error: unknown): ProductImageError {
  if (error instanceof ProductImageError) return error;
  if (error instanceof SafeFetchError) {
    const code =
      error.code === "INVALID_URL" ? "INVALID_URL"
      : error.code === "UNSAFE_URL" ? "UNSAFE_URL"
      : error.code === "FILE_TOO_LARGE" ? "FILE_TOO_LARGE"
      : error.code === "NOT_IMAGE" ? "INVALID_IMAGE"
      : "FETCH_FAILED";
    const message =
      code === "UNSAFE_URL" ? "That image URL cannot be imported. Please upload the image file directly."
      : code === "FILE_TOO_LARGE" ? "Linked image is larger than 5 MB. Please upload a smaller photo."
      : code === "INVALID_URL" ? "Enter a valid image URL starting with https://."
      : `${error.message} Try uploading the image file directly.`;
    return new ProductImageError(400, code, message);
  }
  return new ProductImageError(400, "FETCH_FAILED", "We could not download that image URL. Try uploading the image file directly.");
}

/** Test seam: an injected fetch (no network), with the same URL rules. */
async function legacyFetch(rawUrl: string, fetchImpl: typeof fetch): Promise<Buffer> {
  const url = parseSafeUrl(rawUrl);
  const response = await fetchImpl(url.toString(), { method: "GET", redirect: "error" });
  if (!response.ok) throw new SafeFetchError("FETCH_FAILED", `Could not download image from that link (HTTP ${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > PRODUCT_IMAGE_MAX_BYTES) throw new SafeFetchError("FILE_TOO_LARGE", "The image is too large.");
  return buffer;
}
