import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const SRC_DIR = path.join(REPO_ROOT, "src");

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const LIVE_SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "Live secret key (sk_live_)", regex: /\bsk_live_[A-Za-z0-9]{12,}/ },
  { name: "OpenAI project key (sk-proj-)", regex: /\bsk-proj-[A-Za-z0-9_-]{16,}/ },
  { name: "GitHub personal access token", regex: /\bghp_[A-Za-z0-9]{20,}/ },
  { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private PEM key block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  {
    name: "Real MongoDB Atlas URI with non-placeholder credentials",
    regex: /mongodb\+srv:\/\/(?!username:password)[^/\s"']+:[^@\s"']+@(?!cluster\.example)/,
  },
];

const FORBIDDEN_CLIENT_IMPORTS = [
  "decryptBankDetails",
  "FIELD_ENCRYPTION_KEY",
  "getMongoUri",
  "getAuthSecret",
  "getSmtpConfig",
  "FLUTTERWAVE_SECRET_KEY",
  "FLUTTERWAVE_WEBHOOK_HASH",
  "PAYSTACK_SECRET_KEY",
];

describe("Phase 6 secrets & client-boundary audit", () => {
  const allSrcFiles = walkFiles(SRC_DIR);
  const nonTestFiles = allSrcFiles.filter((f) => !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));

  it("contains zero hardcoded live secrets in src/ or .env.example", () => {
    const filesToScan = [...allSrcFiles, path.join(REPO_ROOT, ".env.example")];
    const findings: string[] = [];

    for (const file of filesToScan) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(REPO_ROOT, file);
      for (const pattern of LIVE_SECRET_PATTERNS) {
        if (pattern.regex.test(content)) {
          findings.push(`${rel}: matched ${pattern.name}`);
        }
      }
    }

    expect(findings).toEqual([]);
  });

  it("never exposes sensitive server secrets via NEXT_PUBLIC_ environment variables", () => {
    const findings: string[] = [];
    const badPublicEnv =
      /\bNEXT_PUBLIC_[A-Z0-9_]*(?:SECRET|PASSWORD|ENCRYPTION|MONGODB|SMTP|API_KEY|PRIVATE|TOKEN)\b/;

    for (const file of [...nonTestFiles, path.join(REPO_ROOT, ".env.example")]) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(REPO_ROOT, file);
      const match = badPublicEnv.exec(content);
      if (match) {
        findings.push(`${rel}: forbidden public env ${match[0]}`);
      }
    }

    expect(findings).toEqual([]);
  });

  it("never references server-only decryption or secret helpers inside client components", () => {
    const findings: string[] = [];

    for (const file of nonTestFiles) {
      const content = fs.readFileSync(file, "utf8");
      const firstLine = content.trimStart().split("\n")[0]?.trim() ?? "";
      const isClient =
        firstLine === '"use client";' || firstLine === "'use client';";
      if (!isClient) continue;

      const rel = path.relative(REPO_ROOT, file);
      for (const forbidden of FORBIDDEN_CLIENT_IMPORTS) {
        if (content.includes(forbidden)) {
          findings.push(`${rel}: client module references ${forbidden}`);
        }
      }
    }

    expect(findings).toEqual([]);
  });

  it("contains zero unredacted console.log/error calls in production source files", () => {
    const findings: string[] = [];
    for (const file of nonTestFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(content)) {
        findings.push(path.relative(REPO_ROOT, file));
      }
    }
    expect(findings).toEqual([]);
  });
});
