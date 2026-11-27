import type { NextResponse } from "next/server";
import { handleGetAdminTeam, handlePostAdminTeam } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminTeam();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostAdminTeam(request);
}
