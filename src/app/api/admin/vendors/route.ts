import type { NextResponse } from "next/server";
import { handleGetAdminVendors, handlePostAdminVendor } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminVendors();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostAdminVendor(request);
}
