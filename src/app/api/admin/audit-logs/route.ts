import type { NextResponse } from "next/server";
import { handleGetAuditLogs } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAuditLogs(request);
}
