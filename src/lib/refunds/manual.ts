import crypto from "node:crypto";
import { z } from "zod";
import { createMongoAuditLogStore, writeAuditLog, type AuditLogStore } from "@/lib/audit/log";
import {
  InsufficientCreditError,
  getBalanceKobo,
  recordAdjustment,
  type StoreCreditDeps,
} from "@/lib/credits/ledger";
import { createMongoGiftStore, type GiftStore } from "@/lib/gifting/store";

/**
 * Root-only manual refund. Refunds are not automated: the store returns the money under
 * the store agreement, and this records the matching negative `adjustment` on her credit
 * at that store, with a note. There is deliberately no store clawback here.
 */

export class ManualRefundError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ManualRefundError";
    this.status = status;
    this.code = code;
  }
}

export const manualRefundSchema = z.object({
  orderReference: z.string().trim().min(1, "Enter the order reference."),
  kind: z.enum(["goods", "delivery"]),
  amountKobo: z.number().int("Amount must be whole kobo.").positive("Enter an amount above zero."),
  note: z.string().trim().min(4, "Add a note explaining the refund.").max(500),
});

export interface ManualRefundDeps {
  giftStore?: GiftStore;
  creditsDeps?: StoreCreditDeps;
  audit?: AuditLogStore;
  now?: () => Date;
  randomId?: () => string;
}

export async function recordManualRefund(
  rawInput: unknown,
  actorEmail: string,
  deps: ManualRefundDeps = {},
): Promise<{ storeName: string; balanceAfterKobo: number }> {
  const input = manualRefundSchema.parse(rawInput);
  const giftStore = deps.giftStore ?? createMongoGiftStore();
  const now = (deps.now ?? (() => new Date()))();
  const order = await giftStore.findOrderByReference(input.orderReference);
  if (!order || (order.status !== "paid" && order.status !== "needs_review")) {
    throw new ManualRefundError(404, "ORDER_NOT_FOUND", "No paid order has that reference.");
  }

  const scope = { recipientId: order.ownerUserId, storeId: order.storeId, kind: input.kind };
  const id = (deps.randomId ?? (() => crypto.randomBytes(8).toString("hex")))();
  try {
    await recordAdjustment(
      {
        idempotencyKey: `refund:${order.reference}:${input.kind}:${id}`,
        ...scope,
        cycleId: order.packageId,
        amountKobo: -input.amountKobo,
        note: input.note,
        actorEmail,
        orderId: order._id ? order._id.toHexString() : order.reference,
      },
      deps.creditsDeps,
    );
  } catch (error) {
    if (error instanceof InsufficientCreditError) {
      throw new ManualRefundError(
        409,
        "INSUFFICIENT_CREDIT",
        `She only has ${error.availableKobo} kobo of ${input.kind} credit left at this store.`,
      );
    }
    throw error;
  }

  await writeAuditLog(deps.audit ?? createMongoAuditLogStore(), {
    action: "credit.manual_refund",
    entityType: "credit",
    entityId: order.reference,
    actorEmail,
    note: input.note,
    details: { storeId: order.storeId, kind: input.kind, amountKobo: input.amountKobo },
    createdAt: now,
  });

  return { storeName: order.storeName, balanceAfterKobo: await getBalanceKobo(scope, deps.creditsDeps) };
}
