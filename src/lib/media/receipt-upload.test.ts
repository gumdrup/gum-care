import { describe, expect, it } from "vitest";
import { createCatalogueImageUploadUrl, createTillReceiptUploadUrl, type PresignSigner } from "./r2-presign";

const signer: PresignSigner = {
  async signPutObject({ key }) {
    return { uploadUrl: `https://upload.test/${key}`, publicUrl: `https://media.test/${key}` };
  },
};
const deps = { signer, randomId: () => "abc" };

describe("till receipt uploads", () => {
  it("accept a PDF from a POS or inventory system, stored as .pdf", async () => {
    const signed = await createTillReceiptUploadUrl({ contentType: "application/pdf", sizeBytes: 80_000 }, deps);
    expect(signed.key).toBe("receipts/abc.pdf");
    expect(signed.publicUrl).toBe("https://media.test/receipts/abc.pdf");
  });

  it("still accept photos", async () => {
    const signed = await createTillReceiptUploadUrl({ contentType: "image/jpeg", sizeBytes: 80_000 }, deps);
    expect(signed.key).toBe("receipts/abc.jpg");
  });

  it("reject anything else, and anything over 5 MB", async () => {
    await expect(createTillReceiptUploadUrl({ contentType: "text/html", sizeBytes: 10 }, deps)).rejects.toThrow();
    await expect(
      createTillReceiptUploadUrl({ contentType: "application/pdf", sizeBytes: 6 * 1024 * 1024 }, deps),
    ).rejects.toThrow();
  });

  it("product photos stay images only", async () => {
    await expect(createCatalogueImageUploadUrl({ contentType: "application/pdf", sizeBytes: 10 }, deps)).rejects.toThrow();
  });
});
