import type { NextResponse } from "next/server";
import {
  handleGetOwnerHistory,
  handlePatchOwnerPreferences,
} from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetOwnerHistory();
}

export async function PATCH(request: Request): Promise<NextResponse> {
  return handlePatchOwnerPreferences(request);
}
