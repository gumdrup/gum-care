import { NextResponse } from "next/server";
import { z } from "zod";
import {
  mintHoldToken,
  readHoldTokenFromRequest,
  setHoldCookie,
} from "@/lib/gifting/hold-cookie";
import {
  clearCart,
  GiftingError,
  holdItem,
  releaseItem,
  type GiftingDeps,
} from "@/lib/gifting/service";

const holdBodySchema = z.object({
  productId: z.string().trim().min(1, "Item is required."),
});

const NOINDEX_HEADERS = { "X-Robots-Tag": "noindex, nofollow" } as const;

export async function handlePostHold(
  username: string,
  request: Request,
  deps: GiftingDeps = {},
): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const parsed = holdBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid item." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const existingToken = readHoldTokenFromRequest(request);
  const token = existingToken ?? mintHoldToken();

  try {
    const data = await holdItem(username, token, parsed.data.productId, deps);
    const response = NextResponse.json(data, { status: 200, headers: NOINDEX_HEADERS });
    if (!existingToken) {
      setHoldCookie(response, token);
    }
    return response;
  } catch (error) {
    if (error instanceof GiftingError) {
      const response = NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: NOINDEX_HEADERS },
      );
      if (!existingToken) {
        setHoldCookie(response, token);
      }
      return response;
    }
    throw error;
  }
}

export async function handleDeleteHold(
  username: string,
  request: Request,
  deps: GiftingDeps = {},
): Promise<NextResponse> {
  const token = readHoldTokenFromRequest(request);
  if (!token) {
    return NextResponse.json(
      { error: "No active cart." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  const url = new URL(request.url);
  // ?all=1 empties the cart so the giver can open a different basket.
  if (url.searchParams.get("all") === "1") {
    try {
      const basketSlug = url.searchParams.get("basket")?.trim().slice(0, 40) || null;
      const data = await clearCart(username, token, deps, { basketSlug });
      return NextResponse.json(data, { status: 200, headers: NOINDEX_HEADERS });
    } catch (error) {
      if (error instanceof GiftingError) {
        return NextResponse.json(
          { error: error.message, code: error.code },
          { status: error.status, headers: NOINDEX_HEADERS },
        );
      }
      throw error;
    }
  }
  let productId = url.searchParams.get("productId")?.trim() ?? "";

  if (!productId) {
    try {
      const raw: unknown = await request.json();
      const parsed = holdBodySchema.safeParse(raw);
      if (parsed.success) {
        productId = parsed.data.productId;
      }
    } catch {
      // Fall through to validation error below.
    }
  }

  if (!productId) {
    return NextResponse.json(
      { error: "Item is required." },
      { status: 400, headers: NOINDEX_HEADERS },
    );
  }

  try {
    const data = await releaseItem(username, token, productId, deps);
    return NextResponse.json(data, { status: 200, headers: NOINDEX_HEADERS });
  } catch (error) {
    if (error instanceof GiftingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: NOINDEX_HEADERS },
      );
    }
    throw error;
  }
}
