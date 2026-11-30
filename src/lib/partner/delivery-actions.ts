import { z } from "zod";
import {
  advancePersonalShopperOrderStatus,
  attachTillRedemptionToDelivery,
  claimPersonalShopperOrder,
  requestRiderFareAdjustment,
} from "@/lib/personal-shopper/service";
import { submitTillSpend } from "@/lib/personal-shopper/till-spend";

/**
 * Store staff's Personal Shopper delivery actions as one JSON command, for the
 * store app's POST /api/partner/deliveries. Replaces the server actions in
 * src/app/partner/actions.ts. Field-level validation stays in the service.
 */
const orderId = z.string().trim().min(1, "Pick a delivery.");

export const deliveryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), orderId }),
  z.object({
    action: z.literal("advance"),
    orderId,
    nextStatus: z.enum(["shopping", "out_for_delivery", "delivered"]),
    tillReceiptPhotoUrl: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal("attach_redemption"),
    orderId,
    redemptionId: z.string(),
    tillAmountKobo: z.number(),
    tillReceiptPhotoUrl: z.string().nullable().optional(),
  }),
  // Till total + receipt photo for her to approve in the app (replaces the live PIN).
  z.object({
    action: z.literal("submit_till_spend"),
    orderId,
    amountKobo: z.number(),
    receiptPhotoUrl: z.string(),
  }),
  z.object({
    action: z.literal("rider_adjustment"),
    orderId,
    actualFareKobo: z.number(),
    receiptPhotoUrl: z.string(),
    note: z.string().nullable().optional(),
  }),
]);

export type DeliveryAction = z.infer<typeof deliveryActionSchema>;

const ADVANCE_MESSAGES = {
  shopping: "Marked as shopping in store.",
  out_for_delivery: "Marked as out for delivery.",
  delivered: "Marked delivered! Concierge fee and delivery allowance are now queued in Store Payouts.",
} as const;

/** Runs one action at `storeId` (already authorised). Returns the message to show staff. */
export async function runDeliveryAction(
  rawInput: unknown,
  storeId: string,
  staffEmail: string,
): Promise<string> {
  const input = deliveryActionSchema.parse(rawInput);
  switch (input.action) {
    case "claim":
      await claimPersonalShopperOrder(input.orderId, storeId, staffEmail);
      return "Order claimed! Contact the customer to confirm drop-off address and any item preferences.";
    case "advance":
      await advancePersonalShopperOrderStatus(
        {
          orderId: input.orderId,
          nextStatus: input.nextStatus,
          tillReceiptPhotoUrl: input.tillReceiptPhotoUrl || undefined,
        },
        storeId,
      );
      return ADVANCE_MESSAGES[input.nextStatus];
    case "attach_redemption":
      await attachTillRedemptionToDelivery(
        {
          orderId: input.orderId,
          redemptionId: input.redemptionId,
          tillAmountKobo: input.tillAmountKobo,
          tillReceiptPhotoUrl: input.tillReceiptPhotoUrl || undefined,
        },
        storeId,
      );
      return "Till spend verified and linked to this delivery.";
    case "submit_till_spend": {
      const spend = await submitTillSpend(
        { orderId: input.orderId, amountKobo: input.amountKobo, receiptPhotoUrl: input.receiptPhotoUrl },
        storeId,
        staffEmail,
      );
      const via = spend.notifiedChannels.length > 0 ? ` by ${spend.notifiedChannels.join(" and ")}` : " in the app";
      return `Sent to her for approval${via}. You can carry on with the delivery meanwhile.`;
    }
    case "rider_adjustment":
      await requestRiderFareAdjustment(
        {
          orderId: input.orderId,
          actualFareKobo: input.actualFareKobo,
          receiptPhotoUrl: input.receiptPhotoUrl,
          note: input.note || undefined,
        },
        storeId,
        staffEmail,
      );
      return "Rider fare adjustment submitted with receipt. Gumdrup finance will review before payout.";
  }
}
