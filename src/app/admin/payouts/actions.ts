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

export type AdminPayoutActionResult =
  | {
      ok: true;
      pendingGroups: AdminPendingStorePayoutGroupDto[];
      settledPayouts: StorePayoutBatchDto[];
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
    const overview = await listAllStorePayoutsForAdmin();
    return {
      ok: true,
      pendingGroups: overview.pendingGroups,
      settledPayouts: overview.settledPayouts,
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
