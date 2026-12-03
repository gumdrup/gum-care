import { ObjectId } from "mongodb";
import { z } from "zod";
import { emailSchema, normalizeEmail } from "@/lib/auth/email-code";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type AccountLifecycleStatus,
  type RecipientProfileDocument,
  type UserDocument,
} from "@/lib/db/collections";
import { effectiveAccountStatus } from "@/lib/lifecycle/dormancy";
import { formatStoreDisplayName } from "@/lib/stores/service";

export class AdminRecipientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AdminRecipientError";
    this.status = status;
    this.code = code;
  }
}

export interface AdminRecipientStoreCreditDto {
  storeId: string;
  storeName: string;
  storeInactive: boolean;
  goodsKobo: number;
  deliveryKobo: number;
}

export interface AdminRecipientDto {
  userId: string;
  name: string;
  email: string;
  username: string | null;
  phone: string;
  whatsappPhone: string | null;
  whatsappVerified: boolean;
  city: string | null;
  accountStatus: AccountLifecycleStatus;
  accountStatusReason: string | null;
  accountStatusChangedAt: string | null;
  accountStatusChangedBy: string | null;
  dormancyNudgedAt: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  totalGoodsKobo: number;
  totalDeliveryKobo: number;
  storeCredits: AdminRecipientStoreCreditDto[];
}

export type AdminRecipientFilter =
  | "all"
  | "active"
  | "paused_dormant"
  | "frozen"
  | "closed"
  | "with_credits";

export interface AdminRecipientsListView {
  recipients: AdminRecipientDto[];
  counts: {
    total: number;
    active: number;
    pausedDormant: number;
    frozen: number;
    closed: number;
  };
}

export const setRecipientStatusSchema = z.object({
  action: z.literal("set_status"),
  userId: z.string().trim().min(1, "Recipient ID is required."),
  status: z.enum(["active", "paused_dormant", "frozen", "closed"]),
  reason: z.string().trim().min(3, "Add a brief reason for the audit log.").max(300),
});

export const rebindRecipientEmailSchema = z.object({
  action: z.literal("rebind_email"),
  userId: z.string().trim().min(1, "Recipient ID is required."),
  newEmail: emailSchema,
  reason: z.string().trim().min(3, "Add a brief verification reason for the audit log.").max(300),
});

export const adminRecipientActionSchema = z.discriminatedUnion("action", [
  setRecipientStatusSchema,
  rebindRecipientEmailSchema,
]);

export interface AdminRecipientsStore {
  listProfiles(): Promise<RecipientProfileDocument[]>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  listUsersByIds(ids: string[]): Promise<UserDocument[]>;
  findUserById(userId: string): Promise<UserDocument | null>;
  findUserByEmail(emailNormalized: string): Promise<UserDocument | null>;
  listAllCreditBalances(): Promise<
    Array<{ recipientId: string; storeId: string; kind: "goods" | "delivery"; balanceKobo: number }>
  >;
  listPartnerStoresByIds(ids: string[]): Promise<Array<{ id: string; name: string; active: boolean }>>;
  updateProfileStatus(params: {
    userId: string;
    status: AccountLifecycleStatus;
    reason: string | null;
    actorEmail: string;
    now: Date;
  }): Promise<boolean>;
  updateUserEmail(params: {
    userId: string;
    email: string;
    emailNormalized: string;
    now: Date;
  }): Promise<boolean>;
  writeAuditLog(params: {
    action: string;
    actorEmail: string;
    targetId: string;
    details: Record<string, unknown>;
    now: Date;
  }): Promise<void>;
}

