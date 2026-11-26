import type { NextResponse } from "next/server";
import { handleCreateCatalogueUploadUrl } from "./handlers";

export async function POST(request: Request): Promise<NextResponse> {
  return handleCreateCatalogueUploadUrl(request);
}
