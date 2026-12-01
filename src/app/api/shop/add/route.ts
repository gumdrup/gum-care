import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { ProfileDomainError } from "@/lib/profile/service";
import { addProductFromShop } from "@/lib/stores/shop-page";

const bodySchema = z.object({
  slug: z.string().trim().min(1).max(120),
  productId: z.string().trim().min(1).max(64),
});

/** Shop page: add one product to her basket at that store (signed in). */
export async function POST(request: Request): Promise<NextResponse> {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  try {
    const input = bodySchema.parse(await request.json().catch(() => null));
    return NextResponse.json(await addProductFromShop(actor.userId, input), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ZodError) return NextResponse.json({ error: "Pick a product." }, { status: 400 });
    if (error instanceof ProfileDomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message.includes("isn't available")) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return NextResponse.json({ error: "Couldn't add it right now." }, { status: 500 });
  }
}
