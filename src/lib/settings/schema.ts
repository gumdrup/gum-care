import { z } from "zod";

const integerKobo = (label: string, maxKobo = 100_000_000) =>
  z
    .number({ invalid_type_error: `${label} must be a number.` })
    .int(`${label} must be stored as an integer number of kobo.`)
    .min(0, `${label} cannot be negative.`)
    .max(maxKobo, `${label} exceeds the allowed maximum.`);

const percentageRate = (label: string) =>
  z
    .number({ invalid_type_error: `${label} must be a number.` })
    .finite(`${label} must be finite.`)
    .min(0, `${label} cannot be below 0%.`)
    .max(100, `${label} cannot exceed 100%.`);

export const holdDurationsSchema = z
  .object({
    initialMinutes: z
      .number()
      .int("Initial hold length must be a whole number of minutes.")
      .min(1, "Initial hold length must be at least 1 minute.")
      .max(120, "Initial hold length cannot exceed 120 minutes."),
    paymentExtensionMinutes: z
      .number()
      .int("Payment extension hold must be a whole number of minutes.")
      .min(1, "Payment extension hold must be at least 1 minute.")
      .max(180, "Payment extension hold cannot exceed 180 minutes."),
  })
  .refine((data) => data.paymentExtensionMinutes >= data.initialMinutes, {
    message:
      "Payment extension hold must be greater than or equal to the initial hold length.",
    path: ["paymentExtensionMinutes"],
  });

export const defaultAdminCommissionSchema = z.object({
  mode: z.enum(["flat", "percentage"]),
  flatAmountKobo: integerKobo("Flat admin commission", 10_000_000),
  percentageOfServiceFee: percentageRate(
    "Commission percentage of service fee",
  ),
});

/** Who bears the payment provider's processing fee. Applied to the provider's fee-bearer field where it has one. */
export const processingFeePaidBySchema = z.enum(["gumdrup", "giver"], {
  invalid_type_error: "Choose who pays the processing fee.",
});

export interface OpenCitySetting {
  name: string;
  countryCode: string;
  countryName: string;
}

const openCityObjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "City names must be at least 2 characters.")
    .max(60, "City names cannot exceed 60 characters."),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z]{2,3}$/,
      "Country code must be 2–3 capitalize letters (e.g. NG, GH).",
    ),
  countryName: z
    .string()
    .trim()
    .min(2, "Country name must be at least 2 characters.")
    .max(60, "Country name cannot exceed 60 characters."),
});

const openCityEntrySchema = z.union([
  openCityObjectSchema,
  z
    .string()
    .trim()
    .min(2, "City names must be at least 2 characters.")
    .max(60, "City names cannot exceed 60 characters.")
    .transform(
      (name): OpenCitySetting => ({
        name,
        countryCode: "NG",
        countryName: "Nigeria",
      }),
    ),
]);

export const openCitiesSchema = z
  .array(openCityEntrySchema)
  .min(1, "At least one open city is required.")
  .max(100, "Too many open cities.")
  .superRefine((cities, ctx) => {
    const seen = new Set<string>();
    for (const city of cities) {
      const key = `${city.countryCode.toLowerCase()}::${city.name.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate city "${city.name}" in ${city.countryName} is not allowed.`,
        });
      }
      seen.add(key);
    }
  });

