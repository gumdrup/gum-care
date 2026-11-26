import type { NextResponse } from "next/server";
import { handleGetCatalogue, handleSaveCatalogueProduct } from "./handlers";

export async function GET(): Promise<NextResponse> {
  return handleGetCatalogue();
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleSaveCatalogueProduct(request);
}
