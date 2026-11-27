import type { NextResponse } from "next/server";
import { handleGetOpenPackagesCron } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetOpenPackagesCron(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleGetOpenPackagesCron(request);
}
