import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { MediaStorage } from "./header-image";
import {
  isAlreadyGumdrupHostedImage,
  mirrorExternalProductImageUrl,
  ProductImageError,
  uploadProductImageBuffer,
} from "./product-image";

async function makeTinyPng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 64,
      channels: 4,
      background: { r: 255, g: 119, b: 179, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function createFakeStorage() {
  const uploads: Array<{ key: string; contentType: string; size: number }> = [];
  const storage: MediaStorage = {
    async putObject({ key, body, contentType }) {
      uploads.push({ key, contentType, size: body.byteLength });
      return { key, url: `https://media.gumdrup.com/${key}` };
    },
    async deleteObject() {},
  };
  return { storage, uploads };
}

describe("product image upload & external URL mirroring", () => {
  it("converts uploaded PNG product photos to optimized WebP on Gumdrup R2", async () => {
    const png = await makeTinyPng();
    const { storage, uploads } = createFakeStorage();

    const result = await uploadProductImageBuffer(
      { storeId: "store-hmedix", buffer: png },
      { storage, randomId: () => "abc123" },
    );

    expect(result).toEqual({
      key: "store-products/store-hmedix/abc123.webp",
      url: "https://media.gumdrup.com/store-products/store-hmedix/abc123.webp",
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.contentType).toBe("image/webp");
  });

  it("downloads external image URLs and re-uploads them to Gumdrup R2 as WebP", async () => {
    const png = await makeTinyPng();
    const { storage, uploads } = createFakeStorage();
    let fetchedUrl = "";

    const mirroredUrl = await mirrorExternalProductImageUrl(
      { storeId: "store-1", url: "https://supplier.example.com/pads.png" },
      {
        storage,
        r2PublicBaseUrl: "https://media.gumdrup.com",
        randomId: () => "mirrored99",
        fetchImpl: (async (input: string | URL | Request) => {
          fetchedUrl = String(input);
          return new Response(new Uint8Array(png), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }) as typeof fetch,
      },
    );

    expect(fetchedUrl).toBe("https://supplier.example.com/pads.png");
    expect(mirroredUrl).toBe(
      "https://media.gumdrup.com/store-products/store-1/mirrored99.webp",
    );
    expect(uploads).toHaveLength(1);
  });

  it("skips re-uploading URLs already hosted on Gumdrup R2 or local /images", async () => {
    const { storage, uploads } = createFakeStorage();

    expect(
      isAlreadyGumdrupHostedImage(
        "https://media.gumdrup.com/store-products/s1/a.webp",
        "https://media.gumdrup.com",
      ),
    ).toBe(true);

    const same = await mirrorExternalProductImageUrl(
      {
        storeId: "s1",
        url: "https://media.gumdrup.com/store-products/s1/a.webp",
      },
      { storage, r2PublicBaseUrl: "https://media.gumdrup.com" },
    );
    expect(same).toBe("https://media.gumdrup.com/store-products/s1/a.webp");
    expect(uploads).toHaveLength(0);
  });

  it("blocks localhost and private network URLs to prevent SSRF", async () => {
    const { storage } = createFakeStorage();

    await expect(
      mirrorExternalProductImageUrl(
        { storeId: "s1", url: "http://127.0.0.1:3000/secret.png" },
        { storage, r2PublicBaseUrl: "https://media.gumdrup.com" },
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "UNSAFE_URL",
    } satisfies Partial<ProductImageError>);

    await expect(
      mirrorExternalProductImageUrl(
        { storeId: "s1", url: "http://169.254.169.254/latest/meta-data/" },
        { storage, r2PublicBaseUrl: "https://media.gumdrup.com" },
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "UNSAFE_URL",
    } satisfies Partial<ProductImageError>);
  });

  it("rejects non-image payloads cleanly", async () => {
    const { storage } = createFakeStorage();

    await expect(
      uploadProductImageBuffer(
        { storeId: "s1", buffer: Buffer.from("not an image at all") },
        { storage },
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_IMAGE",
    } satisfies Partial<ProductImageError>);
  });
});
