import { z } from "zod";
import { mirrorExternalProductImageUrl } from "@/lib/media/product-image";
import {
  deactivateStoreProduct,
  submitStoreProduct,
  updateStoreProductPrice,
} from "@/lib/stores/products";

/**
 * A store manager's catalogue actions as one JSON command, for the store app's
 * POST /api/partner/products. Replaces the product server actions in
 * src/app/partner/actions.ts. Field-level validation stays in the product service.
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
    replaceProductId: z.string().optional(),
  }),
  z.object({ action: z.literal("update_price"), productId, priceKobo: z.number() }),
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
      await submitStoreProduct(
        {
          storeId,
          categoryId: input.categoryId,
          name: input.name,
          description: input.description ?? "",
          brandName: input.brandName ?? null,
          photoUrl,
          priceKobo: input.priceKobo,
          replaceProductId: input.replaceProductId || undefined,
        },
        { autoApprove: false },
      );
      return "Submitted for Gumdrup review. Once approved, it goes live immediately.";
    }
    case "update_price":
      await updateStoreProductPrice({ storeId, productId: input.productId, priceKobo: input.priceKobo });
      return "Shelf price updated immediately.";
    case "deactivate":
      await deactivateStoreProduct({ storeId, productId: input.productId });
      return "Product deactivated and slot freed up.";
  }
}