export function createMongoAdminRecipientsStore(): AdminRecipientsStore {
  return {
    async listProfiles() {
      const db = await getDb();
      return getCollections(db)
        .recipientProfiles.find({})
        .sort({ updatedAt: -1 })
        .limit(500)
        .toArray();
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      return getCollections(db).recipientProfiles.findOne({ userId });
    },

    async listUsersByIds(ids) {
      const objectIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
      if (objectIds.length === 0) return [];
      const db = await getDb();
      return getCollections(db)
        .users.find({ _id: { $in: objectIds } })
        .toArray();
    },

    async findUserById(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const db = await getDb();
      return getCollections(db).users.findOne({ _id: new ObjectId(userId) });
    },

    async findUserByEmail(emailNormalized) {
      const db = await getDb();
      return getCollections(db).users.findOne({ emailNormalized });
    },

    async listAllCreditBalances() {
      const db = await getDb();
      const rows = await getCollections(db)
        .storeCreditEntries.aggregate<{
          _id: { recipientId: string; storeId: string; kind: "goods" | "delivery" };
          balanceKobo: number;
        }>([
          {
            $group: {
              _id: { recipientId: "$recipientId", storeId: "$storeId", kind: "$kind" },
              balanceKobo: { $sum: "$amountKobo" },
            },
          },
          { $match: { balanceKobo: { $gt: 0 } } },
        ])
        .toArray();
      return rows.map((r) => ({
        recipientId: r._id.recipientId,
        storeId: r._id.storeId,
        kind: r._id.kind,
        balanceKobo: r.balanceKobo,
      }));
    },

    async listPartnerStoresByIds(ids) {
      const objectIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
      if (objectIds.length === 0) return [];
      const db = await getDb();
      const docs = await getCollections(db)
        .partnerStores.find({ _id: { $in: objectIds } })
        .toArray();
      return docs.map((s) => ({
        id: s._id!.toHexString(),
        name: formatStoreDisplayName(s.name, s.branchName),
        active: Boolean(s.active),
      }));
    },

    async updateProfileStatus({ userId, status, reason, actorEmail, now }) {
      const db = await getDb();
      const res = await getCollections(db).recipientProfiles.updateOne(
        { userId },
        {
          $set: {
            accountStatus: status,
            accountStatusReason: status === "active" ? null : reason,
            accountStatusChangedAt: now,
            accountStatusChangedBy: actorEmail.toLowerCase(),
            ...(status === "active"
              ? { dormancyNudgedAt: null, lastConfirmedActiveAt: now }
              : {}),
            updatedAt: now,
          },
        },
      );
      return res.matchedCount > 0;
    },

    async updateUserEmail({ userId, email, emailNormalized, now }) {
      if (!ObjectId.isValid(userId)) return false;
      const db = await getDb();
      const res = await getCollections(db).users.updateOne(
        { _id: new ObjectId(userId) },
        { $set: { email, emailNormalized, updatedAt: now } },
      );
      return res.matchedCount > 0;
    },

    async writeAuditLog({ action, actorEmail, targetId, details, now }) {
      const db = await getDb();
      await getCollections(db).auditLogs.insertOne({
        action,
        entityType: "recipient",
        entityId: targetId,
        actorEmail: actorEmail.toLowerCase(),
        note: typeof details.reason === "string" ? details.reason : null,
        details,
        createdAt: now,
      });
    },
  };
}

export interface AdminRecipientsDeps {
  store?: AdminRecipientsStore;
  now?: () => Date;
}

export async function listAdminRecipients(
  params: { query?: string; status?: AdminRecipientFilter; limit?: number } = {},
  deps: AdminRecipientsDeps = {},
): Promise<AdminRecipientsListView> {
  const store = deps.store ?? createMongoAdminRecipientsStore();
  const [profiles, creditRows] = await Promise.all([
    store.listProfiles(),
    store.listAllCreditBalances(),
  ]);

  const userIds = profiles.map((p) => p.userId);
  const storeIds = Array.from(new Set(creditRows.map((c) => c.storeId)));
  const [users, partnerStores] = await Promise.all([
    store.listUsersByIds(userIds),
    store.listPartnerStoresByIds(storeIds),
  ]);

  const userById = new Map(users.filter((u) => u._id).map((u) => [u._id!.toHexString(), u]));
  const storeById = new Map(partnerStores.map((s) => [s.id, s]));

  const creditsByUser = new Map<string, Map<string, AdminRecipientStoreCreditDto>>();
  for (const row of creditRows) {
    let perStore = creditsByUser.get(row.recipientId);
    if (!perStore) {
      perStore = new Map();
      creditsByUser.set(row.recipientId, perStore);
    }
    const meta = storeById.get(row.storeId);
    const entry = perStore.get(row.storeId) ?? {
      storeId: row.storeId,
      storeName: meta?.name ?? "Partner store",
      storeInactive: Boolean(meta && !meta.active),
      goodsKobo: 0,
      deliveryKobo: 0,
    };
    if (row.kind === "goods") entry.goodsKobo += row.balanceKobo;
    else entry.deliveryKobo += row.balanceKobo;
    perStore.set(row.storeId, entry);
  }

  const counts = { total: 0, active: 0, pausedDormant: 0, frozen: 0, closed: 0 };
  const allDtos: AdminRecipientDto[] = profiles.map((p) => {
    const user = userById.get(p.userId);
    const status = effectiveAccountStatus(p);
    counts.total += 1;
    if (status === "active") counts.active += 1;
    else if (status === "paused_dormant") counts.pausedDormant += 1;
    else if (status === "frozen") counts.frozen += 1;
    else counts.closed += 1;

    const storeCredits = Array.from(creditsByUser.get(p.userId)?.values() ?? []).sort(
      (a, b) => b.goodsKobo + b.deliveryKobo - (a.goodsKobo + a.deliveryKobo),
    );
    const totalGoodsKobo = storeCredits.reduce((sum, c) => sum + c.goodsKobo, 0);
    const totalDeliveryKobo = storeCredits.reduce((sum, c) => sum + c.deliveryKobo, 0);

    const lastActiveDate = [user?.lastActiveAt, p.lastConfirmedActiveAt]
      .filter((d): d is Date => Boolean(d))
      .sort((a, b) => b.getTime() - a.getTime())[0];

    return {
      userId: p.userId,
      name: p.name,
      email: user?.email ?? "",
      username: p.username,
      phone: p.phone,
      whatsappPhone: p.whatsappPhone ?? null,
      whatsappVerified: Boolean(p.whatsappVerified),
      city: p.city,
      accountStatus: status,
      accountStatusReason: p.accountStatusReason ?? null,
      accountStatusChangedAt: p.accountStatusChangedAt ? p.accountStatusChangedAt.toISOString() : null,
      accountStatusChangedBy: p.accountStatusChangedBy ?? null,
      dormancyNudgedAt: p.dormancyNudgedAt ? p.dormancyNudgedAt.toISOString() : null,
      lastActiveAt: lastActiveDate ? lastActiveDate.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      totalGoodsKobo,
      totalDeliveryKobo,
      storeCredits,
    };
  });

  const q = (params.query ?? "").trim().toLowerCase();
  const statusFilter = params.status ?? "all";
  const filtered = allDtos.filter((r) => {
    if (statusFilter === "with_credits") {
      if (r.totalGoodsKobo <= 0 && r.totalDeliveryKobo <= 0) return false;
    } else if (statusFilter !== "all" && r.accountStatus !== statusFilter) {
      return false;
    }
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q) ||
      (r.username ?? "").toLowerCase().includes(q) ||
      r.phone.toLowerCase().includes(q) ||
      (r.whatsappPhone ?? "").toLowerCase().includes(q) ||
      r.userId.toLowerCase().includes(q)
    );
  });

  const limit = Math.min(Math.max(params.limit ?? 100, 1), 250);
  return {
    recipients: filtered.slice(0, limit),
    counts,
  };
}

