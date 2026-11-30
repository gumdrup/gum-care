import type { NextResponse } from "next/server";
import {
  handleGetAdminRefunds,
  handlePatchAdminRefund,
  handlePostManualRefund,
} from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAdminRefunds(request);
}

export async function PATCH(request: Request): Promise<NextResponse> {
  return handlePatchAdminRefund(request);
}

/** Root-only manual refund: records a ledger adjustment and a note. */
export async function POST(request: Request): Promise<NextResponse> {
  return handlePostManualRefund(request);
}
