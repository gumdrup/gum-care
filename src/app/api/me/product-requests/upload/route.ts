import { NextResponse } from "next/server";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  ProductImageError,
  uploadProductImageBuffer,
} from "@/lib/media/product-image";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";

export async function POST(request: Request): Promise<NextResponse> {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const limit = publicLookupLimiter.check(`prod-req-img:${actor.userId}:${getClientIp(request.headers)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many uploads right now. Please wait a minute." },
      { status: 429 },
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { error: "Choose a JPG, PNG, or WebP photo to upload." },
        { status: 400 },
      );
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadProductImageBuffer({
      storeId: `requests-${actor.userId}`,
      buffer,
    });
    return NextResponse.json({ ok: true, url: uploaded.url }, { status: 200 });
  } catch (error) {
    if (error instanceof ProductImageError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not upload that photo right now." },
      { status: 500 },
    );
  }
}
