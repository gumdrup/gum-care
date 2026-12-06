import type { Db } from "mongodb";
import { getCollections } from "./collections";

let indexesPromise: Promise<void> | null = null;

/**
 * Ensures all MongoDB indexes required by the application exist.
 * Idempotent and memoized per process so it runs once on startup.
 */
export function ensureIndexes(db: Db): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = createAllIndexes(db).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  return indexesPromise;
}

export function resetIndexCacheForTests(): void {
  indexesPromise = null;
}

/**
 * Indexes from earlier versions that now get in the way. Dropped on startup.
 * - personal_shopper_orders_package_unique: one Personal Shopper order per CYCLE, from
 *   before baskets. With several baskets it silently blocked every basket's order but
 *   the first; replaced by personal_shopper_orders_package_basket_unique.
 */
const LEGACY_INDEXES: Array<{ collection: string; name: string }> = [
  { collection: "personal_shopper_orders", name: "personal_shopper_orders_package_unique" },
];

async function dropLegacyIndexes(db: Db): Promise<void> {
  for (const { collection, name } of LEGACY_INDEXES) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch (error) {
      // 26 = collection doesn't exist yet, 27 = index already gone.
      const code = (error as { code?: number }).code;
      if (code !== 26 && code !== 27) throw error;
    }
  }
}

