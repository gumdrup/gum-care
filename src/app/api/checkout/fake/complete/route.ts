import type { NextResponse } from "next/server";
import { handlePostFakeComplete } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostFakeComplete(request);
}
