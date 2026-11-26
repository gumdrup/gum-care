import { describe, expect, it } from "vitest";
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_TTL_MS,
  requestEmailSignInCode,
  verifyEmailSignInCode,
  type EmailCodeSender,
  type EmailCodeStore,
  type StoredEmailCode,
} from "./email-code";

function createInMemoryEmailCodeStore() {
  let seq = 1;
  const rows: StoredEmailCode[] = [];

  const store: EmailCodeStore = {
    async createCode(record) {
      for (const existing of rows) {
        if (
          existing.emailNormalized === record.emailNormalized &&
          existing.consumedAt === null
        ) {
          existing.consumedAt = record.createdAt;
        }
      }
      rows.push({ ...record, id: String(seq++) });
    },

    async findLatestActiveCode(emailNormalized, now) {
      const matching = rows
        .filter(
          (row) =>
            row.emailNormalized === emailNormalized &&
            row.consumedAt === null &&
            row.expiresAt > now,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return matching[0] ? { ...matching[0] } : null;
    },

    async consumeCodeAtomically(id, codeHash, now) {
      const target = rows.find(
        (row) =>
          row.id === id &&
          row.codeHash === codeHash &&
          row.consumedAt === null &&
          row.expiresAt > now &&
          row.attempts < row.maxAttempts,
      );
      if (!target) {
        return false;
      }
      target.consumedAt = now;
      return true;
    },

    async incrementAttempts(id) {
      const target = rows.find((row) => row.id === id && row.consumedAt === null);
      if (target) {
        target.attempts += 1;
      }
    },
  };

  return { store, rows };
}

describe("SMTP email code sign-in flow", () => {
  const secret = "test-secret-key-for-email-codes-32-chars";

  it("generates, hashes, emails, and verifies a single-use 6-digit code", async () => {
    const { store, rows } = createInMemoryEmailCodeStore();
    const sent: Array<{ to: string; code: string; expiresMinutes: number }> = [];
    const sender: EmailCodeSender = {
      async sendSignInCode(payload) {
        sent.push(payload);
      },
    };

    const start = new Date("2026-11-26T10:00:00Z");
    await requestEmailSignInCode("Ada@Example.com", {
      store,
      sender,
      secret,
      now: () => start,
      generateCode: () => "482913",
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      to: "ada@example.com",
      code: "482913",
      expiresMinutes: 10,
    });
    // Plaintext code is never stored in the database.
    expect(rows[0]?.codeHash).not.toContain("482913");

    const okResult = await verifyEmailSignInCode("ada@example.com", "482913", {
      store,
      secret,
      now: () => new Date(start.getTime() + 60_000),
    });
    expect(okResult).toEqual({ ok: true, email: "ada@example.com" });

    // Replaying the same code fails because it was atomically consumed.
    const replayResult = await verifyEmailSignInCode("ada@example.com", "482913", {
      store,
      secret,
      now: () => new Date(start.getTime() + 65_000),
    });
    expect(replayResult).toEqual({ ok: false, reason: "NOT_FOUND_OR_EXPIRED" });
  });

  it("rejects expired codes", async () => {
    const { store } = createInMemoryEmailCodeStore();
    const sender: EmailCodeSender = { async sendSignInCode() {} };
    const start = new Date("2026-11-26T10:00:00Z");

    await requestEmailSignInCode("ada@example.com", {
      store,
      sender,
      secret,
      now: () => start,
      generateCode: () => "111222",
    });

    const expired = await verifyEmailSignInCode("ada@example.com", "111222", {
      store,
      secret,
      now: () => new Date(start.getTime() + EMAIL_CODE_TTL_MS + 1000),
    });
    expect(expired).toEqual({ ok: false, reason: "NOT_FOUND_OR_EXPIRED" });
  });

  it("locks out a code after too many wrong attempts", async () => {
    const { store } = createInMemoryEmailCodeStore();
    const sender: EmailCodeSender = { async sendSignInCode() {} };
    const start = new Date("2026-11-26T10:00:00Z");

    await requestEmailSignInCode("ada@example.com", {
      store,
      sender,
      secret,
      now: () => start,
      generateCode: () => "999888",
    });

    for (let i = 0; i < EMAIL_CODE_MAX_ATTEMPTS; i += 1) {
      const wrong = await verifyEmailSignInCode("ada@example.com", "000000", {
        store,
        secret,
        now: () => new Date(start.getTime() + 10_000),
      });
      expect(wrong).toEqual({ ok: false, reason: "INVALID_CODE" });
    }

    const lockedOut = await verifyEmailSignInCode("ada@example.com", "999888", {
      store,
      secret,
      now: () => new Date(start.getTime() + 12_000),
    });
    expect(lockedOut).toEqual({ ok: false, reason: "TOO_MANY_ATTEMPTS" });
  });

  it("invalidates prior active codes when requesting a new code", async () => {
    const { store } = createInMemoryEmailCodeStore();
    const sender: EmailCodeSender = { async sendSignInCode() {} };
    const t1 = new Date("2026-11-26T10:00:00Z");
    const t2 = new Date("2026-11-26T10:01:00Z");

    await requestEmailSignInCode("ada@example.com", {
      store,
      sender,
      secret,
      now: () => t1,
      generateCode: () => "123456",
    });
    await requestEmailSignInCode("ada@example.com", {
      store,
      sender,
      secret,
      now: () => t2,
      generateCode: () => "654321",
    });

    const oldAttempt = await verifyEmailSignInCode("ada@example.com", "123456", {
      store,
      secret,
      now: () => new Date("2026-11-26T10:02:00Z"),
    });
    expect(oldAttempt).toEqual({ ok: false, reason: "INVALID_CODE" });

    const newAttempt = await verifyEmailSignInCode("ada@example.com", "654321", {
      store,
      secret,
      now: () => new Date("2026-11-26T10:02:00Z"),
    });
    expect(newAttempt).toEqual({ ok: true, email: "ada@example.com" });
  });
});
