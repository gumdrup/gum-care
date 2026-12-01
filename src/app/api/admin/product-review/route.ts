import type { NextResponse } from "next/server";
import { handleGetProductReview, handlePostProductReview } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetProductReview({}, request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostProductReview(request);
}
