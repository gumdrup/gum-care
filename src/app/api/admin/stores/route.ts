import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { runStoreAdminAction } from "@/lib/admin/store-actions";
import { isAuthorizationError, requireActor, toAuthErrorResponse } from "@/lib/auth/guard";
import {
  countArchivedPartnerApplications,
  listPartnerApplications,
  pageArchivedPartnerApplications,
} from "@/lib/inquiries/service";
import { getSettings } from "@/lib/settings/service";
import { publishStoreChanged } from "@/lib/realtime/publish";
import { listGroupedStoreRequests, listPartnerStores, StoreServiceError } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

async function loadStoresView() {
  const [stores, requests, applications, archivedApplicationsCount, settings] = await Promise.all([
    listPartnerStores(),
    listGroupedStoreRequests(),
    listPartnerApplications(),
    countArchivedPartnerApplications(),
    getSettings(),
  ]);
  return {
    stores,
    requests,
    /** Applications still to act on (new or reviewed). Onboarded/dismissed load in pages. */
    applications,
    archivedApplicationsCount,
    discoveryRadiusKm: settings.storeDiscoveryRadiusKm,
  };
}

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check the store details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/**
 * Partner stores, store requests and open applications for the control app. Root only.
 * `?list=archived_applications&cursor=` returns one page of onboarded or dismissed applications.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const params = new URL(request.url).searchParams;
    if (params.get("list") === "archived_applications") {
      return NextResponse.json(await pageArchivedPartnerApplications(params.get("cursor")), { headers: noStore });
    }
    return NextResponse.json(await loadStoresView(), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load partner stores right now.");
  }
}

/** Runs one store action (see storeAdminActionSchema) and returns the refreshed view. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] });
    const body: unknown = await request.json().catch(() => null);
    const store = await runStoreAdminAction(body, actor.email);
    const action =
      body && typeof body === "object" && "action" in body && typeof (body as { action?: unknown }).action === "string"
        ? (body as { action: string }).action
        : undefined;
    if (store) {
      await publishStoreChanged(store.id, store.status, action);
    }
    return NextResponse.json({ store, ...(await loadStoresView()) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not update the store right now.");
  }
}
