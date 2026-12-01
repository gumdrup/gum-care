import type { NextResponse } from "next/server";
import { handleGetReconciliation } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetReconciliation({}, request);
}
