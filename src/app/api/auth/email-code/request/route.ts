import type { NextResponse } from "next/server";
import { handleRequestEmailCode } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handleRequestEmailCode(request);
}
