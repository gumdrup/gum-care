#!/usr/bin/env node
/**
 * One-off: move recipient profiles from the old period fields to a restock day.
 *
 * Gumdrup no longer tracks a period cycle. Each profile now has `restockDate` (a day she
 * picks, repeating monthly). For any profile that still has `lastPeriodStartDate` and
 * `cycleLengthDays` but no `restockDate`, this sets `restockDate` to the old predicted
 * next start (last start + cycle length), so her schedule stays where it was, and
 * removes the two old fields. Profiles that already have a restock day only lose the
 * old fields. Only the seeded test users are expected to need this.
 *
 * Dry run by default; nothing is written without --apply.
 *
 *   node --env-file=.env.local scripts/migrate-restock-dates.mjs
 *   node --env-file=.env.local scripts/migrate-restock-dates.mjs --apply
 */
import { MongoClient } from "mongodb";

const apply = process.argv.includes("--apply");
const uri = process.env.MONGODB_URI?.trim();
if (!uri) {
  console.error("MONGODB_URI is not set.");
  process.exit(1);
}

function dbNameFrom(mongoUri) {
  const explicit = process.env.MONGODB_DB_NAME?.trim();
  if (explicit) return explicit;
  try {
    const path = new URL(mongoUri).pathname.replace(/^\//, "").trim();
    if (path) return path;
  } catch {
    // Fall through.
  }
  return "gumdrup";
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const client = new MongoClient(uri);
try {
  await client.connect();
  const profiles = client.db(dbNameFrom(uri)).collection("recipient_profiles");
  const legacy = await profiles
    .find({ $or: [{ lastPeriodStartDate: { $exists: true } }, { cycleLengthDays: { $exists: true } }] })
    .toArray();
  console.log(`${legacy.length} profile(s) with old period fields.${apply ? "" : " Dry run: pass --apply to write."}`);
  for (const p of legacy) {
    const set = {};
    if (!p.restockDate && typeof p.lastPeriodStartDate === "string" && p.cycleLengthDays > 0) {
      set.restockDate = addDays(p.lastPeriodStartDate, p.cycleLengthDays);
    }
    console.log(`  ${p.userId}: ${set.restockDate ? `restockDate -> ${set.restockDate}` : "keep restockDate"}; remove old fields`);
    if (apply) {
      await profiles.updateOne(
        { _id: p._id },
        { ...(set.restockDate ? { $set: set } : {}), $unset: { lastPeriodStartDate: "", cycleLengthDays: "" } },
      );
    }
  }
} finally {
  await client.close();
}