export const SETTING_SCHEMAS = {
  serviceFeePercent: z
    .number({ invalid_type_error: "Service fee percentage must be a number." })
    .finite("Service fee percentage must be finite.")
    .min(0, "Service fee percentage cannot be negative.")
    .max(30, "Service fee percentage cannot exceed 30%."),
  serviceFeeMinKobo: integerKobo("Minimum service fee", 1_000_000),
  serviceFeeMaxKobo: integerKobo("Maximum service fee", 100_000_000),
  personalShopperServiceFeePercent: z
    .number({
      invalid_type_error: "Personal Shopper service charge must be a number.",
    })
    .finite("Personal Shopper service charge must be finite.")
    .min(0, "Personal Shopper service charge cannot be negative.")
    .max(10, "Personal Shopper service charge cannot exceed 10%."),
  personalShopperConciergePercent: z
    .number({ invalid_type_error: "Concierge percentage must be a number." })
    .finite("Concierge percentage must be finite.")
    .min(0, "Concierge percentage cannot be negative.")
    .max(50, "Concierge percentage cannot exceed 50%."),
  personalShopperStoreSharePercent: z
    .number({ invalid_type_error: "Store concierge share must be a number." })
    .finite("Store concierge share must be finite.")
    .min(0, "Store concierge share cannot be negative.")
    .max(50, "Store concierge share cannot exceed 50%."),
  personalShopperConciergeMinKobo: integerKobo(
    "Minimum concierge floor",
    20_000_000,
  ),
  personalShopperConciergeMaxKobo: integerKobo(
    "Maximum concierge cap",
    50_000_000,
  ),
  deliveryBaseKobo: integerKobo("Delivery base cost", 10_000_000),
  deliveryPerStepKobo: integerKobo(
    "Delivery cost per distance step",
    10_000_000,
  ),
  deliveryStepKm: z
    .number({ invalid_type_error: "Distance step must be a number." })
    .finite("Distance step must be finite.")
    .min(0.5, "Distance step must be at least 0.5 km.")
    .max(20, "Distance step cannot exceed 20 km."),
  processingFeePaidBy: processingFeePaidBySchema,
  providerFeePercent: percentageRate("Provider fee percent"),
  vatPercent: z
    .number({ invalid_type_error: "VAT must be a number." })
    .finite("VAT must be finite.")
    .min(0, "VAT cannot be negative.")
    .max(25, "VAT cannot exceed 25%."),
  providerFeeCapKobo: integerKobo("Provider fee cap", 10_000_000),
  providerFeeFlatKobo: integerKobo("Provider flat fee", 1_000_000),
  stampDutyKobo: integerKobo("Stamp duty amount", 1_000_000),
  stampDutyThresholdKobo: integerKobo("Stamp duty threshold", 100_000_000),
  feeSafetyMarginKobo: integerKobo("Fee safety margin", 1_000_000),
  storeSetupReminderFirstDays: z
    .number()
    .int("First setup reminder must be a whole number of days.")
    .min(1, "First setup reminder must be at least 1 day.")
    .max(30, "First setup reminder cannot exceed 30 days."),
  storeSetupReminderSecondDays: z
    .number()
    .int("Second setup reminder must be a whole number of days.")
    .min(2, "Second setup reminder must be at least 2 days.")
    .max(60, "Second setup reminder cannot exceed 60 days."),
  riderFareAdjustmentCapKobo: integerKobo(
    "Rider fare adjustment cap",
    5_000_000,
  ),
  defaultStoreProductSlots: z
    .number()
    .int("Default store product slots must be a whole number.")
    .min(1, "Default store product slots must be at least 1.")
    .max(100, "Default store product slots cannot exceed 100."),
  storeDiscoveryRadiusKm: z
    .number()
    .int("Store discovery radius must be a whole number of km.")
    .min(1, "Store discovery radius must be at least 1 km.")
    .max(200, "Store discovery radius cannot exceed 200 km."),
  deliveryOnlyDiscoveryRadiusKm: z
    .number()
    .int("Delivery-only discovery radius must be a whole number of km.")
    .min(1, "Delivery-only discovery radius must be at least 1 km.")
    .max(200, "Delivery-only discovery radius cannot exceed 200 km."),
  giftingCutoffDaysBeforePeriod: z
    .number()
    .int("Gifting cutoff before restock day must be a whole number of days.")
    .min(0, "Gifting cutoff before restock day cannot be negative.")
    .max(14, "Gifting cutoff before restock day cannot exceed 14 days."),
  itemsPerBasket: z
    .number()
    .int("Items per basket must be a whole number.")
    .min(1, "Items per basket must be at least 1.")
    .max(50, "Items per basket cannot exceed 50."),
  basketsPerCycle: z
    .number()
    .int("Baskets per cycle must be a whole number.")
    .min(1, "Baskets per cycle must be at least 1.")
    .max(10, "Baskets per cycle cannot exceed 10."),
  maxBasketsPerCycle: z
    .number()
    .int("Max baskets must be a whole number.")
    .min(1, "Allow at least 1 basket.")
    .max(20, "Max baskets cannot exceed 20."),
  itemsPerList: z
    .number()
    .int("Items per list must be a whole number.")
    .min(1, "Items per list must be at least 1.")
    .max(50, "Items per list cannot exceed 50."),
  holdDurations: holdDurationsSchema,
  reminderLeadTimeDays: z
    .number()
    .int("Reminder lead time must be a whole number of days.")
    .min(1, "Reminder lead time must be at least 1 day.")
    .max(30, "Reminder lead time cannot exceed 30 days."),
  defaultAdminCommission: defaultAdminCommissionSchema,
  headerImageMaxSizeBytes: z
    .number()
    .int("Header image limit must be a whole number of bytes.")
    .min(100 * 1024, "Header image limit must be at least 100 KB.")
    .max(10 * 1024 * 1024, "Header image limit cannot exceed 10 MB."),
  usernameChangeLimitDays: z
    .number()
    .int("Username change limit must be a whole number of days.")
    .min(1, "Username change limit must be at least 1 day.")
    .max(365, "Username change limit cannot exceed 365 days."),
  emailRootOnNewOpenPackages: z.boolean({
    invalid_type_error: "Email root setting must be true or false.",
  }),
  openCities: openCitiesSchema,
} as const;

