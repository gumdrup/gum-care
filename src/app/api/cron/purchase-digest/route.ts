import type { NextResponse } from "next/server";
import { handlePurchaseDigestCron } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handlePurchaseDigestCron(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePurchaseDigestCron(request);
}
