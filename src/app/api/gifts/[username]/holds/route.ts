import type { NextResponse } from "next/server";
import { handleDeleteHold, handlePostHold } from "./handlers";

export async function POST(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<NextResponse> {
  const { username } = await context.params;
  return handlePostHold(username, request);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<NextResponse> {
  const { username } = await context.params;
  return handleDeleteHold(username, request);
}
