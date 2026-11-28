"use server";

import { ZodError } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  listCareCategories,
  saveCareCategory,
  toggleCareCategoryActive,
  type CareCategoryDto,
} from "@/lib/stores/categories";

export type CategoryActionResult =
  | { ok: true; category: CareCategoryDto; categories: CareCategoryDto[] }
  | { ok: false; error: string };

export async function saveCareCategoryAction(
  input: unknown,
): Promise<CategoryActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const category = await saveCareCategory(input);
    const categories = await listCareCategories();
    return { ok: true, category, categories };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        error: error.issues[0]?.message ?? "Check category details.",
      };
    }
    return { ok: false, error: "Could not save category right now." };
  }
}

export async function toggleCareCategoryAction(
  id: string,
  active: boolean,
): Promise<CategoryActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const category = await toggleCareCategoryActive(id, active);
    if (!category) return { ok: false, error: "Category not found." };
    const categories = await listCareCategories();
    return { ok: true, category, categories };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not update category status." };
  }
}