export type SettingKey = keyof typeof SETTING_SCHEMAS;

export const SETTING_KEYS = Object.keys(SETTING_SCHEMAS) as SettingKey[];

export type AppSettings = {
  [K in SettingKey]: z.infer<(typeof SETTING_SCHEMAS)[K]>;
};

export const appSettingsSchema = z.object(SETTING_SCHEMAS);

export const DEFAULT_SETTINGS: AppSettings = {
  // Beauty baskets run larger than period care did, so a lower rate with a cap.
  serviceFeePercent: 4.8,
  serviceFeeMinKobo: 25_000, // ₦250
  // ₦10,000 before VAT (0 = uncapped). Never drops below the processor's fee + margin.
  serviceFeeMaxKobo: 1_000_000,
  // Small, no minimum: just covers the processor on concierge + delivery (Gumdrup earns its 25% of concierge).
  personalShopperServiceFeePercent: 2,
  personalShopperConciergePercent: 3, // 3% of her basket total
  // Points of her basket total, NOT a share of the fee: must move with the concierge %.
  // 2.25 of 3 = the store gets 75% of the concierge fee, Gumdrup keeps 25%.
  personalShopperStoreSharePercent: 2.25,
  personalShopperConciergeMinKobo: 20_000, // ₦200 floor
  personalShopperConciergeMaxKobo: 200_000, // ₦2,000 cap (0 = uncapped)
  deliveryBaseKobo: 150_000, // ₦1,500
  deliveryPerStepKobo: 50_000, // ₦500 per started step
  deliveryStepKm: 1.5,
  processingFeePaidBy: "gumdrup",
  // Paystack Nigeria local: 1.5% + ₦100 (₦100 waived under ₦2,500), capped at ₦2,000, plus
  // 7.5% VAT on the fee = 1.6125% + ₦107.50, capped at ₦2,150. Gumdrup bears it (bearer:
  // "account"). The estimator rounds to basis points, so 1.62 keeps it from under-counting;
  // the cap applies to the percentage part so percentage + flat stops at ₦2,150.
  // (Flutterwave: 2.15%, no flat fee, no cap.)
  providerFeePercent: 1.62,
  // Nigerian VAT. Added on Gumdrup's service fee and its concierge cut; also used to
  // record the VAT inside the provider's fee.
  vatPercent: 7.5,
  providerFeeCapKobo: 204_250, // ₦2,042.50 on the percentage part (0 = uncapped)
  providerFeeFlatKobo: 10_750, // ₦107.50 (₦100 + VAT)
  stampDutyKobo: 5_000, // ₦50
  stampDutyThresholdKobo: 1_000_000, // ₦10,000
  feeSafetyMarginKobo: 5_000, // ₦50
  storeSetupReminderFirstDays: 3,
  storeSetupReminderSecondDays: 7,
  riderFareAdjustmentCapKobo: 200_000, // ₦2,000 max receipt-backed top-up (0 = disabled)
  defaultStoreProductSlots: 50,
  storeDiscoveryRadiusKm: 5,
  deliveryOnlyDiscoveryRadiusKm: 5,
  giftingCutoffDaysBeforePeriod: 2,
  itemsPerBasket: 20,
  basketsPerCycle: 1,
  maxBasketsPerCycle: 4,
  itemsPerList: 50,
  holdDurations: {
    initialMinutes: 10,
    paymentExtensionMinutes: 15,
  },
  reminderLeadTimeDays: 5,
  defaultAdminCommission: {
    mode: "flat",
    flatAmountKobo: 80_000, // ₦800
    percentageOfServiceFee: 0,
  },
  headerImageMaxSizeBytes: 2 * 1024 * 1024, // 2 MB
  usernameChangeLimitDays: 30,
  emailRootOnNewOpenPackages: true,
  openCities: [
    { name: "Abuja", countryCode: "NG", countryName: "Nigeria" },
    { name: "Lagos", countryCode: "NG", countryName: "Nigeria" },
    { name: "Port Harcourt", countryCode: "NG", countryName: "Nigeria" },
  ],
};

