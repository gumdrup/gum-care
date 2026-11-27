import type { NextResponse } from "next/server";
import { handleGetAdminPackages } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminPackages();
}
