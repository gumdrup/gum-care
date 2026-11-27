import type { NextResponse } from "next/server";
import { handlePostRollRefundDue } from "./handlers";

export async function POST(
  request: Request,
  context: { params: Promise<{ reference: string }> },
): Promise<NextResponse> {
  const { reference } = await context.params;
  return handlePostRollRefundDue(reference, request);
}
