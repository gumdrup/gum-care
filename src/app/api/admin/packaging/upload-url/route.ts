import type { NextResponse } from "next/server";
import { handleCreatePackagingUploadUrl } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handleCreatePackagingUploadUrl(request);
}
