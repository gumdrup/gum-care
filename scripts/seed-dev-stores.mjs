#!/usr/bin/env node
/**
 * Dev seed: three active, selectable partner stores in Gwarinpa, Abuja, each with an
 * approved product catalogue, so the basket, gifting, split-payment, Care Pass and
 * Personal Shopper flows can be tried end to end with the fake payment provider.
 *
 *   npm run seed:stores
 *   SEED_MANAGER_EMAIL=you@example.com npm run seed:stores   # sign in to the store app as all three stores
 *
 * Without SEED_MANAGER_EMAIL, an existing store keeps its manager and staff emails.
 *
 * Idempotent: stores are matched by slug and products by (store, name), so re-running
 * updates instead of duplicating. Refuses to run with NODE_ENV=production, or against a
 * non-local database, unless you pass --force.
 *
 * The stores skip real onboarding (marked active, bank details a placeholder, so do not
 * try a bank change on a seeded store). Their subaccount depends on the payment setup:
 *
 * - PAYMENT_PROVIDER=paystack with a TEST secret key (sk_test_…): each store gets a real
 *   Paystack test-mode subaccount (bank SEED_PAYSTACK_BANK_CODE, default 057, account
 *   SEED_PAYSTACK_ACCOUNT_NUMBER, default 0000000000), so test payments really split. Every
 *   other store whose subaccount is not a Paystack one (placeholder or Flutterwave RS_…) is
 *   moved onto a Paystack test subaccount too. Re-running keeps existing ACCT_ subaccounts.
 *   If Paystack's API won't create subaccounts, make one in the Paystack Dashboard (test
 *   mode) and pass its code as SEED_PAYSTACK_SUBACCOUNT_CODE: every store then uses it.
 * - PAYMENT_PROVIDER=flutterwave with a TEST secret key (FLWSECK_TEST…): each store gets a
 *   real Flutterwave test-mode subaccount on one of Flutterwave's test bank accounts, so
 *   split payments really split. Every other store in the database that still has a
 *   placeholder code (RS_SEED… or RS_FAKE…, from the fake provider) is moved onto a test
 *   subaccount too. Re-running reuses the same subaccounts.
 * - Otherwise: a placeholder code (RS_SEED…) that only the fake provider accepts.
 *
 * It never creates subaccounts with a live key.
 */
import { MongoClient } from "mongodb";

const force = process.argv.includes("--force");
const uri = process.env.MONGODB_URI?.trim();
if (!uri) {
  console.error("MONGODB_URI is not set. Run with: npm run seed:stores (reads .env.local).");
  process.exit(1);
}
const isLocal = /localhost|127\.0\.0\.1|mongodb:\/\/mongo\b/.test(uri);
if (!force && (process.env.NODE_ENV === "production" || !isLocal)) {
  console.error(
    "Refusing to seed: this does not look like a local dev database. Re-run with --force if you are sure.",
  );
  process.exit(1);
}

