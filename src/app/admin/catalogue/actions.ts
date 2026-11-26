"use server";

import {
  runSaveCatalogueProductAction,
  type SaveCatalogueActionResult,
} from "@/lib/catalogue/action-handler";

export type { SaveCatalogueActionResult };

export async function saveCatalogueProductAction(
  input: unknown,
): Promise<SaveCatalogueActionResult> {
  return runSaveCatalogueProductAction(input);
}
