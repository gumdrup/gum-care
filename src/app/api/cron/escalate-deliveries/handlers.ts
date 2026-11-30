import { NextResponse } from "next/server";
import {
  escalateUnclaimedDeliveries,
  type DeliveryAlertDeps,
} from "@/lib/personal-shopper/alerts";
import { escalateStaleTillSpends, type TillSpendDeps } from "@/lib/personal-shopper/till-spend";

export async function handleEscalateDeliveriesCron(
  request: Request,
  options: { cronSecret?: string; deps?: DeliveryAlertDeps; tillSpendDeps?: TillSpendDeps } = {},
): Promise<NextResponse> {
  const secret = (options.cronSecret ?? process.env.CRON_SECRET)?.trim();
  const authHeader = request.headers.get("authorization")?.trim() ?? "";

  if (secret && authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!secret && process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 500 },
    );
  }

  const summary = await escalateUnclaimedDeliveries(options.deps);
  // Same job: till spends still unapproved 48h after delivery go to Gumdrup.
  const tillSpends = await escalateStaleTillSpends(options.tillSpendDeps).catch(() => ({ escalated: 0 }));
  return NextResponse.json({ ok: true, ...summary, tillSpendsEscalated: tillSpends.escalated }, { status: 200 });
}
