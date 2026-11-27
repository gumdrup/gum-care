import crypto from "node:crypto";
import type { NextResponse } from "next/server";

export const HOLD_COOKIE_NAME = "gumdrup_cart";
const HOLD_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const TOKEN_PATTERN = /^[a-f0-9]{32,64}$/;

export function isValidHoldToken(value: string | null | undefined): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export function mintHoldToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function readHoldTokenFromHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name !== HOLD_COOKIE_NAME) continue;
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    return isValidHoldToken(value) ? value : null;
  }
  return null;
}

export function readHoldTokenFromRequest(request: Request): string | null {
  return readHoldTokenFromHeader(request.headers.get("cookie"));
}

export function setHoldCookie(response: NextResponse, token: string): void {
  response.cookies.set(HOLD_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: HOLD_COOKIE_MAX_AGE_SECONDS,
  });
}
