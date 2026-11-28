import type { NextResponse } from "next/server";
import { handlePostContactInquiry } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostContactInquiry(request);
}
