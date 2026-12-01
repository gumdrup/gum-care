import type { NextResponse } from "next/server";
import { handleGetReconciliation, handlePostRiderReview } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetReconciliation({}, request);
}

/** Root reviews a rider fare top-up. */
export async function POST(request: Request): Promise<NextResponse> {
  return handlePostRiderReview(request);
}
