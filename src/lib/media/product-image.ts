import crypto from "node:crypto";
import sharp, { type Metadata } from "sharp";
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

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }

  // Block IPv4 loopback, private RFC1918, link-local (AWS/GCP metadata), and 0.0.0.0
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets as [number, number, number, number];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // Block IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  if (/^(fc|fd|fe[89ab])[0-9a-f]{0,2}:/i.test(host)) {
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

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ProductImageError(
      400,
      "INVALID_URL",
      "Enter a valid image URL starting with https://.",
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ProductImageError(
      400,
      "INVALID_URL",
      "Image URL must use http:// or https://.",
    );
  }

  if (isBlockedPrivateHost(parsed.hostname)) {
    throw new ProductImageError(
      400,
      "UNSAFE_URL",
      "That image URL cannot be imported. Please upload the image file directly.",
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  let response: Response;
  try {
    response = await fetchImpl(parsed.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "image/webp,image/png,image/jpeg,image/*;q=0.8",
      },
    });
  } catch {
    clearTimeout(timeout);
    throw new ProductImageError(
      400,
      "FETCH_FAILED",
      "We could not download that image URL. Try uploading the image file directly.",
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new ProductImageError(
      400,
      "FETCH_FAILED",
      `Could not download image from that link (HTTP ${response.status}). Try uploading the file directly.`,
    );
  }

  // Re-check final URL host after redirects against SSRF.
  if (response.url) {
    try {
      const finalUrl = new URL(response.url);
      if (isBlockedPrivateHost(finalUrl.hostname)) {
        throw new ProductImageError(
          400,
          "UNSAFE_URL",
          "That image URL redirected to an unsupported host. Please upload the file directly.",
        );
      }
    } catch (error) {
      if (error instanceof ProductImageError) throw error;
    }
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > PRODUCT_IMAGE_MAX_BYTES) {
      throw new ProductImageError(
        400,
        "FILE_TOO_LARGE",
        "Linked image is larger than 5 MB. Please upload a smaller photo.",
      );
    }
  }

  const rawBuffer = Buffer.from(await response.arrayBuffer());
  if (rawBuffer.byteLength > PRODUCT_IMAGE_MAX_BYTES) {
    throw new ProductImageError(
      400,
      "FILE_TOO_LARGE",
      "Linked image is larger than 5 MB. Please upload a smaller photo.",
    );
  }

  const uploaded = await uploadProductImageBuffer(
    { storeId: params.storeId, buffer: rawBuffer },
    deps,
  );
  return uploaded.url;
}
