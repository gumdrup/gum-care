#!/usr/bin/env node
/**
 * Repair: Personal Shopper & Delivery that a giver paid for, but whose delivery order
 * was never created.
 *
 * Cause (fixed): an old unique index on personal_shopper_orders keyed on the cycle
 * alone (personal_shopper_orders_package_unique) blocked every basket's order but the
 * first in a cycle. Settlement treated the clash as a duplicate and carried on.
 *
 * This script:
 *   1. drops that legacy index if it is still there;
 *   2. finds each cycle's Personal Shopper coverage (package.personalShopperCoverage:
 *      basketId -> paid order id) with no matching delivery order;
 *   3. creates the missing order exactly as settlement would (status
 *      "awaiting_recipient": she sends it to the store from her app as usual).
 *
 * Dry run by default; nothing is written without --apply.
 *
 *   node --env-file=.env.local scripts/repair-personal-shopper-orders.mjs
 *   node --env-file=.env.local scripts/repair-personal-shopper-orders.mjs --apply
 */
import { MongoClient, ObjectId } from "mongodb";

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

// Mirrors src/lib/location/places.ts haversineDistanceKm.
function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Mirrors src/lib/stores/service.ts formatStoreDisplayName.
function storeDisplayName(name, branch) {
  const n = name.trim();
  const b = branch?.trim() ?? "";
  if (!b || n.toLowerCase().includes(b.toLowerCase())) return n;
  return `${n} (${b})`;
}

// Mirrors src/lib/profile/service.ts resolveRecipientWhatsAppPhone.
function whatsappOf(profile) {
  if (profile.noWhatsappConfirmed) return null;
  return profile.whatsappVerified && profile.whatsappPhone?.trim() ? profile.whatsappPhone.trim() : null;
}

const client = new MongoClient(uri);
await client.connect();
const db = client.db(dbNameFrom(uri));
const psOrders = db.collection("personal_shopper_orders");

const legacy = (await psOrders.indexes()).find((i) => i.name === "personal_shopper_orders_package_unique");
if (legacy) {
  console.log(`${apply ? "Dropping" : "Would drop"} legacy index personal_shopper_orders_package_unique`);
  if (apply) await psOrders.dropIndex("personal_shopper_orders_package_unique");
}

const packages = await db
  .collection("packages")
  .find({ personalShopperCoverage: { $exists: true, $ne: {} } })
  .toArray();

let missing = 0;
for (const pkg of packages) {
  const packageId = pkg._id.toHexString();
  for (const [basketId, orderId] of Object.entries(pkg.personalShopperCoverage ?? {})) {
    if (await psOrders.findOne({ packageId, basketId })) continue;
    if (!ObjectId.isValid(orderId)) continue;
    const order = await db.collection("orders").findOne({ _id: new ObjectId(orderId), status: "paid" });
    if (!order) {
      console.log(`- ${packageId}/${basketId}: covering order ${orderId} not found or not paid; skipped`);
      continue;
    }
    const [profile, store] = await Promise.all([
      db.collection("recipient_profiles").findOne({ userId: order.ownerUserId }),
      ObjectId.isValid(order.storeId) ? db.collection("partner_stores").findOne({ _id: new ObjectId(order.storeId) }) : null,
    ]);
    if (!profile || !store) {
      console.log(`- ${packageId}/${basketId}: profile or store missing; skipped`);
      continue;
    }

    const loc = profile.location;
    const distanceKm =
      loc && store.location ? haversineKm(loc.lat, loc.lng, store.location.coordinates[1], store.location.coordinates[0]) : 0;
    const b = order.lineBreakdown;
    const now = new Date();
    const doc = {
      packageId,
      basketId,
      basketName: order.basketName,
      cycleStartDate: pkg.cycleStartDate,
      ownerUserId: order.ownerUserId,
      recipientName: profile.name,
      recipientPhone: profile.phone ?? "",
      recipientWhatsappPhone: whatsappOf(profile),
      deliveryAddress:
        loc?.formattedAddress?.trim() ||
        [profile.address?.street, profile.address?.area, profile.city].filter(Boolean).join(", "),
      deliveryArea: loc?.area ?? profile.zone ?? profile.city ?? "",
      deliveryCity: loc?.city ?? profile.city ?? "",
      storeId: order.storeId,
      storeName: storeDisplayName(store.name, store.branchName),
      distanceKm,
      paidOrderReference: order.reference,
      payerType: order.payerType,
      feePaidKobo: b.conciergeStoreShareKobo + b.deliveryCostKobo,
      conciergeFeeKobo: b.conciergeFeeKobo,
      storeConciergeShareKobo: b.conciergeStoreShareKobo,
      quotedDeliveryCostKobo: b.deliveryCostKobo,
      dispatchDeliveryCostKobo: null,
      deliveryCreditSpentKobo: 0,
      riderAdjustment: null,
      pendingShortfall: null,
      customLocationUsed: false,
      dispatchedAt: null,
      status: "awaiting_recipient",
      claimedByEmail: null,
      claimedAt: null,
      shoppingStartedAt: null,
      redemptionId: null,
      tillAmountKobo: null,
      tillReceiptPhotoUrl: null,
      outForDeliveryAt: null,
      deliveredAt: null,
      alertSentAt: null,
      alertChannels: [],
      escalatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    missing += 1;
    console.log(
      `- ${apply ? "Creating" : "Would create"} delivery order: ${order.basketName} at ${doc.storeName}, cycle ${pkg.cycleStartDate}, paid by ${order.reference}`,
    );
    if (apply) await psOrders.insertOne(doc);
  }
}

await client.close();
console.log(
  missing === 0
    ? "\nNo missing Personal Shopper orders."
    : `\n${missing} missing ${missing === 1 ? "order" : "orders"}${apply ? " created" : ". Re-run with --apply to create them"}.`,
);
