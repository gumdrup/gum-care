import { describe, expect, it } from "vitest";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import type { PresignSigner } from "@/lib/media/r2-presign";
import { handleCreateCatalogueUploadUrl } from "./handlers";

const fakeSigner: PresignSigner = {
  async signPutObject({ key }) {
    return {
      uploadUrl: `https://r2.signed.test/${key}?sig=abc`,
      publicUrl: `https://media.gumdrup.test/${key}`,
    };
  },
};

const rootAuth: AuthGuardDeps = {
  getSession: async () => ({
    user: {
      id: "root-1",
      email: "root@gumdrup.com",
      name: "Root",
      authProvider: "google",
    },
  }),
  rootAdminEmails: new Set(["root@gumdrup.com"]),
  assignmentLookup: { async findActiveAssignmentByEmail() { return null; } },
};

const nonRootAuth: AuthGuardDeps = {
  getSession: async () => ({
    user: {
      id: "user-1",
      email: "ada@example.com",
      name: "Ada",
      authProvider: "google",
    },
  }),
  rootAdminEmails: new Set(["root@gumdrup.com"]),
  assignmentLookup: { async findActiveAssignmentByEmail() { return null; } },
};

describe("POST /api/admin/catalogue/upload-url", () => {
  it("returns 401 when unauthenticated and 403 for non-root users", async () => {
    const req = () =>
      new Request("http://localhost/api/admin/catalogue/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: "image/webp", sizeBytes: 42_000 }),
      });

    const unauthRes = await handleCreateCatalogueUploadUrl(req(), {
      auth: { ...rootAuth, getSession: async () => null },
      signer: fakeSigner,
    });
    expect(unauthRes.status).toBe(401);

    const forbiddenRes = await handleCreateCatalogueUploadUrl(req(), {
      auth: nonRootAuth,
      signer: fakeSigner,
    });
    expect(forbiddenRes.status).toBe(403);
  });

  it("rejects unsupported MIME types or oversized files with 400", async () => {
    const badMimeReq = new Request("http://localhost/api/admin/catalogue/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "image/svg+xml", sizeBytes: 1000 }),
    });
    const badMimeRes = await handleCreateCatalogueUploadUrl(badMimeReq, {
      auth: rootAuth,
      signer: fakeSigner,
    });
    expect(badMimeRes.status).toBe(400);

    const tooBigReq = new Request("http://localhost/api/admin/catalogue/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "image/png", sizeBytes: 10 * 1024 * 1024 }),
    });
    const tooBigRes = await handleCreateCatalogueUploadUrl(tooBigReq, {
      auth: rootAuth,
      signer: fakeSigner,
    });
    expect(tooBigRes.status).toBe(400);
  });

  it("returns a short-lived signed R2 PUT URL and public URL for root", async () => {
    const req = new Request("http://localhost/api/admin/catalogue/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "image/webp", sizeBytes: 120_000 }),
    });

    const res = await handleCreateCatalogueUploadUrl(req, {
      auth: rootAuth,
      signer: fakeSigner,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      uploadUrl: string;
      publicUrl: string;
      key: string;
      expiresInSeconds: number;
    };
    expect(data.key).toMatch(/^catalogue\/[a-f0-9]+\.webp$/);
    expect(data.uploadUrl).toContain(data.key);
    expect(data.publicUrl).toContain(data.key);
    expect(data.expiresInSeconds).toBe(120);
  });
});
