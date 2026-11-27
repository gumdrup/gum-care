import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  listOpenBrandSuggestionsGrouped,
  resolveBrandSuggestionGroup,
} from "@/lib/catalogue/brand-suggestions";

const resolveSchema = z.object({
  productId: z.string().trim().min(1),
  suggestedBrandNormalized: z.string().trim().min(1),
  citySlug: z.string().trim().optional(),
  status: z.enum(["added", "dismissed"]),
});

export async function GET(): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const suggestions = await listOpenBrandSuggestionsGrouped();
    return NextResponse.json({ suggestions });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not load brand suggestions." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const raw = await request.json();
    const parsed = resolveSchema.parse(raw);
    await resolveBrandSuggestionGroup(parsed);
    const suggestions = await listOpenBrandSuggestionsGrouped();
    return NextResponse.json({ ok: true, suggestions });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Invalid request." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not update brand suggestion." },
      { status: 500 },
    );
  }
}
