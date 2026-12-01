import { NextResponse } from "next/server";
import { isAuthorizationError } from "@/lib/auth/guard";
import {
  mirrorExternalProductImageUrl,
  ProductImageError,
  uploadProductImageBuffer,
} from "@/lib/media/product-image";
import { checkProductPhoto, rememberApprovedPhoto } from "@/lib/media/photo-check";
import { requirePartnerStoreManager } from "@/lib/partner/auth";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const rawStoreId = formData.get("storeId");
      const storeId = typeof rawStoreId === "string" ? rawStoreId.trim() : "";
      const file = formData.get("file");

      const staff = await requirePartnerStoreManager(storeId || undefined);

      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Please choose an image file to upload." },
          { status: 400 },
        );
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      // Automatic photo check first: a flagged photo is refused here, so the store knows at once.
      const verdict = await checkProductPhoto(buffer, file.type || "image/jpeg");
      if (verdict === "flagged") {
        return NextResponse.json(
          { error: "This photo didn't pass our automatic check. Please choose a different photo.", code: "PHOTO_FLAGGED" },
          { status: 422 },
        );
      }
      const uploaded = await uploadProductImageBuffer({
        storeId: staff.activeStore.id,
        buffer,
      });
      if (verdict === "approved") await rememberApprovedPhoto(uploaded.url).catch(() => undefined);

      return NextResponse.json(
        { url: uploaded.url, key: uploaded.key },
        { status: 200 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      storeId?: string;
      imageUrl?: string;
    };
    const staff = await requirePartnerStoreManager(body.storeId);
    const rawUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";

    if (!rawUrl) {
      return NextResponse.json(
        { error: "Enter an image URL to import." },
        { status: 400 },
      );
    }

    const url = await mirrorExternalProductImageUrl({
      storeId: staff.activeStore.id,
      url: rawUrl,
    });

    return NextResponse.json({ url }, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof ProductImageError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not upload product image right now." },
      { status: 500 },
    );
  }
}
