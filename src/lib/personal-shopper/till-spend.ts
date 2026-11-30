import { ObjectId } from "mongodb";
import { z } from "zod";
import { CarePassError, recordApprovedDeliverySpend, type CarePassDeps } from "@/lib/care-pass/service";
import { getBalanceKobo, type StoreCreditDeps } from "@/lib/credits/ledger";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PersonalShopperOrderDocument,
  type RecipientProfileDocument,
  type TillSpendRecord,
  type TillSpendStatus,
} from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import { sendRootAlertEmail, type RootAlertSender } from "@/lib/notifications/root-alerts";
import { createMetaWhatsAppSender, WHATSAPP_TEMPLATES, type WhatsAppSender } from "@/lib/notifications/whatsapp";
import { resolveRecipientWhatsAppPhone } from "@/lib/profile/service";
import { createSmtpDeliveryEmailSender, type DeliveryAlertEmailSender } from "./alerts";

/**
 * Personal Shopper till spend, approved by her in the app instead of a live PIN.
 *
 * The store is already paid (gift money went to it at payment), so this is her
 * consent to how much of her goods credit the delivery used. Flow:
 *   store submits till total + receipt photo  ->  she gets WhatsApp/email + an in-app card
 *   ->  she approves (credit debited, same as a till redemption) or declines (Gumdrup reviews).
 * Rules: "delivered" needs a pending or approved spend; anything still pending 48h after
 * delivery is escalated to Gumdrup.
 */

export const TILL_SPEND_ESCALATE_AFTER_MS = 48 * 60 * 60 * 1000;

const SUBMITTABLE_STATUSES = ["claimed", "shopping", "out_for_delivery", "delivered"] as const;

export class TillSpendError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TillSpendError";
    this.status = status;
    this.code = code;
  }
}

export interface TillSpendDto {
  amountKobo: number;
  receiptPhotoUrl: string;
  status: TillSpendStatus;
  submittedAt: string;
  decidedAt: string | null;
  declineReason: string | null;
  receiptCode: string | null;
  /** Handed to Gumdrup support (still pending 48h after delivery). */
  escalated: boolean;
  /** Whether her request went out on WhatsApp or email (else: in-app only). */
  notified: boolean;
}

