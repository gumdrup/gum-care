import { NextResponse } from "next/server";
import { isAuthorizationError, requireActor, toAuthErrorResponse } from "@/lib/auth/guard";

/** Who is signed in to the control app. Root and support staff only. */
export async function GET(): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root", "location_admin"] });
    return NextResponse.json(
      {
        email: actor.email,
        role: actor.role,
        assignedCities: actor.assignedCities,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load your session right now." }, { status: 500 });
  }
}
