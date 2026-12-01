import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import type { RefundDueDocument, RefundDueStatus } from "@/lib/db/collections";
import { createMongoGiftStore, type GiftStore } from "@/lib/gifting/store";
import {
  ManualRefundError,
  recordManualRefund,
  type ManualRefundDeps,
} from "@/lib/refunds/manual";
import { ZodError } from "zod";
import { clampPageSize, pageInMemory } from "@/lib/pagination";

export interface AdminRefundsHandlerDeps {
  guard?: AuthGuardDeps;
  store?: GiftStore;
  now?: () => Date;
}

const patchRefundSchema = z.object({
  id: z.string().trim().min(1, "Refund ID is required."),
  status: z.enum(["refunded"]),
  note: z.string().trim().max(240).optional(),
});

export interface AdminRefundDueDto {
  id: string;
  orderId: string;
  reference: string;
  productId: string;
  productName: string;
  kind: RefundDueDocument["kind"];
  amountKobo: number;
  giverEmail: string;
  status: RefundDueStatus;
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export function serializeRefundDue(doc: RefundDueDocument): AdminRefundDueDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    orderId: doc.orderId,
    reference: doc.reference,
    productId: doc.productId,
    productName: doc.productName,
    kind: doc.kind,
    amountKobo: doc.amountKobo,
    giverEmail: doc.giverEmail,
    status: doc.status,
    note: doc.note,
    createdAt: doc.createdAt.toISOString(),
    resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
  };
}

export async function handleGetAdminRefunds(
  request: Request,
  deps: AdminRefundsHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const status =
    statusParam === "due" || statusParam === "refunded"
      ? statusParam
      : undefined;

  const store = deps.store ?? createMongoGiftStore();
  const cursor = url.searchParams.get("cursor");
  const limit = clampPageSize(url.searchParams.get("limit"));
  const [rows, counts] = await Promise.all([
    store.listRefundDues(status, { cursor, limit }),
    store.countRefundDues ? store.countRefundDues() : Promise.resolve(null),
  ]);
  // Paged in memory too, so stores that ignore the page option still return one page.
  const page = pageInMemory(rows, cursor, limit, (d) => d.createdAt);
  return NextResponse.json(
    { refunds: page.items.map(serializeRefundDue), nextCursor: page.nextCursor, counts },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function handlePatchAdminRefund(
  request: Request,
  deps: AdminRefundsHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = patchRefundSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid refund update." },
      { status: 400 },
    );
  }

  const store = deps.store ?? createMongoGiftStore();
  const now = (deps.now ?? (() => new Date()))();
  const resolved = await store.resolveRefundDue(
    parsed.data.id,
    parsed.data.status,
    now,
    parsed.data.note ? parsed.data.note : null,
  );

  if (!resolved) {
    return NextResponse.json(
      { error: "Refund entry not found or already resolved." },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}

/** Root-only manual refund: records a negative ledger adjustment with a note. */
export async function handlePostManualRefund(
  request: Request,
  deps: AdminRefundsHandlerDeps & { refund?: ManualRefundDeps } = {},
): Promise<NextResponse> {
  let actorEmail: string;
  try {
    actorEmail = (await requireActor({ allowedRoles: ["root"] }, deps.guard)).email;
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const result = await recordManualRefund(raw, actorEmail, {
      giftStore: deps.store,
      now: deps.now,
      ...deps.refund,
    });
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof ManualRefundError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Check the refund details." }, { status: 400 });
    }
    throw error;
  }
}
