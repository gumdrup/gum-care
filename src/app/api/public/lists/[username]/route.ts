import type { NextResponse } from "next/server";
import { handleGetPublicList } from "./handlers";

export async function GET(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<NextResponse> {
  const { username } = await context.params;
  return handleGetPublicList(username, { request });
}
