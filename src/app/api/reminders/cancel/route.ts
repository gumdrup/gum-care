import type { NextResponse } from "next/server";
import { handlePostCancelReminder } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostCancelReminder(request);
}
