import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getOrderView,
  rollRefundDueToNextPackage,
  type GiftingDeps,
} from "@/lib/gifting/service";

const rollSchema = z.object({
  refundDueId: z.string().trim().min(1, "Refund item is required."),
});

const NOINDEX_HEADERS = { "X-Robots-Tag": "noindex, nofollow" } as const;

export async function handlePostRollRefundDue(
  reference: string,
  request: Request,
  deps: GiftingDeps = {},
): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const parsed = rollSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const result = await rollRefundDueToNextPackage(
    reference,
    parsed.data.refundDueId,
    deps,
  );
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 409;
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status, headers: NOINDEX_HEADERS },
    );
  }

  const order = await getOrderView(reference, deps);
  return NextResponse.json({ ok: true, order }, { status: 200, headers: NOINDEX_HEADERS });
}
