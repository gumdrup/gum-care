import type { NextResponse } from "next/server";
import {
  handleGetAdminPackageDetail,
  handlePostAdminPackageAction,
} from "./handlers";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  return handleGetAdminPackageDetail(id);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  return handlePostAdminPackageAction(id, request);
}