function dbNameFrom(mongoUri) {
  const explicit = process.env.MONGODB_DB_NAME?.trim();
  if (explicit) return explicit;
  try {
    const path = new URL(mongoUri).pathname.replace(/^\//, "").trim();
    if (path) return path;
  } catch {
    // Fall through to the app's default.
  }
  return "gumdrup";
}

const managerOverride = process.env.SEED_MANAGER_EMAIL?.trim().toLowerCase() || null;

// ---- Flutterwave test-mode subaccounts --------------------------------------------------

const flwKey = process.env.FLUTTERWAVE_SECRET_KEY?.trim() ?? "";
const flwBase = (process.env.FLUTTERWAVE_BASE_URL?.trim() || "https://api.flutterwave.com/v3").replace(/\/+$/, "");
const usesFlutterwave = process.env.PAYMENT_PROVIDER?.trim().toLowerCase() === "flutterwave";
const flwTestMode = usesFlutterwave && flwKey.startsWith("FLWSECK_TEST");
if (usesFlutterwave && flwKey && !flwTestMode) {
  console.error("Refusing to seed: FLUTTERWAVE_SECRET_KEY is not a test key. Seeds never create live subaccounts.");
  process.exit(1);
}

// Flutterwave's sandbox test accounts (Access Bank, 044). One per store: Flutterwave allows
// a single subaccount per bank account.
const TEST_BANK = { code: "044", name: "Access Bank" };
const testAccountNumber = (n) => `06900000${String(31 + n).padStart(2, "0")}`;

const PLACEHOLDER_SUBACCOUNT = /^RS_(SEED|FAKE)/;

// ---- Paystack test-mode subaccounts ------------------------------------------------------

const pstKey = process.env.PAYSTACK_SECRET_KEY?.trim() ?? "";
const pstBase = (process.env.PAYSTACK_BASE_URL?.trim() || "https://api.paystack.co").replace(/\/+$/, "");
const usesPaystack = process.env.PAYMENT_PROVIDER?.trim().toLowerCase() === "paystack";
const pstTestMode = usesPaystack && pstKey.startsWith("sk_test_");
if (usesPaystack && pstKey && !pstTestMode) {
  console.error("Refusing to seed: PAYSTACK_SECRET_KEY is not a test key. Seeds never create live subaccounts.");
  process.exit(1);
}
const PST_BANK = {
  code: process.env.SEED_PAYSTACK_BANK_CODE?.trim() || "057",
  accountNumber: process.env.SEED_PAYSTACK_ACCOUNT_NUMBER?.trim() || "0000000000",
};

const PST_FIXED_SUBACCOUNT = process.env.SEED_PAYSTACK_SUBACCOUNT_CODE?.trim() || null;
if (PST_FIXED_SUBACCOUNT && !PST_FIXED_SUBACCOUNT.startsWith("ACCT_")) {
  console.error("SEED_PAYSTACK_SUBACCOUNT_CODE must be a Paystack subaccount code (ACCT_…).");
  process.exit(1);
}

/**
 * Creates a Paystack test-mode subaccount for one store on the seed test bank account, or
 * uses SEED_PAYSTACK_SUBACCOUNT_CODE (made in the Dashboard) when set.
 */
async function paystackTestSubaccount({ businessName, phone, email }) {
  if (PST_FIXED_SUBACCOUNT) return PST_FIXED_SUBACCOUNT;
  const response = await fetch(`${pstBase}/subaccount`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pstKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      business_name: businessName,
      settlement_bank: PST_BANK.code,
      account_number: PST_BANK.accountNumber,
      // Default only: every payment sets Gumdrup's exact share with transaction_charge.
      percentage_charge: 0,
      primary_contact_email: email,
      primary_contact_phone: phone,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await response.json().catch(() => ({}));
  if (json.status === true && json.data?.subaccount_code) return json.data.subaccount_code;
  throw new Error(
    `Paystack test subaccount for ${businessName} failed: ${json.message ?? response.status}. ` +
      "Try SEED_PAYSTACK_BANK_CODE and SEED_PAYSTACK_ACCOUNT_NUMBER with a real bank account (test mode moves no money), " +
      "or create a subaccount in the Paystack Dashboard (test mode) and set SEED_PAYSTACK_SUBACCOUNT_CODE=ACCT_….",
  );
}

/** Store fields for a store moved onto a Paystack test subaccount. */
function paystackSubaccountFields(subaccountCode, businessName) {
  return {
    subaccountCode,
    subaccountStatus: "verified",
    subaccountFailureReason: null,
    bankCode: PST_BANK.code,
    bankName: "Paystack test bank",
    bankLast4: PST_BANK.accountNumber.slice(-4),
    resolvedAccountName: businessName,
    nameMatch: true,
  };
}

async function flw(method, path, body) {
  // The sandbox intermittently answers 5xx: retry a few times before giving up.
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${flwBase}${path}`, {
      method,
      headers: { Authorization: `Bearer ${flwKey}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => ({ status: 599, json: async () => ({ message: String(error?.message ?? error) }) }));
    const json = await response.json().catch(() => ({}));
    if (response.status < 500 || attempt === 4) return { status: response.status, json };
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
}

/** Creates (or finds) the test subaccount for one test bank account. */
async function testSubaccount({ accountNumber, businessName, phone, email }) {
  const created = await flw("POST", "/subaccounts", {
    account_bank: TEST_BANK.code,
    account_number: accountNumber,
    business_name: businessName,
    business_mobile: phone,
    business_email: email,
    country: "NG",
    // Default only: every payment overrides it with a flat_subaccount charge.
    split_type: "percentage",
    split_value: 0,
  });
  if (created.json.status === "success" && created.json.data?.subaccount_id) return created.json.data.subaccount_id;
  if (/already exists/i.test(created.json.message ?? "")) {
    const query = new URLSearchParams({ account_bank: TEST_BANK.code, account_number: accountNumber });
    const found = await flw("GET", `/subaccounts?${query}`);
    const match = (found.json.data ?? []).find((s) => s.account_number === accountNumber);
    if (match?.subaccount_id) return match.subaccount_id;
  }
  throw new Error(
    `Flutterwave test subaccount for ${businessName} (${accountNumber}) failed: ${created.json.message ?? created.status}`,
  );
}

/** Store fields for a store moved onto a test subaccount. */
function testSubaccountFields(subaccountCode, accountNumber, businessName) {
  return {
    subaccountCode,
    subaccountStatus: "verified",
    subaccountFailureReason: null,
    bankCode: TEST_BANK.code,
    bankName: TEST_BANK.name,
    bankLast4: accountNumber.slice(-4),
    resolvedAccountName: businessName,
    nameMatch: true,
  };
}
const PHOTO = "/images/care-pack-still-life.webp";

// Same starter categories the app seeds (src/lib/stores/categories.ts).
const CATEGORIES = [
  { slug: "period-care", name: "Period Care", description: "Pads, tampons, liners, and gentle daily period essentials.", sortOrder: 1 },
  { slug: "pain-and-warmth", name: "Pain & Warmth", description: "Heat patches, hot water bottles, cramp balms, and soothing relief.", sortOrder: 2 },
  { slug: "teas-and-treats", name: "Teas & Treats", description: "Herbal teas, dark chocolate, and comforting cycle treats.", sortOrder: 3 },
  { slug: "body-and-skincare", name: "Body & Skincare", description: "Body mists, gentle cleansers, lotions, and shower comforts.", sortOrder: 4 },
  { slug: "comfort-and-wellness", name: "Comfort & Wellness", description: "Vitamins, electrolytes, cosy essentials, and everyday wellness.", sortOrder: 5 },
];

// Gwarinpa centre is about (9.1086, 7.4052). All three sit within ~1 km of it,
// so a recipient in Gwarinpa sees all of them inside the default 5 km radius.
// Prices are integer kobo. A few products repeat across stores (same name + brand)
// so changing a basket's store keeps them and drops the rest.
const STORES = [
  {
    slug: "seed-hmedix-gwarinpa",
    name: "H-Medix Pharmacy",
    branchName: "Gwarinpa 1st Avenue",
    area: "Gwarinpa",
    formattedAddress: "12 1st Avenue, Gwarinpa, Abuja",
    lat: 9.1102,
    lng: 7.4061,
    phone: "+2348010000001",
    email: "seed.hmedix@example.com",
    products: [
      ["period-care", "Ultra Thin Pads with Wings", "Always", 180_000],
      ["period-care", "Night Pads (Pack of 7)", "Always", 220_000],
      ["period-care", "Regular Tampons (16)", "Tampax", 350_000],
      ["period-care", "Daily Panty Liners (40)", "Carefree", 150_000],
      ["pain-and-warmth", "Ibuprofen 400mg (24 tablets)", "Emzor", 120_000],
      ["pain-and-warmth", "Menstrual Heat Patches (4)", "ThermaCare", 450_000],
      ["pain-and-warmth", "Hot Water Bottle", null, 380_000],
      ["comfort-and-wellness", "Iron + Folic Acid (30)", "Pregnacare", 520_000],
      ["comfort-and-wellness", "Electrolyte Drink Sachets (10)", "ORS", 160_000],
    ],
  },
  {
    slug: "seed-glow-gwarinpa",
    name: "Glow Beauty & Skincare",
    branchName: "Gwarinpa 3rd Avenue",
    area: "Gwarinpa",
    formattedAddress: "7 3rd Avenue, Gwarinpa, Abuja",
    lat: 9.106,
    lng: 7.4015,
    phone: "+2348010000002",
    email: "seed.glow@example.com",
    products: [
      ["body-and-skincare", "Gentle Foaming Face Wash", "CeraVe", 950_000],
      ["body-and-skincare", "Hydrating Body Lotion 400ml", "Nivea", 480_000],
      ["body-and-skincare", "Shea Butter Body Cream", "Dudu-Osun", 300_000],
      ["body-and-skincare", "Vanilla Body Mist", "Bath & Body Works", 1_200_000],
      ["body-and-skincare", "Spot Treatment Gel", "The Ordinary", 700_000],
      ["body-and-skincare", "Lip Balm Duo", "Vaseline", 150_000],
      ["comfort-and-wellness", "Silk Sleep Mask", null, 650_000],
      ["period-care", "Ultra Thin Pads with Wings", "Always", 190_000],
    ],
  },
  {
    slug: "seed-comfort-gwarinpa",
    name: "Comfort Care Supermarket",
    branchName: "Gwarinpa Estate",
    area: "Gwarinpa",
    formattedAddress: "Plot 41, 69 Road, Gwarinpa Estate, Abuja",
    lat: 9.1131,
    lng: 7.4108,
    phone: "+2348010000003",
    email: "seed.comfort@example.com",
    products: [
      ["teas-and-treats", "Chamomile Tea (20 bags)", "Twinings", 280_000],
      ["teas-and-treats", "Ginger & Lemon Tea (20 bags)", "Lipton", 200_000],
      ["teas-and-treats", "70% Dark Chocolate Bar", "Lindt", 450_000],
      ["teas-and-treats", "Salted Caramel Cookies", "McVitie's", 180_000],
      ["period-care", "Ultra Thin Pads with Wings", "Always", 175_000],
      ["period-care", "Night Pads (Pack of 7)", "Always", 215_000],
      ["comfort-and-wellness", "Fleece Throw Blanket", null, 900_000],
      ["comfort-and-wellness", "Magnesium + B6 (30)", "Vitabiotics", 600_000],
      ["pain-and-warmth", "Menstrual Heat Patches (4)", "ThermaCare", 460_000],
    ],
  },
];

async function main() {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbNameFrom(uri));
  const now = new Date();

  const categories = db.collection("care_categories");
  const categoryIds = new Map();
  for (const c of CATEGORIES) {
    await categories.updateOne(
      { slug: c.slug },
      { $setOnInsert: { ...c, active: true, createdAt: now, updatedAt: now } },
      { upsert: true },
    );
    const doc = await categories.findOne({ slug: c.slug });
    categoryIds.set(c.slug, doc._id.toHexString());
  }

  const stores = db.collection("partner_stores");
  const products = db.collection("store_products");
  const summary = [];

  // Test bank accounts are handed out in order; skip any whose subaccount another store
  // already uses, so two stores never share one.
  const usedCodes = new Set(
    (await stores.find({}, { projection: { subaccountCode: 1 } }).toArray())
      .map((d) => d.subaccountCode)
      .filter((c) => typeof c === "string" && !PLACEHOLDER_SUBACCOUNT.test(c)),
  );
  let nextTestAccount = 0;
  async function freshTestSubaccount(businessName, phone, email) {
    for (; nextTestAccount < 60; nextTestAccount += 1) {
      const accountNumber = testAccountNumber(nextTestAccount);
      const code = await testSubaccount({ accountNumber, businessName, phone, email });
      if (usedCodes.has(code)) continue;
      usedCodes.add(code);
      nextTestAccount += 1;
      return { code, accountNumber };
    }
    throw new Error("Ran out of Flutterwave test bank accounts.");
  }

  for (const [index, s] of STORES.entries()) {
    const managerEmail = managerOverride ?? s.email;
    const existing = await stores.findOne({ slug: s.slug }, { projection: { subaccountCode: 1, bankLast4: 1 } });
    const hasRealSubaccount = pstTestMode
      ? typeof existing?.subaccountCode === "string" && existing.subaccountCode.startsWith("ACCT_")
      : typeof existing?.subaccountCode === "string" &&
        !PLACEHOLDER_SUBACCOUNT.test(existing.subaccountCode) &&
        !existing.subaccountCode.startsWith("ACCT_");
    let subaccount;
    if (pstTestMode && !hasRealSubaccount) {
      const code = await paystackTestSubaccount({ businessName: `${s.name} Ltd`, phone: s.phone, email: s.email });
      subaccount = paystackSubaccountFields(code, `${s.name} Ltd`);
    } else if (flwTestMode && !hasRealSubaccount) {
      const fresh = await freshTestSubaccount(`${s.name} Ltd`, s.phone, s.email);
      subaccount = testSubaccountFields(fresh.code, fresh.accountNumber, `${s.name} Ltd`);
    } else if (hasRealSubaccount) {
      subaccount = {}; // Keep the subaccount and bank fields it already has.
    } else {
      subaccount = {
        subaccountCode: `RS_SEED${String(index + 1).padStart(3, "0")}`,
        subaccountStatus: "verified",
        subaccountFailureReason: null,
        bankCode: "058",
        bankName: "GTBank",
        bankLast4: String(1001 + index).slice(-4),
        resolvedAccountName: `${s.name} Ltd`,
        nameMatch: true,
      };
    }
    const set = {
      name: s.name,
      branchName: s.branchName,
      placeId: `seed:${s.slug}`,
      city: "Abuja",
      citySlug: "abuja",
      area: s.area,
      countryCode: "NG",
      formattedAddress: s.formattedAddress,
      location: { type: "Point", coordinates: [s.lng, s.lat] },
      phone: s.phone,
      whatsappPhone: s.phone,
      // Re-running keeps whoever manages an existing store; only SEED_MANAGER_EMAIL replaces it.
      ...(managerOverride ? { managerEmail, staffEmails: [managerEmail] } : {}),
      // Placeholder only: seeded stores never go through the setup form.
      bankDetailsEncrypted: "seed:placeholder",
      maxProductSlotsOverride: null,
      offersDelivery: true,
      maxDeliveryRadiusKm: null,
      status: "active",
      active: true,
      ...subaccount,
      nameMatchOverride: null,
      pendingBankChange: null,
      setupCompletedAt: now,
      activatedAt: now,
      setupStalledAt: null,
      updatedAt: now,
    };
    await stores.updateOne(
      { slug: s.slug },
      {
        $set: set,
        $setOnInsert: {
          slug: s.slug,
          ...(managerOverride ? {} : { managerEmail, staffEmails: [managerEmail] }),
          invitedByEmail: "seed@gumdrup.dev",
          invitedAt: now,
          bankChangedAt: null,
          setupReminders: { firstSentAt: null, secondSentAt: null },
          createdAt: now,
        },
      },
      { upsert: true },
    );
    const storeDoc = await stores.findOne({ slug: s.slug });
    const storeId = storeDoc._id.toHexString();

    for (const [categorySlug, name, brandName, priceKobo] of s.products) {
      await products.updateOne(
        { storeId, name, brandName },
        {
          $set: {
            categoryId: categoryIds.get(categorySlug),
            description: `${brandName ? `${brandName} ` : ""}${name} from ${s.name}.`,
            photoUrl: PHOTO,
            priceKobo,
            approvalStatus: "approved",
            rejectionReason: null,
            active: true,
            updatedAt: now,
          },
          $setOnInsert: { storeId, name, brandName, createdAt: now },
        },
        { upsert: true },
      );
    }
    summary.push(
      `${s.name} (${s.branchName}) · ${s.products.length} products · manager ${storeDoc.managerEmail} · ${storeId} · ${storeDoc.subaccountCode}`,
    );
  }

  // Every other store still on a placeholder subaccount (e.g. onboarded with the fake
  // provider) moves onto a test subaccount, so Flutterwave test payments split for it too.
  const moved = [];
  if (pstTestMode) {
    const seedSlugs = STORES.map((s) => s.slug);
    const others = await stores
      .find({ slug: { $nin: seedSlugs }, status: "active", subaccountCode: { $not: /^ACCT_/ } })
      .toArray();
    for (const doc of others) {
      const businessName = doc.resolvedAccountName || doc.name;
      const code = await paystackTestSubaccount({
        businessName,
        phone: doc.phone || "+2348010000000",
        email: doc.managerEmail,
      });
      await stores.updateOne({ _id: doc._id }, { $set: { ...paystackSubaccountFields(code, businessName), updatedAt: now } });
      moved.push(`${doc.name}${doc.branchName ? ` (${doc.branchName})` : ""}: ${doc.subaccountCode ?? "none"} → ${code}`);
    }
  }
  if (flwTestMode) {
    const seedSlugs = STORES.map((s) => s.slug);
    const placeholders = await stores
      .find({ slug: { $nin: seedSlugs }, subaccountCode: { $regex: PLACEHOLDER_SUBACCOUNT.source } })
      .toArray();
    for (const doc of placeholders) {
      const businessName = doc.resolvedAccountName || doc.name;
      const fresh = await freshTestSubaccount(businessName, doc.phone || "+2348010000000", doc.managerEmail);
      await stores.updateOne(
        { _id: doc._id },
        { $set: { ...testSubaccountFields(fresh.code, fresh.accountNumber, businessName), updatedAt: now } },
      );
      moved.push(`${doc.name}${doc.branchName ? ` (${doc.branchName})` : ""}: ${doc.subaccountCode} → ${fresh.code}`);
    }
  }

  await client.close();
  console.log("Seeded 3 Gwarinpa stores:");
  for (const line of summary) console.log(`  - ${line}`);
  if (moved.length) {
    console.log(`\nMoved ${moved.length} other store(s) onto a ${pstTestMode ? "Paystack" : "Flutterwave"} test subaccount:`);
    for (const line of moved) console.log(`  - ${line}`);
  }
  console.log(
    pstTestMode
      ? "\nSubaccounts are real Paystack test-mode subaccounts, so test payments split to the store."
      : flwTestMode
        ? "\nSubaccounts are real Flutterwave test-mode subaccounts, so test payments split to the store."
        : "\nSubaccounts are placeholders: gift with PAYMENT_PROVIDER=fake (or set a Paystack TEST key and re-run).",
  );
  console.log(
    "Try it: set your recipient address to Gwarinpa, Abuja, create baskets on /my-list, and pick these stores.",
  );
}

main().catch((error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
