import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedActor, type AuthGuardDeps } from "@/lib/auth/guard";
import {
  createCheckoutForItems,
  GiftingError,
  type GiftingDeps,
} from "@/lib/gifting/service";
import {
  createMongoRecordsStore,
  type RecordsStore,
} from "@/lib/records/service";
import {
  checkoutLimiter,
  getClientIp,
  type RateLimiter,
} from "@/lib/rate-limit";
import { verifyReminderToken } from "@/lib/reminders/tokens";

export interface SelfBuyHandlerDeps {
  guard?: AuthGuardDeps;
  recordsStore?: RecordsStore;
  gifting?: GiftingDeps;
  limiter?: RateLimiter;
  tokenSecret?: string;
  now?: () => Date;
}

const selfBuyCheckoutSchema = z.object({
  token: z.string().trim().optional(),
  productIds: z
    .array(z.string().trim().min(1))
    .min(1, "Select at least one unpaid item to pay for."),
  packagingOptionId: z.string().trim().max(100).optional(),
});

function resolveOrigin(request: Request): string {
  const envUrl = process.env.AUTH_URL?.trim();
  if (envUrl) {
    try {
      return new URL(envUrl).origin;
    } catch {
      // fall through
    }
  }
  return new URL(request.url).origin;
}

/**
 * Starts a "Buy it for myself" checkout (`payerType: "owner"`) using the exact same
 * shared checkout builder, holds, fees, delivery-once rule, and webhook flow as givers.
 */
export async function handlePostSelfBuyCheckout(
  request: Request,
  deps: SelfBuyHandlerDeps = {},
): Promise<NextResponse> {
  const limiter = deps.limiter ?? checkoutLimiter;
  const decision = limiter.check(`self-buy:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many checkout attempts. Please wait a moment.",
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = selfBuyCheckoutSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Select at least one item." },
      { status: 400 },
    );
  }

  let username: string | null = null;
  let ownerUserId: string | undefined;
  let ownerEmail: string | null = null;

  if (parsed.data.token) {
    const verified = verifyReminderToken(parsed.data.token, "self_buy", {
      secret: deps.tokenSecret,
      now: deps.now ? deps.now() : undefined,
    });
    if (!verified) {
      return NextResponse.json(
        { error: "This payment link is invalid or has expired." },
        { status: 401 },
      );
    }
    username = verified.username;
    ownerUserId = verified.ownerUserId;
    ownerEmail = verified.ownerEmail;
  } else {
    const actor = await getAuthenticatedActor(deps.guard);
    if (!actor) {
      return NextResponse.json(
        { error: "Sign in or use your email payment link to continue." },
        { status: 401 },
      );
    }
    const store = deps.recordsStore ?? createMongoRecordsStore();
    const profile = await store.findProfileByUserId(actor.userId);
    if (!profile) {
      return NextResponse.json(
        { error: "Complete your Gumdrup list first." },
        { status: 404 },
      );
    }
    username = profile.username ?? "";
    ownerUserId = actor.userId;
    ownerEmail = actor.email;
  }

  try {
    const result = await createCheckoutForItems(
      {
        username,
        ownerUserId,
        productIds: parsed.data.productIds,
        payerType: "owner",
        email: ownerEmail,
        packagingOptionId: parsed.data.packagingOptionId ?? null,
        returnOrigin: resolveOrigin(request),
      },
      deps.gifting,
    );
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof GiftingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    throw error;
  }
}
