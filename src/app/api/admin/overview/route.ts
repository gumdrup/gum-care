import type { NextResponse } from "next/server";
import { handleGetAdminOverview } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAdminOverview(request);
}
