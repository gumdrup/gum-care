import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { isAuthorizationError, requireActor, toAuthErrorResponse, type AuthGuardDeps } from "@/lib/auth/guard";
import {
  listCareCategories,
  saveCareCategory,
  toggleCareCategoryActive,
  type CareCategoryDto,
  type CareCategoryServiceDeps,
} from "@/lib/stores/categories";

export interface AdminCategoriesHandlerDeps {
  guard?: AuthGuardDeps;
  categories?: CareCategoryServiceDeps;
}

/** One category command. `save` fields are validated by the category service. */
export const categoryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), category: z.unknown() }),
  z.object({ action: z.literal("set_active"), id: z.string().trim().min(1), active: z.boolean() }),
]);

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check category details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** All care categories, active or not. Root only. */
export async function handleGetAdminCategories(deps: AdminCategoriesHandlerDeps = {}): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
    return NextResponse.json({ categories: await listCareCategories(deps.categories) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load categories right now.");
  }
}

/** Saves or enables/disables one category; returns it with the refreshed list. Root only. */
export async function handlePostAdminCategory(
  request: Request,
  deps: AdminCategoriesHandlerDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.guard);
    const input = categoryActionSchema.parse(await request.json().catch(() => null));
    let category: CareCategoryDto | null;
    if (input.action === "save") {
      category = await saveCareCategory(input.category, deps.categories);
    } else {
      category = await toggleCareCategoryActive(input.id, input.active, deps.categories);
      if (!category) return NextResponse.json({ error: "Category not found." }, { status: 404 });
    }
    return NextResponse.json(
      { category, categories: await listCareCategories(deps.categories) },
      { headers: noStore },
    );
  } catch (error) {
    return errorResponse(error, "Could not save the category right now.");
  }
}