export async function runAdminRecipientAction(
  rawInput: unknown,
  actorEmail: string,
  deps: AdminRecipientsDeps = {},
): Promise<{ message: string }> {
  const input = adminRecipientActionSchema.parse(rawInput);
  const store = deps.store ?? createMongoAdminRecipientsStore();
  const now = (deps.now ?? (() => new Date()))();

  if (input.action === "set_status") {
    const profile = await store.findProfileByUserId(input.userId);
    if (!profile) {
      throw new AdminRecipientError(404, "RECIPIENT_NOT_FOUND", "Recipient profile was not found.");
    }
    const previousStatus = effectiveAccountStatus(profile);
    await store.updateProfileStatus({
      userId: input.userId,
      status: input.status,
      reason: input.reason,
      actorEmail,
      now,
    });
    await store.writeAuditLog({
      action: "recipient.status_changed",
      actorEmail,
      targetId: input.userId,
      details: {
        from: previousStatus,
        to: input.status,
        reason: input.reason,
        username: profile.username,
      },
      now,
    });
    const label =
      input.status === "active"
        ? "reopened"
        : input.status === "closed"
          ? "closed (gifting & reminders permanently stopped)"
          : input.status === "frozen"
            ? "frozen (gifting & reminders paused)"
            : "paused as dormant";
    return { message: `${profile.name}'s account has been ${label}.` };
  }

  // action === "rebind_email"
  const user = await store.findUserById(input.userId);
  if (!user) {
    throw new AdminRecipientError(404, "USER_NOT_FOUND", "User account was not found.");
  }
  const normalized = normalizeEmail(input.newEmail);
  if (user.emailNormalized === normalized) {
    throw new AdminRecipientError(400, "EMAIL_UNCHANGED", "That is already this user's login email.");
  }
  const existing = await store.findUserByEmail(normalized);
  if (existing && existing._id?.toHexString() !== input.userId) {
    throw new AdminRecipientError(
      409,
      "EMAIL_TAKEN",
      "Another Gumdrup account is already using that email address.",
    );
  }
  const oldEmail = user.email;
  await store.updateUserEmail({
    userId: input.userId,
    email: normalized,
    emailNormalized: normalized,
    now,
  });
  await store.writeAuditLog({
    action: "recipient.email_rebound",
    actorEmail,
    targetId: input.userId,
    details: { oldEmail, newEmail: normalized, reason: input.reason },
    now,
  });
  return {
    message: `Login email updated from ${oldEmail} to ${normalized}. She can now sign in with the new email.`,
  };
}
