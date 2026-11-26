import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  HEADER_BANNER_HEIGHT,
  HEADER_BANNER_WIDTH,
  HeaderImageError,
  createOpenAiImageModerator,
  processAndUploadHeaderImage,
  type MediaStorage,
} from "./header-image";

async function makeSamplePng(width = 800, height = 600): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 255, g: 201, b: 163 },
    },
  })
    .png()
    .toBuffer();
}

function createFakeStorage() {
  const objects = new Map<string, Buffer>();
  const storage: MediaStorage = {
    async putObject({ key, body }) {
      objects.set(key, body);
      return { key, url: `https://media.gumdrup.test/${key}` };
    },
    async deleteObject(key) {
      objects.delete(key);
    },
  };
  return { storage, objects };
}

describe("header image processing, R2 upload, and OpenAI moderation", () => {
  it("crops JPG/PNG to a 1200x400 JPEG banner and approves safe images", async () => {
    const png = await makeSamplePng();
    const { storage, objects } = createFakeStorage();

    const record = await processAndUploadHeaderImage(
      {
        userId: "user-1",
        buffer: png,
        contentType: "image/png",
        maxSizeBytes: 2 * 1024 * 1024,
      },
      {
        storage,
        moderator: { async moderateImage() { return "approved"; } },
      },
    );

    expect(record.moderationStatus).toBe("approved");
    expect(record.contentType).toBe("image/jpeg");
    const savedBuf = objects.get(record.key);
    expect(savedBuf).toBeDefined();
    const meta = await sharp(savedBuf!).metadata();
    expect(meta.width).toBe(HEADER_BANNER_WIDTH);
    expect(meta.height).toBe(HEADER_BANNER_HEIGHT);
  });

  it("leaves the image pending when OpenAI moderation API is unreachable or errors", async () => {
    const png = await makeSamplePng();
    const { storage } = createFakeStorage();

    const prevKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "test-key";
    try {
      const failingFetch: typeof fetch = async () => {
        throw new Error("Network unreachable");
      };
      const moderator = createOpenAiImageModerator(failingFetch);

      const record = await processAndUploadHeaderImage(
        {
          userId: "user-2",
          buffer: png,
          contentType: "image/png",
          maxSizeBytes: 2 * 1024 * 1024,
        },
        { storage, moderator },
      );

      expect(record.moderationStatus).toBe("pending");
      expect(record.moderatedAt).toBeNull();
    } finally {
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevKey;
    }
  });

  it("marks flagged images as rejected and rejects oversized or non-JPG/PNG files", async () => {
    const png = await makeSamplePng();
    const { storage } = createFakeStorage();

    const flagged = await processAndUploadHeaderImage(
      {
        userId: "user-3",
        buffer: png,
        contentType: "image/png",
        maxSizeBytes: 2 * 1024 * 1024,
      },
      {
        storage,
        moderator: { async moderateImage() { return "rejected"; } },
      },
    );
    expect(flagged.moderationStatus).toBe("rejected");

    await expect(
      processAndUploadHeaderImage(
        {
          userId: "user-3",
          buffer: png,
          contentType: "image/png",
          maxSizeBytes: 100, // too small
        },
        { storage },
      ),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

    await expect(
      processAndUploadHeaderImage(
        {
          userId: "user-3",
          buffer: Buffer.from("<svg></svg>"),
          contentType: "image/svg+xml",
          maxSizeBytes: 2 * 1024 * 1024,
        },
        { storage },
      ),
    ).rejects.toBeInstanceOf(HeaderImageError);
  });
});
