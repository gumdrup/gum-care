import { z } from "zod";
import { photoModerationOnSave } from "@/lib/media/photo-check";
import { isAlreadyGumdrupHostedImage, mirrorExternalProductImageUrl } from "@/lib/media/product-image";
import {
  deactivateStoreProduct,
  submitStoreProduct,
  updateStoreProductListing,
  updateStoreProductPrice,
} from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

/**
 * A store manager's catalogue actions as one JSON command, for the store app's
 * POST /api/partner/products. Products go live as soon as they're added (no review step);
 * photos get the automatic check. Field-level validation stays in the product service.
 */
const productId = z.string().trim().min(1, "Pick a product.");

export const productActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("submit"),
    categoryId: z.string(),
    name: z.string(),
    description: z.string().optional(),
    brandName: z.string().nullable().optional(),
    photoUrl: z.string().optional(),
    priceKobo: z.number(),
    inStock: z.boolean().optional(),
  }),
  z.object({ action: z.literal("update_price"), productId, priceKobo: z.number() }),
  z.object({ action: z.literal("set_stock"), productId, inStock: z.boolean() }),
  /** A photo already uploaded to Gumdrup (photo upload route), or "" to remove the photo. */
  z.object({ action: z.literal("set_photo"), productId, photoUrl: z.string().max(1000) }),
  z.object({ action: z.literal("deactivate"), productId }),
]);

export type ProductAction = z.infer<typeof productActionSchema>;

/** Runs one action at `storeId` (manager access already checked). Returns the message to show. */
export async function runProductAction(rawInput: unknown, storeId: string): Promise<string> {
  const input = productActionSchema.parse(rawInput);
  switch (input.action) {
    case "submit": {
      // A pasted outside URL is copied into Gumdrup storage before it is saved.
      const rawPhotoUrl = (input.photoUrl ?? "").trim();
      const photoUrl = rawPhotoUrl ? await mirrorExternalProductImageUrl({ storeId, url: rawPhotoUrl }) : "";
      const created = await submitStoreProduct(
        {
          storeId,
          categoryId: input.categoryId,
          name: input.name,
          description: input.description ?? "",
          brandName: input.brandName ?? null,
          photoUrl,
          priceKobo: input.priceKobo,
          inStock: input.inStock ?? true,
        },
      );
      if (photoUrl) {
        const moderation = await photoModerationOnSave({ storeId, productId: created.id, photoUrl });
        await updateStoreProductListing({ storeId, productId: created.id, photo: { url: photoUrl, moderation } });
      }
      return `${created.name} is live.`;
    }
    case "update_price":
      await updateStoreProductPrice({ storeId, productId: input.productId, priceKobo: input.priceKobo });
      return "Shelf price updated immediately.";
    case "set_stock": {
      const updated = await updateStoreProductListing({ storeId, productId: input.productId, inStock: input.inStock });
      return input.inStock ? `${updated.name} is back in stock.` : `${updated.name} is marked out of stock.`;
    }
    case "set_photo": {
      const url = input.photoUrl.trim();
      if (url && !isAlreadyGumdrupHostedImage(url)) {
        throw new StoreServiceError(400, "INVALID_PHOTO", "Upload the photo first.");
      }
      const moderation = url ? await photoModerationOnSave({ storeId, productId: input.productId, photoUrl: url }) : "approved";
      const updated = await updateStoreProductListing({ storeId, productId: input.productId, photo: { url, moderation } });
      return url ? `Photo added to ${updated.name}.` : `Photo removed from ${updated.name}.`;
    }
    case "deactivate":
      await deactivateStoreProduct({ storeId, productId: input.productId });
      return "Product removed from your catalogue.";
  }
}