async function createAllIndexes(db: Db): Promise<void> {
  await dropLegacyIndexes(db);
  const {
    users,
    adminAssignments,
    emailLoginCodes,
    whatsappLoginCodes,
    settings,
    settingsAuditLogs,
    cities,
    recipientProfiles,
    usernameRedirects,
    cityWaitlist,
    catalogueProducts,
    brandSuggestions,
    packagingOptions,
    careCategories,
    partnerStores,
    storeProducts,
    storeProductStatuses,
    storeRequests,
    productRequests,
    wishlists,
    baskets,
    packages,
    giftItems,
    storeCreditEntries,
    auditLogs,
    carePasses,
    carePassRedemptions,
    personalShopperOrders,
    orders,
    paymentEvents,
    refundDues,
    reminderConsents,
    vendors,
    vendorPayables,
    addressAccessLogs,
    packageAlerts,
    reminderDeliveries,
    contactInquiries,
    partnerApplications,
  } = getCollections(db);

  await Promise.all([
    users.createIndex(
      { emailNormalized: 1 },
      { unique: true, name: "users_email_normalized_unique" },
    ),
    adminAssignments.createIndex(
      { emailNormalized: 1 },
      { unique: true, name: "admin_assignments_email_unique" },
    ),
    adminAssignments.createIndex(
      { active: 1, cities: 1 },
      { name: "admin_assignments_active_cities" },
    ),
    emailLoginCodes.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "email_login_codes_ttl" },
    ),
    emailLoginCodes.createIndex(
      { emailNormalized: 1, consumedAt: 1, createdAt: -1 },
      { name: "email_login_codes_lookup" },
    ),
    whatsappLoginCodes.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "whatsapp_login_codes_ttl" },
    ),
    whatsappLoginCodes.createIndex(
      { userId: 1, consumedAt: 1, createdAt: -1 },
      { name: "whatsapp_login_codes_lookup" },
    ),
    settings.createIndex(
      { key: 1 },
      { unique: true, name: "settings_key_unique" },
    ),
    settingsAuditLogs.createIndex(
      { changedAt: -1 },
      { name: "settings_audit_logs_changed_at_desc" },
    ),
    settingsAuditLogs.createIndex(
      { settingKey: 1, changedAt: -1 },
      { name: "settings_audit_logs_key_changed_at" },
    ),
    cities.createIndex(
      { slug: 1 },
      { unique: true, name: "cities_slug_unique" },
    ),
    cities.createIndex(
      { isOpen: 1 },
      { name: "cities_is_open" },
    ),
    recipientProfiles.createIndex(
      { userId: 1 },
      { unique: true, name: "recipient_profiles_user_id_unique" },
    ),
    recipientProfiles.createIndex(
      { usernameNormalized: 1 },
      {
        unique: true,
        partialFilterExpression: { usernameNormalized: { $type: "string" } },
        name: "recipient_profiles_username_unique",
      },
    ),
    usernameRedirects.createIndex(
      { oldUsernameNormalized: 1 },
      { unique: true, name: "username_redirects_old_unique" },
    ),
    usernameRedirects.createIndex(
      { userId: 1 },
      { name: "username_redirects_user_id" },
    ),
    cityWaitlist.createIndex(
      { emailNormalized: 1, cityNormalized: 1 },
      { unique: true, name: "city_waitlist_email_city_unique" },
    ),
    cityWaitlist.createIndex(
      { cityNormalized: 1 },
      { name: "city_waitlist_city" },
    ),
    cityWaitlist.createIndex(
      { createdAt: -1, _id: -1 },
      { name: "city_waitlist_created_at" },
    ),
    catalogueProducts.createIndex(
      { slug: 1 },
      { unique: true, name: "catalogue_products_slug_unique" },
    ),
    catalogueProducts.createIndex(
      { active: 1 },
      { name: "catalogue_products_active" },
    ),
    brandSuggestions.createIndex(
      { status: 1, productId: 1, createdAt: -1 },
      { name: "brand_suggestions_status_product" },
    ),
    packagingOptions.createIndex(
      { slug: 1 },
      { unique: true, name: "packaging_options_slug_unique" },
    ),
    packagingOptions.createIndex(
      { active: 1, sortOrder: 1 },
      { name: "packaging_options_active_sort" },
    ),
    careCategories.createIndex(
      { slug: 1 },
      { unique: true, name: "care_categories_slug_unique" },
    ),
    careCategories.createIndex(
      { active: 1, sortOrder: 1 },
      { name: "care_categories_active_sort" },
    ),
    partnerStores.createIndex(
      { slug: 1 },
      { unique: true, name: "partner_stores_slug_unique" },
    ),
    partnerStores.createIndex(
      { location: "2dsphere" },
      { name: "partner_stores_location_2dsphere" },
    ),
    partnerStores.createIndex(
      { active: 1, citySlug: 1 },
      { name: "partner_stores_active_city" },
    ),
    partnerStores.createIndex(
      { staffEmails: 1 },
      { name: "partner_stores_staff_emails" },
    ),
    storeProducts.createIndex(
      { storeId: 1, active: 1, approvalStatus: 1 },
      { name: "store_products_store_active_approval" },
    ),
    storeProducts.createIndex(
      { approvalStatus: 1, createdAt: -1 },
      { name: "store_products_approval_created" },
    ),
    storeProductStatuses.createIndex(
      { storeId: 1, productId: 1 },
      { unique: true, name: "store_product_statuses_store_product_unique" },
    ),
    storeRequests.createIndex(
      { status: 1, createdAt: -1 },
      { name: "store_requests_status_created" },
    ),
    storeRequests.createIndex(
      { placeId: 1, status: 1 },
      { name: "store_requests_place_status" },
    ),
    productRequests.createIndex(
      { status: 1, createdAt: -1 },
      { name: "product_requests_status_created" },
    ),
    productRequests.createIndex(
      { requesterUserId: 1, createdAt: -1 },
      { name: "product_requests_requester_created" },
    ),
    productRequests.createIndex(
      { storeId: 1, status: 1, createdAt: -1 },
      { name: "product_requests_store_status_created" },
    ),
    wishlists.createIndex(
      { userId: 1 },
      { unique: true, name: "wishlists_user_id_unique" },
    ),
    packages.createIndex(
      { userId: 1, cycleStartDate: 1 },
      { unique: true, name: "packages_user_cycle_unique" },
    ),
    packages.createIndex(
      { citySlug: 1, status: 1 },
      { name: "packages_city_status" },
    ),
    // One lock slot per product per package: the atomic hold/gift updates rely on this.
    giftItems.createIndex(
      { packageId: 1, productId: 1 },
      { unique: true, name: "gift_items_package_product_unique" },
    ),
    giftItems.createIndex(
      { holdToken: 1, packageId: 1 },
      { name: "gift_items_hold_token" },
    ),
    // Idempotency key makes every ledger write safe to replay (webhooks, retries, rollovers).
    storeCreditEntries.createIndex(
      { idempotencyKey: 1 },
      { unique: true, name: "store_credit_entries_idempotency_unique" },
    ),
    storeCreditEntries.createIndex(
      { recipientId: 1, storeId: 1, kind: 1, cycleId: 1 },
      { name: "store_credit_entries_recipient_store_kind_cycle" },
    ),
    storeCreditEntries.createIndex(
      { storeId: 1, createdAt: -1 },
      { name: "store_credit_entries_store_created" },
    ),
    auditLogs.createIndex(
      { entityType: 1, entityId: 1, createdAt: -1 },
      { name: "audit_logs_entity_created" },
    ),
    carePasses.createIndex(
      { userId: 1 },
      { unique: true, name: "care_passes_user_id_unique" },
    ),
    carePasses.createIndex(
      { code: 1 },
      { unique: true, name: "care_passes_code_unique" },
    ),
    carePassRedemptions.createIndex(
      { ownerUserId: 1, createdAt: -1 },
      { name: "care_pass_redemptions_owner_created" },
    ),
    carePassRedemptions.createIndex(
      { storeId: 1, status: 1, createdAt: -1 },
      { name: "care_pass_redemptions_store_status_created" },
    ),
    personalShopperOrders.createIndex(
      { packageId: 1, basketId: 1 },
      { unique: true, name: "personal_shopper_orders_package_basket_unique" },
    ),
    // One basket per store per recipient (baskets carry across cycles, so this also
    // guarantees one basket per store per cycle), and slugs unique per recipient.
    baskets.createIndex(
      { recipientId: 1, storeId: 1 },
      { unique: true, partialFilterExpression: { storeId: { $type: "string" } }, name: "baskets_recipient_store_unique" },
    ),
    baskets.createIndex({ recipientId: 1, slug: 1 }, { unique: true, name: "baskets_recipient_slug_unique" }),
    baskets.createIndex({ recipientId: 1, priority: 1 }, { name: "baskets_recipient_priority" }),
    personalShopperOrders.createIndex(
      { storeId: 1, status: 1, createdAt: -1 },
      { name: "personal_shopper_orders_store_status_created" },
    ),
    personalShopperOrders.createIndex(
      { status: 1, escalatedAt: 1, createdAt: 1 },
      { name: "personal_shopper_orders_escalation" },
    ),
    partnerStores.createIndex(
      { status: 1, invitedAt: 1 },
      { name: "partner_stores_status_invited" },
    ),
    orders.createIndex(
      { storeId: 1, status: 1, paidAt: -1 },
      { name: "orders_store_status_paid" },
    ),
    // Unique payment reference makes the payment webhook idempotent.
    orders.createIndex(
      { reference: 1 },
      { unique: true, name: "orders_reference_unique" },
    ),
    orders.createIndex(
      { ownerUserId: 1, createdAt: -1 },
      { name: "orders_owner_created" },
    ),
    paymentEvents.createIndex(
      { eventId: 1 },
      { unique: true, name: "payment_events_event_id_unique" },
    ),
    paymentEvents.createIndex(
      { reference: 1 },
      { name: "payment_events_reference" },
    ),
    refundDues.createIndex(
      { orderId: 1, kind: 1, productId: 1 },
      { unique: true, name: "refund_dues_order_kind_product_unique" },
    ),
    refundDues.createIndex(
      { status: 1, createdAt: -1 },
      { name: "refund_dues_status_created" },
    ),
    reminderConsents.createIndex(
      { orderId: 1 },
      { unique: true, name: "reminder_consents_order_unique" },
    ),
    packages.createIndex(
      { fulfilmentStatus: 1, citySlug: 1 },
      { name: "packages_fulfilment_city" },
    ),
    packages.createIndex(
      { claimedByEmail: 1, fulfilmentStatus: 1 },
      { name: "packages_claimed_fulfilment" },
    ),
    vendors.createIndex(
      { ownerAdminEmail: 1, citySlug: 1 },
      { name: "vendors_owner_city" },
    ),
    vendors.createIndex(
      { citySlug: 1, active: 1 },
      { name: "vendors_city_active" },
    ),
    vendorPayables.createIndex(
      { packageId: 1 },
      { unique: true, name: "vendor_payables_package_unique" },
    ),
    vendorPayables.createIndex(
      { vendorId: 1, status: 1 },
      { name: "vendor_payables_vendor_status" },
    ),
    vendorPayables.createIndex(
      { status: 1, createdAt: -1 },
      { name: "vendor_payables_status_created" },
    ),
    addressAccessLogs.createIndex(
      { packageId: 1, viewedAt: -1 },
      { name: "address_access_logs_package_viewed" },
    ),
    addressAccessLogs.createIndex(
      { adminEmail: 1, viewedAt: -1 },
      { name: "address_access_logs_admin_viewed" },
    ),
    packageAlerts.createIndex(
      { packageId: 1, recipientEmail: 1 },
      { unique: true, name: "package_alerts_package_recipient_unique" },
    ),
    reminderConsents.createIndex(
      { ownerUserId: 1, emailNormalized: 1 },
      { name: "reminder_consents_owner_email" },
    ),
    reminderDeliveries.createIndex(
      { packageId: 1, kind: 1, channel: 1, recipientEmailNormalized: 1 },
      { unique: true, name: "reminder_deliveries_pkg_kind_channel_recipient_unique" },
    ),
    contactInquiries.createIndex(
      { createdAt: -1 },
      { name: "contact_inquiries_created_desc" },
    ),
    partnerApplications.createIndex(
      { status: 1, createdAt: -1 },
      { name: "partner_applications_status_created_desc" },
    ),
  ]);
}
