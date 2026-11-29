"use server";

import { ZodError } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  listAllStorePayoutsForAdmin,
  markStorePayoutPaid,
  type AdminPendingStorePayoutGroupDto,
  type StorePayoutBatchDto,
} from "@/lib/care-pass/payouts";
import { CarePassError } from "@/lib/care-pass/service";
import {
  listPendingRiderAdjustmentsForAdmin,
  PersonalShopperError,
  reviewRiderFareAdjustment,
  type AdminPendingRiderAdjustmentDto,
} from "@/lib/personal-shopper/service";

export type AdminPayoutActionResult =
  | {
      ok: true;
      pendingGroups: AdminPendingStorePayoutGroupDto[];
      settledPayouts: StorePayoutBatchDto[];
      pendingAdjustments: AdminPendingRiderAdjustmentDto[];
      message: string;
    }
  | { ok: false; error: string };

export async function markStorePayoutPaidAction(input: {
  storeId: string;
  bankTransferReference: string;
}): Promise<AdminPayoutActionResult> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] });
    const batch = await markStorePayoutPaid(input, actor.email);
    const [overview, pendingAdjustments] = await Promise.all([
      listAllStorePayoutsForAdmin(),
      listPendingRiderAdjustmentsForAdmin(),
    ]);
    return {
      ok: true,
      pendingGroups: overview.pendingGroups,
      settledPayouts: overview.settledPayouts,
      pendingAdjustments,
      message: `Marked payout for ${batch.storeName} as paid (ref: ${batch.bankTransferReference}).`,
    };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof CarePassError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        error: error.issues[0]?.message ?? "Enter a valid bank transfer reference.",
      };
    }
    return { ok: false, error: "Could not mark payout as paid right now." };
  }
}

export async function reviewRiderAdjustmentAction(input: {
  orderId: string;
  decision: "approved" | "rejected";
  rejectionReason?: string;
}): Promise<AdminPayoutActionResult> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] });
    const result = await reviewRiderFareAdjustment(input, actor.email);
    const [overview, pendingAdjustments] = await Promise.all([
      listAllStorePayoutsForAdmin(),
      listPendingRiderAdjustmentsForAdmin(),
    ]);
    return {
      ok: true,
      pendingGroups: overview.pendingGroups,
      settledPayouts: overview.settledPayouts,
      pendingAdjustments,
      message:
        result.status === "approved"
          ? `Approved rider fare top-up for ${result.storeName} — added to their pending payout.`
          : `Declined rider fare adjustment for ${result.storeName}.`,
    };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof PersonalShopperError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        error: error.issues[0]?.message ?? "Invalid review input.",
      };
    }
    return { ok: false, error: "Could not review rider adjustment right now." };
  }
}
