import type { NextResponse } from "next/server";
import { handleGetGiftPage } from "./handlers";

export async function GET(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<NextResponse> {
  const { username } = await context.params;
  return handleGetGiftPage(username, request);
}
