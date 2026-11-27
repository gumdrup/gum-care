import type { NextResponse } from "next/server";
import { handlePostCheckout } from "./handlers";

export async function POST(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<NextResponse> {
  const { username } = await context.params;
  return handlePostCheckout(username, request);
}
