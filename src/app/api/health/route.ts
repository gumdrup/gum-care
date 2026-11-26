import { NextResponse } from "next/server";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    status: "ok",
    service: "gumdrup",
    timestamp: new Date().toISOString(),
  });
}