export interface SettingMetadata {
  key: SettingKey;
  label: string;
  appliesTo: string;
  description: string;
}

export const SETTING_METADATA: Record<SettingKey, SettingMetadata> = {
  serviceFeePercent: {
    key: "serviceFeePercent",
    label: "Service charge (%)",
    appliesTo: "New contributions",
    description:
      "Service charge paid by givers on goods, kept by Gumdrup. Concierge and delivery have their own small charge. Stores receive their full share.",
  },
  serviceFeeMinKobo: {
    key: "serviceFeeMinKobo",
    label: "Minimum service charge",
    appliesTo: "New contributions",
    description:
      "Minimum service charge per payment, so processing fees never exceed it on small gifts.",
  },
  serviceFeeMaxKobo: {
    key: "serviceFeeMaxKobo",
    label: "Maximum service charge",
    appliesTo: "New contributions",
    description:
      "Cap on the goods service charge before VAT (₦0 for uncapped). On very large gifts it rises only as far as needed to cover the payment provider's fee and the safety margin, so no gift is refused.",
  },
  personalShopperServiceFeePercent: {
    key: "personalShopperServiceFeePercent",
    label: "Service charge on concierge + delivery (%)",
    appliesTo: "New Personal Shopper payments",
    description:
      "Small charge on the concierge fee and delivery cost, with no minimum, so the payment provider's fee is covered. If it's ever too small to cover the estimated fee and safety margin, it rises just enough to cover them.",
  },
  personalShopperConciergePercent: {
    key: "personalShopperConciergePercent",
    label: "Personal Shopper concierge rate (%)",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Concierge fee as a percentage of her list total, locked at payment and clamped between floor and cap.",
  },
  personalShopperStoreSharePercent: {
    key: "personalShopperStoreSharePercent",
    label: "Partner store concierge share (%)",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Portion of the concierge rate paid to the store (7.5 of 10 = 75% to the store, 25% to Gumdrup).",
  },
  personalShopperConciergeMinKobo: {
    key: "personalShopperConciergeMinKobo",
    label: "Minimum concierge floor",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Minimum concierge fee charged on smaller baskets so store concierge effort stays worthwhile.",
  },
  personalShopperConciergeMaxKobo: {
    key: "personalShopperConciergeMaxKobo",
    label: "Maximum concierge cap",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Maximum concierge fee charged on larger baskets (set to ₦0 for uncapped).",
  },
  deliveryBaseKobo: {
    key: "deliveryBaseKobo",
    label: "Delivery base cost",
    appliesTo: "New delivery quotes and dispatches",
    description:
      "Flat part of the delivery cost (paid 100% to the store). Default ₦1,500.",
  },
  deliveryPerStepKobo: {
    key: "deliveryPerStepKobo",
    label: "Delivery cost per distance step",
    appliesTo: "New delivery quotes and dispatches",
    description:
      "Added for every started distance step between the store and her address (paid 100% to the store). Default ₦500.",
  },
  deliveryStepKm: {
    key: "deliveryStepKm",
    label: "Delivery distance step (km)",
    appliesTo: "New delivery quotes and dispatches",
    description:
      "Length of one distance step. Each started step counts in full. Default 1.5 km.",
  },
  processingFeePaidBy: {
    key: "processingFeePaidBy",
    label: "Processing fee paid by",
    appliesTo: "New payments",
    description:
      "Who bears the payment provider's processing fee. Split payments always charge the fee to Gumdrup's share (Paystack bearer \"account\"; Flutterwave has no per-payment field), so stores receive their full share.",
  },
  providerFeePercent: {
    key: "providerFeePercent",
    label: "Provider fee percent",
    appliesTo: "Split payment safety check",
    description:
      "Payment provider's percentage fee on the total, including VAT on the fee. Paystack: 1.62 (1.5% + VAT, rounded up). Flutterwave: 2.15. Confirm from the live pricing.",
  },
  vatPercent: {
    key: "vatPercent",
    label: "VAT (%)",
    appliesTo: "New payments",
    description:
      "Added on top of Gumdrup's service fee and its 25% concierge cut, shown to payers as \"Service fee (VAT incl.)\". Recorded on every order, along with the VAT inside the payment provider's fee.",
  },
  providerFeeCapKobo: {
    key: "providerFeeCapKobo",
    label: "Provider fee cap",
    appliesTo: "Split payment safety check",
    description:
      "Cap on the percentage part of the provider fee per payment (₦0 = no cap). Paystack: ₦2,042.50, so with the flat fee it stops at ₦2,150 including VAT.",
  },
  providerFeeFlatKobo: {
    key: "providerFeeFlatKobo",
    label: "Provider flat fee",
    appliesTo: "Split payment safety check",
    description:
      "Flat fee per payment on top of the percentage, including VAT. Paystack: ₦107.50 (₦100 + VAT).",
  },
  stampDutyKobo: {
    key: "stampDutyKobo",
    label: "Stamp duty amount",
    appliesTo: "Split payment safety check",
    description:
      "Stamp duty deducted from settlement on payments above the threshold. Default ₦50.",
  },
  stampDutyThresholdKobo: {
    key: "stampDutyThresholdKobo",
    label: "Stamp duty threshold",
    appliesTo: "Split payment safety check",
    description:
      "Stamp duty applies to payments above this amount. Default ₦10,000.",
  },
  feeSafetyMarginKobo: {
    key: "feeSafetyMarginKobo",
    label: "Fee safety margin",
    appliesTo: "Split payment safety check",
    description:
      "Extra headroom Gumdrup's share must keep above the estimated fees, or the payment is blocked. Default ₦50.",
  },
  storeSetupReminderFirstDays: {
    key: "storeSetupReminderFirstDays",
    label: "First store setup reminder (days)",
    appliesTo: "Invited stores",
    description:
      "Days after the invite when a store that has not finished setup gets its first reminder email.",
  },
  storeSetupReminderSecondDays: {
    key: "storeSetupReminderSecondDays",
    label: "Second store setup reminder (days)",
    appliesTo: "Invited stores",
    description:
      "Days after the invite for the second and final reminder. After it, the store is marked stalled on the Stores list.",
  },
  riderFareAdjustmentCapKobo: {
    key: "riderFareAdjustmentCapKobo",
    label: "Rider fare adjustment cap",
    appliesTo: "Store rider fare top-up requests",
    description:
      "Maximum receipt-backed rider fare top-up a store can request above the delivery cost. Drawn from her delivery credit first, then paid by her (₦0 disables requests).",
  },
  defaultStoreProductSlots: {
    key: "defaultStoreProductSlots",
    label: "Default store product slots",
    appliesTo: "Partner store submissions",
    description:
      "Default maximum active products a partner store can list (can be overridden per store).",
  },
  storeDiscoveryRadiusKm: {
    key: "storeDiscoveryRadiusKm",
    label: "Store discovery radius (km)",
    appliesTo: "Nearby partner store search",
    description:
      "Maximum distance in kilometres used to show nearby partner stores during onboarding and basket setup.",
  },
  deliveryOnlyDiscoveryRadiusKm: {
    key: "deliveryOnlyDiscoveryRadiusKm",
    label: "Delivery-only discovery radius (km)",
    appliesTo: "Nearby partner store search (delivery-only stores)",
    description:
      "Maximum distance in kilometres for showing stores that do not accept walk-ins. A larger radius means higher delivery costs for her.",
  },
  giftingCutoffDaysBeforePeriod: {
    key: "giftingCutoffDaysBeforePeriod",
    label: "Gifting cutoff before restock day (days)",
    appliesTo: "Restock schedule calculation",
    description:
      "Days before her restock day when gifting closes for the current cycle and rolls to the next.",
  },
  itemsPerBasket: {
    key: "itemsPerBasket",
    label: "Items per basket",
    appliesTo: "New lists and checkouts",
    description: "Maximum items that fill a single care package basket.",
  },
  basketsPerCycle: {
    key: "basketsPerCycle",
    label: "Baskets per cycle",
    appliesTo: "New checkouts",
    description: "Number of baskets allowed per cycle (starts at 1).",
  },
  maxBasketsPerCycle: {
    key: "maxBasketsPerCycle",
    label: "Max baskets per cycle",
    appliesTo: "Her list",
    description:
      "How many baskets (each with its own store) she can have. Default 4.",
  },
  itemsPerList: {
    key: "itemsPerList",
    label: "Items per list",
    appliesTo: "New list edits",
    description: "Maximum items in each basket on her list.",
  },
  holdDurations: {
    key: "holdDurations",
    label: "Cart hold and payment extension",
    appliesTo: "New holds",
    description:
      "Minutes an item is held in a giver's cart, and the extended hold once payment starts.",
  },
  reminderLeadTimeDays: {
    key: "reminderLeadTimeDays",
    label: "Reminder lead time",
    appliesTo: "New reminders",
    description: "Days before ship date when giver email reminders are sent.",
  },
  defaultAdminCommission: {
    key: "defaultAdminCommission",
    label: "Default admin commission",
    appliesTo: "Newly delivered packages",
    description:
      "Flat amount per delivered package or a percentage of the service fee.",
  },
  headerImageMaxSizeBytes: {
    key: "headerImageMaxSizeBytes",
    label: "Header image size limit",
    appliesTo: "New uploads",
    description: "Maximum upload size for a woman's gift page header banner.",
  },
  usernameChangeLimitDays: {
    key: "usernameChangeLimitDays",
    label: "Username change cooldown",
    appliesTo: "New changes",
    description: "Minimum days between username changes.",
  },
  emailRootOnNewOpenPackages: {
    key: "emailRootOnNewOpenPackages",
    label: "Email root on new open packages",
    appliesTo: "New alerts",
    description:
      "Send root admins an email notification whenever a package becomes Open.",
  },
  openCities: {
    key: "openCities",
    label: "Open cities",
    appliesTo: "New sign-ups at the address step",
    description:
      "Cities currently open for delivery. Other cities see the waitlist screen.",
  },
};

export function isSettingKey(value: string): value is SettingKey {
  return value in SETTING_SCHEMAS;
}

export function validateSettingValue<K extends SettingKey>(
  key: K,
  value: unknown,
): AppSettings[K] {
  const schema = SETTING_SCHEMAS[key];
  return schema.parse(value) as AppSettings[K];
}
