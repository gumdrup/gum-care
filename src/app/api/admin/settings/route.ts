import type { NextResponse } from "next/server";
import { handleGetSettings, handlePatchSettings } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetSettings();
}

export async function PATCH(request: Request): Promise<NextResponse> {
  return handlePatchSettings(request);
}
