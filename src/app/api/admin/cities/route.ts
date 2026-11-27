import type { NextResponse } from "next/server";
import { handleGetAdminCities, handlePostAdminCity } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetAdminCities();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handlePostAdminCity(request);
}
