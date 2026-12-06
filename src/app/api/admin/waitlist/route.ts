import type { NextResponse } from "next/server";
import { handleGetAdminWaitlist } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAdminWaitlist(request);
}
