import { NextResponse } from "next/server";
import { signOut } from "@/lib/auth/config";

/** Signs out from the store and control apps, which can't use server actions. */
export async function POST(): Promise<NextResponse> {
  await signOut({ redirect: false });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
