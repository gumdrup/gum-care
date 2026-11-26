import type { NextResponse } from "next/server";
import {
  handleDeleteHeaderImage,
  handleUploadHeaderImage,
} from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handleUploadHeaderImage(request);
}

export async function DELETE(): Promise<NextResponse> {
  return handleDeleteHeaderImage();
}
