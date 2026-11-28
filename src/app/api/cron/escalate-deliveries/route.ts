import { NextResponse } from "next/server";
import {
  escalateUnclaimedDeliveries,
  type DeliveryAlertDeps,
} from "@/lib/personal-shopper/alerts";

export async function handleEscalateDeliveriesCron(
  request: Request,
  options: { cronSecret?: string; deps?: DeliveryAlertDeps } = {},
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
  return NextResponse.json({ ok: true, ...summary }, { status: 200 });
}

export async function GET(request: Request): Promise<NextResponse> {
  return handleEscalateDeliveriesCron(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleEscalateDeliveriesCron(request);
}
