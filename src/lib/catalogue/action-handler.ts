import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listCatalogueProducts,
  saveCatalogueProduct,
  type CatalogueServiceDeps,
  type SerializedCatalogueProduct,
} from "@/lib/catalogue/service";

export type SaveCatalogueActionResult =
  | { ok: true; products: SerializedCatalogueProduct[] }
  | { ok: false; status: number; error: string };

export async function runSaveCatalogueProductAction(
  input: unknown,
  deps: { auth?: AuthGuardDeps; catalogue?: CatalogueServiceDeps } = {},
): Promise<SaveCatalogueActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    await saveCatalogueProduct(input, deps.catalogue);
    const products = await listCatalogueProducts(deps.catalogue);
    if (!deps.catalogue?.store) {
      revalidatePath("/admin/catalogue");
      revalidatePath("/my-list");
    }
    return { ok: true, products };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, status: error.status, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        status: 400,
        error: error.issues[0]?.message ?? "Invalid product details.",
      };
    }
    return {
      ok: false,
      status: 500,
      error: "Could not save product right now.",
    };
  }
}
