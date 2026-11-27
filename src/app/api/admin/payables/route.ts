import type { NextResponse } from "next/server";
import { handleGetAdminPayables, handlePatchAdminPayable } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminPayables();
}

export async function PATCH(request: Request): Promise<NextResponse> {
  return handlePatchAdminPayable(request);
}
