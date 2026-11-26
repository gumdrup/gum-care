import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listCatalogueProducts,
  saveCatalogueProduct,
  type CatalogueServiceDeps,
} from "@/lib/catalogue/service";

export interface CatalogueRouteDeps {
  auth?: AuthGuardDeps;
  catalogue?: CatalogueServiceDeps;
}

export async function handleGetCatalogue(
  deps: CatalogueRouteDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    const products = await listCatalogueProducts(deps.catalogue);
    return NextResponse.json({ products }, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Unable to load catalogue.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}

export async function handleSaveCatalogueProduct(
  request: Request,
  deps: CatalogueRouteDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    const body: unknown = await request.json();
    const product = await saveCatalogueProduct(body, deps.catalogue);
    return NextResponse.json({ product }, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "Invalid product details.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON body.", code: "INVALID_JSON" },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Unable to save product.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
