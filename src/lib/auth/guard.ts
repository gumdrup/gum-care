import { NextResponse } from "next/server";
import type { Filter, Document } from "mongodb";
import {
  resolveAccessForAccount,
  type ResolveAccessDeps,
  type UserRole,
} from "@/lib/auth/roles";
import type { AppAuthProvider } from "@/types/next-auth";

export type AuthErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "LOCATION_FORBIDDEN";

export class AuthorizationError extends Error {
  public readonly status: 401 | 403;
  public readonly code: AuthErrorCode;

  constructor(status: 401 | 403, code: AuthErrorCode, message: string) {
    super(message);
    this.name = "AuthorizationError";
    this.status = status;
    this.code = code;
  }
}

export interface AuthenticatedActor {
  userId: string;
  email: string;
  name: string | null;
  authProvider: AppAuthProvider;
  role: UserRole;
  assignedCities: string[];
  assignedZones: string[];
}

export interface SessionSnapshot {
  user?: {
    id?: string;
    email?: string | null;
    name?: string | null;
    authProvider?: AppAuthProvider;
  } | null;
}

export interface AuthGuardDeps extends ResolveAccessDeps {
  getSession?: () => Promise<SessionSnapshot | null>;
}

export interface RequireActorOptions {
  allowedRoles?: UserRole[];
  city?: string;
  zone?: string;
}

function normalizeLocationName(value: string): string {
  return value.trim().toLowerCase();
}

export function canActorAccessLocation(
  actor: Pick<AuthenticatedActor, "role" | "assignedCities" | "assignedZones">,
  target: { city?: string; zone?: string },
): boolean {
  if (actor.role === "root") {
    return true;
  }

  if (actor.role !== "location_admin") {
    return false;
  }

  if (target.city) {
    const cityNorm = normalizeLocationName(target.city);
    const hasCity = actor.assignedCities.some(
      (assigned) => normalizeLocationName(assigned) === cityNorm,
    );
    if (!hasCity) {
      return false;
    }
  }

  if (target.zone && actor.assignedZones.length > 0) {
    const zoneNorm = normalizeLocationName(target.zone);
    const hasZone = actor.assignedZones.some(
      (assigned) => normalizeLocationName(assigned) === zoneNorm,
    );
    if (!hasZone) {
      return false;
    }
  }

  return true;
}

const LAST_ACTIVE_TOUCH_INTERVAL_MS = 10 * 60 * 1000;
const lastActiveTouchByUser = new Map<string, number>();

function touchUserLastActive(userId: string): void {
  if (process.env.NODE_ENV === "test") return;
  const nowMs = Date.now();
  const prev = lastActiveTouchByUser.get(userId) ?? 0;
  if (nowMs - prev < LAST_ACTIVE_TOUCH_INTERVAL_MS) return;
  lastActiveTouchByUser.set(userId, nowMs);

  void (async () => {
    try {
      const { ObjectId } = await import("mongodb");
      if (!ObjectId.isValid(userId)) return;
      const { getDb } = await import("@/lib/db/client");
      const { getCollections } = await import("@/lib/db/collections");
      const db = await getDb();
      const { users } = getCollections(db);
      await users.updateOne(
        { _id: new ObjectId(userId) },
        { $set: { lastActiveAt: new Date(nowMs) } },
      );
    } catch {
      // Never block or fail a request on background activity tracking.
    }
  })();
}

/**
 * Resolves the signed-in actor and their live role/location assignments.
 * Returns null if unauthenticated.
 */
export async function getAuthenticatedActor(
  deps: AuthGuardDeps = {},
): Promise<AuthenticatedActor | null> {
  const session = deps.getSession
    ? await deps.getSession()
    : await (await import("@/lib/auth/config")).auth();
  const user = session?.user;

  if (!user?.id || !user.email || !user.authProvider) {
    return null;
  }

  if (!deps.getSession) {
    touchUserLastActive(user.id);
  }

  const access = await resolveAccessForAccount(
    {
      email: user.email,
      authProvider: user.authProvider,
    },
    deps,
  );

  return {
    userId: user.id,
    email: user.email.trim().toLowerCase(),
    name: user.name ?? null,
    authProvider: user.authProvider,
    role: access.role,
    assignedCities: access.assignedCities,
    assignedZones: access.assignedZones,
  };
}

/**
 * Shared server-side authorisation guard.
 * Call this from every route handler, server action, and protected server page.
 */
export async function requireActor(
  options: RequireActorOptions = {},
  deps: AuthGuardDeps = {},
): Promise<AuthenticatedActor> {
  const actor = await getAuthenticatedActor(deps);
  if (!actor) {
    throw new AuthorizationError(
      401,
      "UNAUTHENTICATED",
      "Sign in is required to access this resource.",
    );
  }

  if (
    options.allowedRoles &&
    options.allowedRoles.length > 0 &&
    !options.allowedRoles.includes(actor.role)
  ) {
    throw new AuthorizationError(
      403,
      "FORBIDDEN",
      "You do not have permission to perform this action.",
    );
  }

  if (options.city || options.zone) {
    const allowed = canActorAccessLocation(actor, {
      city: options.city,
      zone: options.zone,
    });
    if (!allowed) {
      throw new AuthorizationError(
        403,
        "LOCATION_FORBIDDEN",
        "You do not have access to this location.",
      );
    }
  }

  return actor;
}

/**
 * Builds a MongoDB server-side query filter enforcing the actor's assigned locations.
 * Always compose this filter into every admin collection query.
 */
export function buildLocationFilter<T extends Document>(
  actor: Pick<AuthenticatedActor, "role" | "assignedCities" | "assignedZones">,
  fields: { cityField?: string; zoneField?: string } = {},
): Filter<T> {
  if (actor.role === "root") {
    return {} as Filter<T>;
  }

  if (actor.role !== "location_admin") {
    throw new AuthorizationError(
      403,
      "FORBIDDEN",
      "Only admin roles may query location-scoped records.",
    );
  }

  if (actor.assignedCities.length === 0) {
    // Impossible filter: prevents accidental leakage when no cities are assigned.
    return { _id: { $exists: false } } as unknown as Filter<T>;
  }

  const cityField = fields.cityField ?? "city";
  const zoneField = fields.zoneField ?? "zone";

  const filter: Record<string, unknown> = {
    [cityField]: { $in: actor.assignedCities },
  };

  if (actor.assignedZones.length > 0) {
    filter[zoneField] = { $in: actor.assignedZones };
  }

  return filter as Filter<T>;
}

export function isAuthorizationError(
  error: unknown,
): error is AuthorizationError {
  return error instanceof AuthorizationError;
}

export function toAuthErrorResponse(error: AuthorizationError): NextResponse {
  return NextResponse.json(
    {
      error: error.message,
      code: error.code,
    },
    { status: error.status },
  );
}
