import { describe, expect, it } from "vitest";
import { ONBOARDING_COOKIE_NAME } from "@/lib/auth/signup-gate";
import { handleRequestEmailCode } from "./handlers";

const fakeDeps = {
  secret: "test-secret-key-for-email-code-32-chars",
  store: {
    async createCode() {},
    async findLatestActiveCode() { return null; },
    async consumeCodeAtomically() { return false; },
    async incrementAttempts() {},
  },
  sender: {
    async sendSignInCode() {},
  },
};

describe("POST /api/auth/email-code/request signup gate", () => {
  it("blocks brand-new users from signing in without creating a list first", async () => {
    const req = new Request("http://localhost/api/auth/email-code/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "newcomer@example.com", intent: "signin" }),
    });

    const res = await handleRequestEmailCode(req, {
      ...fakeDeps,
      checkExistingAccount: async () => false,
    });
    expect(res.status).toBe(403);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe("SIGNUP_REQUIRES_LIST");
  });

  it("allows existing accounts to request a sign-in code", async () => {
    const req = new Request("http://localhost/api/auth/email-code/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "existing@example.com", intent: "signin" }),
    });

    const res = await handleRequestEmailCode(req, {
      ...fakeDeps,
      checkExistingAccount: async () => true,
    });
    expect(res.status).toBe(200);
  });

  it("allows brand-new users during onboarding only when the onboarding cookie is present", async () => {
    const noCookieReq = new Request("http://localhost/api/auth/email-code/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "newcomer@example.com", intent: "onboarding" }),
    });
    const noCookieRes = await handleRequestEmailCode(noCookieReq, {
      ...fakeDeps,
      checkExistingAccount: async () => false,
    });
    expect(noCookieRes.status).toBe(403);

    const withCookieReq = new Request("http://localhost/api/auth/email-code/request", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${ONBOARDING_COOKIE_NAME}=1`,
      },
      body: JSON.stringify({ email: "newcomer@example.com", intent: "onboarding" }),
    });
    const withCookieRes = await handleRequestEmailCode(withCookieReq, {
      ...fakeDeps,
      checkExistingAccount: async () => false,
    });
    expect(withCookieRes.status).toBe(200);
  });
});
