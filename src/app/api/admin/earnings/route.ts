import type { NextResponse } from "next/server";
import { handleGetAdminEarnings } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminEarnings();
}
