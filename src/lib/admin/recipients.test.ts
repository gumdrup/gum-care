import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { RecipientProfileDocument, UserDocument } from "@/lib/db/collections";
import {
  listAdminRecipients,
  runAdminRecipientAction,
  type AdminRecipientsStore,
} from "./recipients";

function createFixture() {
  const now = new Date("2026-12-03T10:00:00.000Z");
  const u1Id = new ObjectId().toHexString();
  const u2Id = new ObjectId().toHexString();

  const users: UserDocument[] = [
    {
      _id: new ObjectId(u1Id),
      email: "ada@example.com",
      emailNormalized: "ada@example.com",
      name: "Ada Okonkwo",
      lastAuthProvider: "email-code",
      lastActiveAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: new ObjectId(u2Id),
      email: "zara@example.com",
      emailNormalized: "zara@example.com",
      name: "Zara Bello",
      lastAuthProvider: "google",
      lastActiveAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const profiles: RecipientProfileDocument[] = [
    {
      userId: u1Id,
      name: "Ada Okonkwo",
      phone: "+2348031234567",
      username: "ada",
      usernameNormalized: "ada",
      usernameChangedAt: null,
      restockDate: "2026-12-20",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      address: null,
      waitlistedCity: null,
      headerImage: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const auditLogs: Array<{ action: string; targetId: string; details: Record<string, unknown> }> = [];

  const store: AdminRecipientsStore = {
    async listProfiles() {
      return profiles;
    },
    async findProfileByUserId(userId) {
      return profiles.find((p) => p.userId === userId) ?? null;
    },
    async listUsersByIds(ids) {
      const set = new Set(ids);
      return users.filter((u) => u._id && set.has(u._id.toHexString()));
    },
    async findUserById(userId) {
      return users.find((u) => u._id?.toHexString() === userId) ?? null;
    },
    async findUserByEmail(emailNormalized) {
      return users.find((u) => u.emailNormalized === emailNormalized) ?? null;
    },
    async listAllCreditBalances() {
      return [
        { recipientId: u1Id, storeId: "store-1", kind: "goods", balanceKobo: 450_000 },
        { recipientId: u1Id, storeId: "store-1", kind: "delivery", balanceKobo: 375_000 },
      ];
    },
    async listPartnerStoresByIds() {
      return [{ id: "store-1", name: "H-Medix (Wuse II)", active: true }];
    },
    async updateProfileStatus({ userId, status, reason, actorEmail, now: at }) {
      const p = profiles.find((x) => x.userId === userId);
      if (!p) return false;
      p.accountStatus = status;
      p.accountStatusReason = status === "active" ? null : reason;
      p.accountStatusChangedAt = at;
      p.accountStatusChangedBy = actorEmail;
      return true;
    },
    async updateUserEmail({ userId, email, emailNormalized, now: at }) {
      const u = users.find((x) => x._id?.toHexString() === userId);
      if (!u) return false;
      u.email = email;
      u.emailNormalized = emailNormalized;
      u.updatedAt = at;
      return true;
    },
    async writeAuditLog(entry) {
      auditLogs.push({ action: entry.action, targetId: entry.targetId, details: entry.details });
    },
  };

  return { u1Id, u2Id, users, profiles, auditLogs, deps: { store, now: () => now } };
}

describe("admin recipients service", () => {
  it("lists unredeemed store credits, freezes/closes accounts, and safely rebinds login emails", async () => {
    const f = createFixture();

    const list = await listAdminRecipients({ query: "ada", status: "with_credits" }, f.deps);
    expect(list.recipients).toHaveLength(1);
    expect(list.recipients[0]).toMatchObject({
      email: "ada@example.com",
      totalGoodsKobo: 450_000,
      totalDeliveryKobo: 375_000,
      accountStatus: "active",
    });

    await runAdminRecipientAction(
      { action: "set_status", userId: f.u1Id, status: "closed", reason: "Verified estate closure" },
      "founder@gumdrup.com",
      f.deps,
    );
    expect(f.profiles[0]?.accountStatus).toBe("closed");

    // Rebinding to an already-taken email fails cleanly with 409 EMAIL_TAKEN.
    await expect(
      runAdminRecipientAction(
        { action: "rebind_email", userId: f.u1Id, newEmail: "zara@example.com", reason: "Verified ID" },
        "founder@gumdrup.com",
        f.deps,
      ),
    ).rejects.toMatchObject({ status: 409, code: "EMAIL_TAKEN" });

    // Rebinding to a fresh email succeeds and logs old -> new email.
    await runAdminRecipientAction(
      { action: "rebind_email", userId: f.u1Id, newEmail: "ada.new@example.com", reason: "Verified WhatsApp & ID" },
      "founder@gumdrup.com",
      f.deps,
    );
    expect(f.users[0]?.email).toBe("ada.new@example.com");
    expect(f.auditLogs.map((l) => l.action)).toEqual([
      "recipient.status_changed",
      "recipient.email_rebound",
    ]);
  });
});
