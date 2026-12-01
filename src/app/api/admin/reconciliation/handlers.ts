import { NextResponse } from "next/server";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import { listTillSpendsNeedingSupport, type TillSpendSupportItemDto } from "@/lib/personal-shopper/till-spend";
import { listStoreReconciliation, pageStorePayments, type StoreReconciliationDto } from "@/lib/reconciliation/service";

/**
 * Read-only reconciliation for the control app (stores are paid at payment, so
 * nothing is paid out). Root only.
 */
export interface ReconciliationView {
  stores: StoreReconciliationDto[];
  /** Delivery till spends she declined, or hasn't approved 48h after delivery. */
  tillSpendIssues: TillSpendSupportItemDto[];
}

export interface ReconciliationHandlerDeps {
  guard?: AuthGuardDeps;
  load?: () => Promise<ReconciliationView>;
}

async function loadReconciliationView(): Promise<ReconciliationView> {
  const [stores, tillSpendIssues] = await Promise.all([listStoreReconciliation(), listTillSpendsNeedingSupport()]);
  return { stores, tillSpendIssues };
}

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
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
