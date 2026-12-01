import { NextResponse } from "next/server";
import { sendStorePurchaseDigests, type PurchasesDeps } from "@/lib/partner/purchases";

/** Daily Purchases digest to each store (one email a day, claimed per store per Lagos date). */
export async function handlePurchaseDigestCron(
  request: Request,
  options: { cronSecret?: string; deps?: PurchasesDeps } = {},
): Promise<NextResponse> {
  const secret = (options.cronSecret ?? process.env.CRON_SECRET)?.trim();
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (secret && authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!secret && process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 500 });
  }
  const summary = await sendStorePurchaseDigests(options.deps);
  return NextResponse.json({ ok: true, ...summary }, { status: 200 });
}
