#!/usr/bin/env node
/**
 * Dev seed: three active, selectable partner stores in Gwarinpa, Abuja, each with an
 * approved product catalogue, so the basket, gifting, split-payment, Care Pass and
 * Personal Shopper flows can be tried end to end with the fake payment provider.
 *
 *   npm run seed:stores
 *   SEED_MANAGER_EMAIL=you@example.com npm run seed:stores   # sign in to /partner as all three stores
 *
 * Idempotent: stores are matched by slug and products by (store, name), so re-running
 * updates instead of duplicating. Refuses to run with NODE_ENV=production, or against a
 * non-local database, unless you pass --force.
 *
 * The stores skip real onboarding: they are marked active with a fake verified
 * subaccount code (RS_SEED…) that only the fake provider accepts. Bank details are a
 * placeholder, so do not try a bank change on a seeded store.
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

  for (const [index, s] of STORES.entries()) {
    const managerEmail = managerOverride ?? s.email;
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
      managerEmail,
      staffEmails: [managerEmail],
      // Placeholder only: seeded stores never go through subaccount creation.
      bankDetailsEncrypted: "seed:placeholder",
      bankCode: "058",
      bankName: "GTBank",
      bankLast4: String(1001 + index).slice(-4),
      maxProductSlotsOverride: null,
      offersDelivery: true,
      maxDeliveryRadiusKm: null,
      status: "active",
      active: true,
      subaccountCode: `RS_SEED${String(index + 1).padStart(3, "0")}`,
      subaccountStatus: "verified",
      subaccountFailureReason: null,
      resolvedAccountName: `${s.name} Ltd`,
      nameMatch: true,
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
    summary.push(`${s.name} (${s.branchName}) · ${s.products.length} products · manager ${managerEmail} · ${storeId}`);
  }

  await client.close();
  console.log("Seeded 3 Gwarinpa stores:");
  for (const line of summary) console.log(`  - ${line}`);
  console.log(
    "\nTry it: set your recipient address to Gwarinpa, Abuja, create baskets on /my-list, pick these stores, and gift with PAYMENT_PROVIDER=fake.",
  );
}

main().catch((error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
