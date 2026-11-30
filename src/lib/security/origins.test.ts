import { describe, expect, it } from "vitest";
import { isTrustedOrigin, originPolicyFromEnv, parseOriginList, safeCallbackUrl } from "./origins";

const prod = originPolicyFromEnv({ NODE_ENV: "production" });
const dev = originPolicyFromEnv({ NODE_ENV: "development" });

describe("isTrustedOrigin", () => {
  it("trusts gumdrup.com and its https subdomains", () => {
    for (const origin of [
      "https://gumdrup.com",
      "https://www.gumdrup.com",
      "https://store.gumdrup.com",
      "https://control.gumdrup.com",
      "https://staging.store.gumdrup.com",
    ]) {
      expect(isTrustedOrigin(origin, prod)).toBe(true);
    }
  });

  it("rejects lookalikes, http, ports, null and malformed values", () => {
    for (const origin of [
      "https://evilgumdrup.com",
      "https://gumdrup.com.evil.io",
      "https://store.gumdrup.co",
      "http://store.gumdrup.com",
      "https://store.gumdrup.com:8443",
      "https://store.gumdrup.com/path",
      "https://user@store.gumdrup.com",
      "null",
      "",
      "not a url",
    ]) {
      expect(isTrustedOrigin(origin, prod)).toBe(false);
    }
    expect(isTrustedOrigin(null, prod)).toBe(false);
  });

  it("trusts localhost only outside production", () => {
    expect(isTrustedOrigin("http://localhost:5173", dev)).toBe(true);
    expect(isTrustedOrigin("http://127.0.0.1:5174", dev)).toBe(true);
    expect(isTrustedOrigin("http://localhost:5173", prod)).toBe(false);
  });

  it("trusts exact extra origins from the env", () => {
    const policy = originPolicyFromEnv({
      NODE_ENV: "production",
      CORS_EXTRA_ORIGINS: " https://gumdrup-store-git-x.vercel.app/ ,https://other.example",
    });
    expect(parseOriginList("https://a.example/, ,https://B.example")).toEqual(["https://a.example", "https://b.example"]);
    expect(isTrustedOrigin("https://gumdrup-store-git-x.vercel.app", policy)).toBe(true);
    expect(isTrustedOrigin("https://gumdrup-store-git-y.vercel.app", policy)).toBe(false);
  });
});

describe("safeCallbackUrl", () => {
  it("keeps same-site paths and trusted absolute URLs", () => {
    expect(safeCallbackUrl("/partner", prod)).toBe("/partner");
    expect(safeCallbackUrl("https://store.gumdrup.com/redeem?pass=AB12", prod)).toBe(
      "https://store.gumdrup.com/redeem?pass=AB12",
    );
  });

  it("falls back for protocol-relative, foreign or junk values", () => {
    for (const value of ["//evil.io", "/\\evil.io", "https://evil.io/x", "javascript:alert(1)", "", undefined]) {
      expect(safeCallbackUrl(value, prod)).toBe("/");
    }
  });
});
