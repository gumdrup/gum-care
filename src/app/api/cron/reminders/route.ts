import type { NextResponse } from "next/server";
import { handleRunRemindersSchedule } from "./handlers";

export async function GET(request: Request): Promise<NextResponse> {
  return handleRunRemindersSchedule(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleRunRemindersSchedule(request);
}
