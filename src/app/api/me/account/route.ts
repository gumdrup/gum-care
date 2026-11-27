import type { NextResponse } from "next/server";
import { handleDeleteOwnerAccount } from "./handlers";

export async function DELETE(request: Request): Promise<NextResponse> {
  return handleDeleteOwnerAccount(request);
}
