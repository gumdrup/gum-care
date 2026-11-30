"use server";

import { ZodError } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  listPendingRiderAdjustmentsForAdmin,
  PersonalShopperError,
  reviewRiderFareAdjustment,
  type AdminPendingRiderAdjustmentDto,
} from "@/lib/personal-shopper/service";
import { formatKobo } from "@/lib/money";

export type RiderReviewResult =
  | { ok: true; pendingAdjustments: AdminPendingRiderAdjustmentDto[]; message: string }
  | { ok: false; error: string };

/** Root reviews a rider fare top-up. Approved amounts come from her delivery credit first, then from her. */
export async function reviewRiderAdjustmentAction(input: {
  orderId: string;
  decision: "approved" | "rejected";
  rejectionReason?: string;
}): Promise<RiderReviewResult> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] });
    const result = await reviewRiderFareAdjustment(input, actor.email);
    const pendingAdjustments = await listPendingRiderAdjustmentsForAdmin();
    return {
      ok: true,
      pendingAdjustments,
      message:
        result.status === "approved"
          ? `Approved ${formatKobo(result.approvedTopUpKobo ?? 0)} for ${result.storeName}: ${formatKobo(result.creditSpentKobo)} from her delivery credit${result.outstandingKobo > 0 ? `, ${formatKobo(result.outstandingKobo)} for her to pay` : ""}.`
          : `Declined the rider fare adjustment for ${result.storeName}.`,
    };
  } catch (error) {
    if (isAuthorizationError(error)) return { ok: false, error: error.message };
    if (error instanceof PersonalShopperError) return { ok: false, error: error.message };
    if (error instanceof ZodError) return { ok: false, error: error.issues[0]?.message ?? "Invalid review input." };
    return { ok: false, error: "Could not review rider adjustment right now." };
  }
}