export function serializeTillSpend(record: TillSpendRecord | null | undefined): TillSpendDto | null {
  if (!record) return null;
  return {
    amountKobo: record.amountKobo,
    receiptPhotoUrl: record.receiptPhotoUrl,
    status: record.status,
    submittedAt: record.submittedAt.toISOString(),
    decidedAt: record.decidedAt ? record.decidedAt.toISOString() : null,
    declineReason: record.declineReason,
    receiptCode: record.receiptCode,
    escalated: Boolean(record.escalatedAt),
    notified: record.notifiedChannels.length > 0,
  };
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export interface TillSpendRepository {
  findOrder(id: string): Promise<PersonalShopperOrderDocument | null>;
  /** Saves a new pending spend unless one is already approved. */
  saveTillSpend(params: { id: string; storeId: string; record: TillSpendRecord; now: Date }): Promise<PersonalShopperOrderDocument | null>;
  setNotified(id: string, submittedAt: Date, channels: string[]): Promise<void>;
  /** Atomic pending -> approved/declined for exactly this submission. */
  decide(params: {
    id: string;
    ownerUserId: string;
    submittedAt: Date;
    status: "approved" | "declined";
    declineReason: string | null;
    now: Date;
  }): Promise<PersonalShopperOrderDocument | null>;
  /** Undo an approval whose debit failed. */
  revertToPending(id: string, submittedAt: Date, now: Date): Promise<void>;
  /** Copies the approved spend onto the order's till fields (store history, completed list). */
  linkRedemption(params: { id: string; redemptionId: string; receiptCode: string; amountKobo: number; receiptPhotoUrl: string; now: Date }): Promise<void>;
  listStalePending(deliveredBefore: Date): Promise<PersonalShopperOrderDocument[]>;
  markEscalated(id: string, submittedAt: Date, now: Date): Promise<boolean>;
  /** Declined, or escalated and still pending: what Gumdrup support follows up. */
  listNeedingSupport(): Promise<PersonalShopperOrderDocument[]>;
  findProfile(userId: string): Promise<RecipientProfileDocument | null>;
  findUserEmail(userId: string): Promise<string | null>;
}

export function createMongoTillSpendRepository(): TillSpendRepository {
  const orders = async () => getCollections(await getDb()).personalShopperOrders;
  const oid = (id: string) => (ObjectId.isValid(id) ? new ObjectId(id) : null);
  return {
    async findOrder(id) {
      const _id = oid(id);
      return _id ? (await orders()).findOne({ _id }) : null;
    },
    async saveTillSpend({ id, storeId, record, now }) {
      const _id = oid(id);
      if (!_id) return null;
      return (await orders()).findOneAndUpdate(
        { _id, storeId, status: { $in: [...SUBMITTABLE_STATUSES] }, "tillSpend.status": { $ne: "approved" } },
        { $set: { tillSpend: record, updatedAt: now } },
        { returnDocument: "after" },
      );
    },
    async setNotified(id, submittedAt, channels) {
      const _id = oid(id);
      if (!_id) return;
      await (await orders()).updateOne(
        { _id, "tillSpend.submittedAt": submittedAt },
        { $set: { "tillSpend.notifiedChannels": channels } },
      );
    },
    async decide({ id, ownerUserId, submittedAt, status, declineReason, now }) {
      const _id = oid(id);
      if (!_id) return null;
      return (await orders()).findOneAndUpdate(
        { _id, ownerUserId, "tillSpend.status": "pending", "tillSpend.submittedAt": submittedAt },
        {
          $set: {
            "tillSpend.status": status,
            "tillSpend.decidedAt": now,
            "tillSpend.declineReason": declineReason,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },
    async revertToPending(id, submittedAt, now) {
      const _id = oid(id);
      if (!_id) return;
      await (await orders()).updateOne(
        { _id, "tillSpend.status": "approved", "tillSpend.submittedAt": submittedAt },
        { $set: { "tillSpend.status": "pending", "tillSpend.decidedAt": null, updatedAt: now } },
      );
    },
    async linkRedemption({ id, redemptionId, receiptCode, amountKobo, receiptPhotoUrl, now }) {
      const _id = oid(id);
      if (!_id) return;
      await (await orders()).updateOne(
        { _id },
        {
          $set: {
            redemptionId,
            tillAmountKobo: amountKobo,
            tillReceiptPhotoUrl: receiptPhotoUrl,
            "tillSpend.redemptionId": redemptionId,
            "tillSpend.receiptCode": receiptCode,
            updatedAt: now,
          },
        },
      );
    },
    async listStalePending(deliveredBefore) {
      return (await orders())
        .find({
          status: "delivered",
          deliveredAt: { $lte: deliveredBefore },
          "tillSpend.status": "pending",
          "tillSpend.escalatedAt": null,
        })
        .limit(200)
        .toArray();
    },
    async markEscalated(id, submittedAt, now) {
      const _id = oid(id);
      if (!_id) return false;
      const res = await (await orders()).updateOne(
        { _id, "tillSpend.submittedAt": submittedAt, "tillSpend.escalatedAt": null },
        { $set: { "tillSpend.escalatedAt": now, updatedAt: now } },
      );
      return res.modifiedCount === 1;
    },
    async listNeedingSupport() {
      return (await orders())
        .find({
          $or: [
            { "tillSpend.status": "declined" },
            { "tillSpend.status": "pending", "tillSpend.escalatedAt": { $ne: null } },
          ],
        })
        .sort({ updatedAt: -1 })
        .limit(100)
        .toArray();
    },
    async findProfile(userId) {
      return getCollections(await getDb()).recipientProfiles.findOne({ userId });
    },
    async findUserEmail(userId) {
      if (!ObjectId.isValid(userId)) return null;
      const user = await (await getDb())
        .collection<{ _id: ObjectId; email?: string }>("users")
        .findOne({ _id: new ObjectId(userId) }, { projection: { email: 1 } });
      return user?.email?.trim().toLowerCase() || null;
    },
  };
}

export interface TillSpendDeps {
  repo?: TillSpendRepository;
  creditsDeps?: StoreCreditDeps;
  carePassDeps?: CarePassDeps;
  whatsapp?: WhatsAppSender;
  emailSender?: DeliveryAlertEmailSender;
  rootAlert?: RootAlertSender;
  appOrigin?: string;
  now?: () => Date;
}

function resolveOrigin(override?: string): string {
  return (override?.trim() || process.env.AUTH_URL?.trim() || "https://gumdrup.com").replace(/\/+$/, "");
}

/** Where her WhatsApp / email link lands: her Actions page, scrolled to this order. */
export function tillSpendApprovalUrl(orderId: string, appOrigin?: string): string {
  return `${resolveOrigin(appOrigin)}/my-list/actions?order=${encodeURIComponent(orderId)}`;
}

// ---------------------------------------------------------------------------
// Store: submit
// ---------------------------------------------------------------------------

const submitSchema = z.object({
  orderId: z.string().trim().min(1, "Pick a delivery."),
  amountKobo: z.number().int("Till total must be whole kobo.").positive("Enter the till total."),
  receiptPhotoUrl: z.string().trim().url("Add a photo of the till receipt first.").max(500),
});

/**
 * Store submits the till total and receipt photo. Replaces any pending or declined
 * submission (she is asked again); refused once one is approved.
 */
export async function submitTillSpend(
  rawInput: unknown,
  storeId: string,
  staffEmail: string,
  deps: TillSpendDeps = {},
): Promise<TillSpendRecord> {
  const input = submitSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoTillSpendRepository();
  const now = (deps.now ?? (() => new Date()))();

  const order = await repo.findOrder(input.orderId);
  if (!order || order.storeId !== storeId) {
    throw new TillSpendError(404, "ORDER_NOT_FOUND", "Delivery order was not found for this store.");
  }
  if (!(SUBMITTABLE_STATUSES as readonly string[]).includes(order.status)) {
    throw new TillSpendError(409, "ORDER_NOT_CLAIMED", "Claim this order before submitting a till spend.");
  }
  if (order.tillSpend?.status === "approved" || order.redemptionId) {
    throw new TillSpendError(409, "ALREADY_APPROVED", "The till spend for this delivery is already approved.");
  }
  const available = await getBalanceKobo({ recipientId: order.ownerUserId, storeId, kind: "goods" }, deps.creditsDeps);
  if (input.amountKobo > available) {
    throw new TillSpendError(
      400,
      "OVER_CREDIT",
      `Her credit at your store is ${formatKobo(Math.max(0, available))}. Enter a till total within it.`,
    );
  }

  const record: TillSpendRecord = {
    amountKobo: input.amountKobo,
    receiptPhotoUrl: input.receiptPhotoUrl,
    status: "pending",
    submittedByEmail: staffEmail.trim().toLowerCase(),
    submittedAt: now,
    notifiedChannels: [],
    decidedAt: null,
    declineReason: null,
    redemptionId: null,
    receiptCode: null,
    escalatedAt: null,
  };
  const saved = await repo.saveTillSpend({ id: input.orderId, storeId, record, now });
  if (!saved) {
    throw new TillSpendError(409, "CANNOT_SUBMIT", "This delivery can't take a till spend right now.");
  }

  const channels = await notifyRecipient(saved, record, deps);
  if (channels.length > 0) {
    await repo.setNotified(input.orderId, record.submittedAt, channels);
    record.notifiedChannels = channels;
  }
  return record;
}

/** WhatsApp (approved template) and email. Best-effort: she also sees it in the app. */
async function notifyRecipient(
  order: PersonalShopperOrderDocument,
  record: TillSpendRecord,
  deps: TillSpendDeps,
): Promise<string[]> {
  const repo = deps.repo ?? createMongoTillSpendRepository();
  const orderId = order._id ? order._id.toHexString() : "";
  const [profile, email] = await Promise.all([repo.findProfile(order.ownerUserId), repo.findUserEmail(order.ownerUserId)]);
  const firstName = (profile?.name ?? order.recipientName).trim().split(/\s+/)[0] || "there";
  const amount = formatKobo(record.amountKobo);
  const url = tillSpendApprovalUrl(orderId, deps.appOrigin);
  const text = [
    `Hi ${firstName},`,
    "",
    `${order.storeName} used ${amount} of your Gumdrup credit for your Personal Shopper delivery.`,
    "Please check the till receipt and approve it, or tell us if something's wrong:",
    url,
  ].join("\n");

  const channels: string[] = [];
  const waPhone = profile ? resolveRecipientWhatsAppPhone(profile) : null;
  if (waPhone) {
    try {
      const res = await (deps.whatsapp ?? createMetaWhatsAppSender()).send({
        toPhone: waPhone,
        templateName: WHATSAPP_TEMPLATES.deliverySpendApproval,
        templateLang: "en",
        bodyText: text,
        templateParams: [firstName, order.storeName, amount],
        // URL button: base URL is set in the Meta template; this is the ?order= suffix.
        templateButtons: [{ index: 0, subType: "url", text: orderId }],
      });
      if (res.sent) channels.push("whatsapp");
    } catch {
      // Best-effort.
    }
  }
  if (email) {
    try {
      const sent = await (deps.emailSender ?? createSmtpDeliveryEmailSender()).sendEmail({
        to: email,
        subject: `Approve ${amount} from ${order.storeName} for your delivery`,
        text,
      });
      if (sent) channels.push("email");
    } catch {
      // Best-effort.
    }
  }
  return channels;
}

// ---------------------------------------------------------------------------
// Her: approve / decline
// ---------------------------------------------------------------------------

export const tillSpendDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    orderId: z.string().trim().min(1),
    /** The submission she looked at; a newer one from the store must be checked again. */
    submittedAt: z.string().trim().min(1),
  }),
  z.object({
    decision: z.literal("decline"),
    orderId: z.string().trim().min(1),
    submittedAt: z.string().trim().min(1),
    reason: z.string().trim().min(3, "Tell us briefly what's wrong.").max(300),
  }),
]);

