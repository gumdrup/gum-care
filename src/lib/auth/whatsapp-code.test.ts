import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  RecipientProfileDocument,
  UserDocument,
  WhatsAppLoginCodeDocument,
} from "@/lib/db/collections";
import {
  requestWhatsAppSignInCode,
  verifyWhatsAppSignInCode,
  type WhatsAppCodeStore,
} from "./whatsapp-code";

function createFixture() {
  let now = new Date("2026-12-03T10:00:00.000Z");
  const userId = new ObjectId().toHexString();
  const user: UserDocument = {
    _id: new ObjectId(userId),
    email: "ada@oldmail.example",
    emailNormalized: "ada@oldmail.example",
    name: "Ada Okonkwo",
    lastAuthProvider: "email-code",
    createdAt: now,
    updatedAt: now,
  };
  const profile: RecipientProfileDocument = {
    userId,
    name: "Ada Okonkwo",
    phone: "+2348031234567",
    whatsappPhone: "+2348031234567",
    whatsappVerified: true,
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    restockDate: "2026-12-20",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse II",
    address: { street: "10 Aminu Kano", area: "Wuse II" },
    waitlistedCity: null,
    headerImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const codes: Array<WhatsAppLoginCodeDocument & { id: string }> = [];
  const sentPhones: string[] = [];

  const store: WhatsAppCodeStore = {
    async findVerifiedProfileByPhone(phoneE164) {
      return profile.whatsappVerified && profile.whatsappPhone === phoneE164 ? profile : null;
    },
    async findVerifiedProfileByUsername(usernameNormalized) {
      return profile.whatsappVerified && profile.usernameNormalized === usernameNormalized ? profile : null;
    },
    async findUserById(id) {
      return id === userId ? user : null;
    },
    async touchUserWhatsAppSignIn(id, at) {
      if (id === userId) {
        user.lastAuthProvider = "whatsapp-code";
        user.lastActiveAt = at;
      }
    },
    async createCode(record) {
      for (const c of codes) {
        if (c.userId === record.userId && c.consumedAt === null) c.consumedAt = record.createdAt;
      }
      codes.push({ ...record, id: new ObjectId().toHexString() });
    },
    async findLatestActiveCode(id, at) {
      const list = codes
        .filter((c) => c.userId === id && c.consumedAt === null && c.expiresAt.getTime() > at.getTime())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return list[0] ?? null;
    },
    async consumeCodeAtomically(id, codeHash, at) {
      const found = codes.find(
        (c) =>
          c.id === id &&
          c.codeHash === codeHash &&
          c.consumedAt === null &&
          c.expiresAt.getTime() > at.getTime() &&
          c.attempts < c.maxAttempts,
      );
      if (!found) return false;
      found.consumedAt = at;
      return true;
    },
    async incrementAttempts(id) {
      const found = codes.find((c) => c.id === id);
      if (found) found.attempts += 1;
    },
  };

  const whatsapp = {
    async send(p: { toPhone: string; bodyText: string }) {
      sentPhones.push(p.toPhone);
      return { sent: true as const, provider: "meta_cloud_api" as const };
    },
  };

  return {
    user,
    profile,
    sentPhones,
    deps: {
      store,
      whatsapp,
      secret: "test-secret-123",
      now: () => now,
      generateCode: () => "654321",
    },
    advanceMs: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe("WhatsApp account recovery sign-in", () => {
  it("does not leak unknown identifiers and signs in via verified WhatsApp phone or @username", async () => {
    const f = createFixture();

    const unknown = await requestWhatsAppSignInCode("@nobody", f.deps);
    expect(unknown).toEqual({ ok: true, sent: false });
    expect(f.sentPhones).toHaveLength(0);

    // Recover using @username
    const req = await requestWhatsAppSignInCode("@ada", f.deps);
    expect(req).toMatchObject({ ok: true, sent: true, deliveryMode: "whatsapp" });
    expect(f.sentPhones).toEqual(["+2348031234567"]);

    // Wrong code increments attempts and fails
    expect(await verifyWhatsAppSignInCode("08031234567", "000000", f.deps)).toEqual({
      ok: false,
      reason: "mismatch",
    });

    // Right code signs in and consumes atomically
    const ok = await verifyWhatsAppSignInCode("08031234567", "654321", f.deps);
    expect(ok).toEqual({
      ok: true,
      user: {
        id: f.profile.userId,
        email: "ada@oldmail.example",
        name: "Ada Okonkwo",
      },
    });
    expect(f.user.lastAuthProvider).toBe("whatsapp-code");

    // Replay is rejected
    expect(await verifyWhatsAppSignInCode("08031234567", "654321", f.deps)).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});
