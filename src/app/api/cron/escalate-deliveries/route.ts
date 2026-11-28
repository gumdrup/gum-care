import type { NextResponse } from "next/server";
import { handleEscalateDeliveriesCron } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleEscalateDeliveriesCron(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleEscalateDeliveriesCron(request);
}
