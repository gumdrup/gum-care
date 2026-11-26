import { describe, expect, it } from "vitest";
import { checkUsernameChangeCooldown, validateUsername } from "./rules";

describe("username validation and cooldown rules", () => {
  it("accepts valid lowercase usernames with letters, numbers, dots, and underscores", () => {
    expect(validateUsername("Ada_Okonkwo.99")).toEqual({
      ok: true,
      username: "ada_okonkwo.99",
      usernameNormalized: "ada_okonkwo.99",
    });
  });

  it("rejects invalid lengths, characters, and malformed dots", () => {
    expect(validateUsername("ab")).toMatchObject({ ok: false, code: "INVALID_FORMAT" });
    expect(validateUsername("a".repeat(21))).toMatchObject({ ok: false, code: "INVALID_FORMAT" });
    expect(validateUsername("ada-okonkwo")).toMatchObject({ ok: false, code: "INVALID_FORMAT" });
    expect(validateUsername(".ada")).toMatchObject({ ok: false, code: "INVALID_FORMAT" });
    expect(validateUsername("ada..o")).toMatchObject({ ok: false, code: "INVALID_FORMAT" });
  });

  it("rejects reserved route names regardless of case", () => {
    for (const reserved of ["admin", "ADMIN", "api", "settings", "login", "checkout", "help"]) {
      expect(validateUsername(reserved)).toMatchObject({
        ok: false,
        code: "RESERVED",
      });
    }
  });

  it("rejects offensive usernames", () => {
    expect(validateUsername("fuck_you")).toMatchObject({
      ok: false,
      code: "OFFENSIVE",
    });
  });

  it("enforces the configurable username change cooldown", () => {
    const changedAt = new Date("2026-11-01T00:00:00Z");

    const blocked = checkUsernameChangeCooldown({
      lastChangedAt: changedAt,
      cooldownDays: 30,
      now: new Date("2026-11-15T00:00:00Z"),
    });
    expect(blocked).toMatchObject({ allowed: false, daysRemaining: 16 });

    const allowed = checkUsernameChangeCooldown({
      lastChangedAt: changedAt,
      cooldownDays: 30,
      now: new Date("2026-12-02T00:00:00Z"),
    });
    expect(allowed).toEqual({ allowed: true });
  });
});
