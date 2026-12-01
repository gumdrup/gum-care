#!/usr/bin/env node
/**
 * One-off: the product approval step is gone, so "pending" products become "approved".
 *
 * The app already treats pending products as live (visible = active and not hidden by an
 * admin), so this only tidies the data. Hidden ("rejected") products are left alone.
 *
 * Dry run by default; nothing is written without --apply.
 *
 *   node --env-file=.env.local scripts/migrate-pending-products.mjs
 *   node --env-file=.env.local scripts/migrate-pending-products.mjs --apply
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
    // fall through
  }
  return "gumdrup";
}

const client = new MongoClient(uri);
try {
  await client.connect();
  const products = client.db(dbNameFrom(uri)).collection("store_products");
  const pending = await products.find({ approvalStatus: "pending" }, { projection: { name: 1, storeId: 1 } }).toArray();
  console.log(`${pending.length} pending product(s).`);
  for (const p of pending.slice(0, 20)) console.log(`  ${p.name} (store ${p.storeId})`);
  if (pending.length > 20) console.log("  …");
  if (!apply) {
    console.log("Dry run. Re-run with --apply to mark them approved.");
  } else if (pending.length > 0) {
    const result = await products.updateMany({ approvalStatus: "pending" }, { $set: { approvalStatus: "approved", updatedAt: new Date() } });
    console.log(`Updated ${result.modifiedCount}.`);
  }
} finally {
  await client.close();
}
