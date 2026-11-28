import type { NextResponse } from "next/server";
import { handlePostPartnerApplication } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostPartnerApplication(request);
}
