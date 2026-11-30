import type { NextResponse } from "next/server";
import { handleGetProductReview, handlePostProductReview } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetProductReview();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostProductReview(request);
}