function assertCurrentSubmission(order: PersonalShopperOrderDocument | null, ownerUserId: string, submittedAt: string) {
  if (!order || order.ownerUserId !== ownerUserId || !order.tillSpend) {
    throw new TillSpendError(404, "NOT_FOUND", "That delivery spend was not found.");
  }
  if (order.tillSpend.submittedAt.toISOString() !== submittedAt) {
    throw new TillSpendError(409, "RESUBMITTED", "The store sent an updated amount. Please check it again.");
  }
  if (order.tillSpend.status !== "pending") {
    throw new TillSpendError(409, "ALREADY_DECIDED", "You've already responded to this one.");
  }
  return order.tillSpend;
}

/** Her decision. Returns the message to show her. */
export async function decideTillSpend(rawInput: unknown, ownerUserId: string, deps: TillSpendDeps = {}): Promise<string> {
  const input = tillSpendDecisionSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoTillSpendRepository();
  const now = (deps.now ?? (() => new Date()))();
  const order = await repo.findOrder(input.orderId);
  const spend = assertCurrentSubmission(order, ownerUserId, input.submittedAt);

  if (input.decision === "decline") {
    const decided = await repo.decide({
      id: input.orderId,
      ownerUserId,
      submittedAt: spend.submittedAt,
      status: "declined",
      declineReason: input.reason,
      now,
    });
    if (!decided) throw new TillSpendError(409, "ALREADY_DECIDED", "You've already responded to this one.");
    await (deps.rootAlert ?? sendRootAlertEmail)({
      subject: `Delivery spend declined at ${order!.storeName}`,
      lines: [
        `A customer declined a Personal Shopper till spend.`,
        `Store: ${order!.storeName}`,
        `Amount: ${formatKobo(spend.amountKobo)}`,
        `Her reason: ${input.reason}`,
        `Order: ${input.orderId}`,
        "Check the receipt in Control > Store Payouts and follow up with the store.",
      ],
    }).catch(() => undefined);
    return `Thanks. We've told Gumdrup support and ${order!.storeName} will be asked to check the receipt. Nothing has been taken from your credit.`;
  }

  const approved = await repo.decide({
    id: input.orderId,
    ownerUserId,
    submittedAt: spend.submittedAt,
    status: "approved",
    declineReason: null,
    now,
  });
  if (!approved) throw new TillSpendError(409, "ALREADY_DECIDED", "You've already responded to this one.");

  let result: { redemptionId: string; receiptCode: string };
  try {
    result = await recordApprovedDeliverySpend(
      {
        idempotencyKey: `delivery-spend:${input.orderId}:${spend.submittedAt.getTime()}`,
        ownerUserId,
        storeId: order!.storeId,
        storeName: order!.storeName,
        packageId: order!.packageId,
        cycleStartDate: order!.cycleStartDate,
        amountKobo: spend.amountKobo,
        submittedByEmail: spend.submittedByEmail,
      },
      { ...deps.carePassDeps, creditsDeps: deps.creditsDeps ?? deps.carePassDeps?.creditsDeps, now: deps.now },
    );
  } catch (error) {
    await repo.revertToPending(input.orderId, spend.submittedAt, now);
    if (error instanceof CarePassError) throw new TillSpendError(error.status, error.code, error.message);
    throw error;
  }
  await repo.linkRedemption({
    id: input.orderId,
    redemptionId: result.redemptionId,
    receiptCode: result.receiptCode,
    amountKobo: spend.amountKobo,
    receiptPhotoUrl: spend.receiptPhotoUrl,
    now,
  });
  return `Approved. ${formatKobo(spend.amountKobo)} was taken from your credit at ${order!.storeName} (receipt ${result.receiptCode}).`;
}

