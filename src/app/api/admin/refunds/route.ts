import type { NextResponse } from "next/server";
import { handleGetAdminRefunds, handlePatchAdminRefund } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAdminRefunds(request);
}

export async function PATCH(request: Request): Promise<NextResponse> {
  return handlePatchAdminRefund(request);
}
