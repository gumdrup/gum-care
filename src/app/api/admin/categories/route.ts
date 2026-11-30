import type { NextResponse } from "next/server";
import { handleGetAdminCategories, handlePostAdminCategory } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminCategories();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostAdminCategory(request);
}