// ---------------------------------------------------------------------------
// Gumdrup: escalation and follow-up
// ---------------------------------------------------------------------------

/** Run from the delivery cron: hands spends still pending 48h after delivery to Gumdrup. */
export async function escalateStaleTillSpends(deps: TillSpendDeps = {}): Promise<{ escalated: number }> {
  const repo = deps.repo ?? createMongoTillSpendRepository();
  const now = (deps.now ?? (() => new Date()))();
  const stale = await repo.listStalePending(new Date(now.getTime() - TILL_SPEND_ESCALATE_AFTER_MS));
  const lines: string[] = [];
  for (const order of stale) {
    if (!order._id || !order.tillSpend) continue;
    const marked = await repo.markEscalated(order._id.toHexString(), order.tillSpend.submittedAt, now);
    if (marked) {
      lines.push(`- ${order.storeName}: ${formatKobo(order.tillSpend.amountKobo)} (order ${order._id.toHexString()})`);
    }
  }
  if (lines.length > 0) {
    await (deps.rootAlert ?? sendRootAlertEmail)({
      subject: `${lines.length} delivery ${lines.length === 1 ? "spend" : "spends"} not approved after 48 hours`,
      lines: [
        "These Personal Shopper deliveries were delivered but she hasn't approved the till spend:",
        ...lines,
        "Follow up from Control > Store Payouts.",
      ],
    }).catch(() => undefined);
  }
  return { escalated: lines.length };
}

/** For Control: declined spends, and pending ones escalated after 48h. Root only. */
export interface TillSpendSupportItemDto {
  orderId: string;
  storeName: string;
  recipientName: string;
  recipientPhone: string;
  deliveredAt: string | null;
  spend: TillSpendDto;
  submittedByEmail: string;
}

export async function listTillSpendsNeedingSupport(deps: TillSpendDeps = {}): Promise<TillSpendSupportItemDto[]> {
  const repo = deps.repo ?? createMongoTillSpendRepository();
  const docs = await repo.listNeedingSupport();
  return docs.flatMap((doc) => {
    const spend = serializeTillSpend(doc.tillSpend);
    if (!doc._id || !spend || !doc.tillSpend) return [];
    return [
      {
        orderId: doc._id.toHexString(),
        storeName: doc.storeName,
        recipientName: doc.recipientName,
        recipientPhone: doc.recipientPhone,
        deliveredAt: doc.deliveredAt ? doc.deliveredAt.toISOString() : null,
        spend,
        submittedByEmail: doc.tillSpend.submittedByEmail,
      },
    ];
  });
}
