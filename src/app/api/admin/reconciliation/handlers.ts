import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import { formatKobo } from "@/lib/money";
import {
  listPendingRiderAdjustmentsForAdmin,
  PersonalShopperError,
  reviewRiderFareAdjustment,
  type AdminPendingRiderAdjustmentDto,
} from "@/lib/personal-shopper/service";
import { listTillSpendsNeedingSupport, type TillSpendSupportItemDto } from "@/lib/personal-shopper/till-spend";
import { listStoreReconciliation, pageStorePayments, type StoreReconciliationDto } from "@/lib/reconciliation/service";

/**
 * Read-only reconciliation for the control app (stores are paid at payment, so
 * nothing is paid out), plus Root's review of rider fare top-ups. Root only.
 */
export interface ReconciliationView {
  stores: StoreReconciliationDto[];
  pendingAdjustments: AdminPendingRiderAdjustmentDto[];
  /** Delivery till spends she declined, or hasn't approved 48h after delivery. */
  tillSpendIssues: TillSpendSupportItemDto[];
}

export interface ReconciliationHandlerDeps {
  guard?: AuthGuardDeps;
  load?: () => Promise<ReconciliationView>;
}

async function loadReconciliationView(): Promise<ReconciliationView> {
  const [stores, pendingAdjustments, tillSpendIssues] = await Promise.all([
    listStoreReconciliation(),
    listPendingRiderAdjustmentsForAdmin(),
    listTillSpendsNeedingSupport(),
  ]);
  return { stores, pendingAdjustments, tillSpendIssues };
}

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof PersonalShopperError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid review input." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function handleGetReconciliation(
  deps: ReconciliationHandlerDeps = {},
  request?: Request,
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
    // `?storeId=&cursor=`: the next page of one store's payments.
    const params = request ? new URL(request.url).searchParams : null;
    const storeId = params?.get("storeId")?.trim();
    if (storeId) {
      return NextResponse.json(await pageStorePayments(storeId, params?.get("cursor") ?? null), { headers: noStore });
    }
    return NextResponse.json(await (deps.load ?? loadReconciliationView)(), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load reconciliation right now.");
  }
}

/**
 * Approves or declines one rider fare top-up: body `{ orderId, decision, rejectionReason? }`
 * (validated by the service). Approved amounts come from her delivery credit first.
 */
export async function handlePostRiderReview(
  request: Request,
  deps: ReconciliationHandlerDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] }, deps.guard);
    const body: unknown = await request.json().catch(() => null);
    const result = await reviewRiderFareAdjustment(body, actor.email);
    const message =
      result.status === "approved"
        ? `Approved ${formatKobo(result.approvedTopUpKobo ?? 0)} for ${result.storeName}: ${formatKobo(result.creditSpentKobo)} from her concierge credit${result.outstandingKobo > 0 ? `, ${formatKobo(result.outstandingKobo)} for her to pay` : ""}.`
        : `Declined the rider fare adjustment for ${result.storeName}.`;
    return NextResponse.json({ message, ...(await (deps.load ?? loadReconciliationView)()) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not review the rider adjustment right now.");
  }
}
