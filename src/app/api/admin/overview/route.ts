import type { NextResponse } from "next/server";
import { handleGetAdminOverview } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminOverview();
}
