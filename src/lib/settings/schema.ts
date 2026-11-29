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

export const serviceFeeTiersSchema = z.object({
  firstTierLimitKobo: integerKobo("First tier threshold", 50_000_000),
  firstTierRatePercent: percentageRate("First tier rate"),
  aboveTierRatePercent: percentageRate("Above-threshold rate"),
  roundingStepKobo: z
    .number()
    .int("Rounding step must be integer kobo.")
    .min(100, "Rounding step must be at least ₦1 (100 kobo).")
    .max(100_000, "Rounding step cannot exceed ₦1,000."),
});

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

export const deliveryAllowanceTierSchema = z.object({
  maxKm: z
    .number({ invalid_type_error: "Distance tier must be a number." })
    .finite("Distance tier must be finite.")
    .min(1, "Distance tier must be at least 1 km.")
    .max(200, "Distance tier cannot exceed 200 km."),
  allowanceKobo: integerKobo("Delivery allowance", 10_000_000),
});

export type DeliveryAllowanceTier = z.infer<typeof deliveryAllowanceTierSchema>;

export const deliveryAllowanceTiersSchema = z
  .array(deliveryAllowanceTierSchema)
  .min(1, "At least one delivery allowance tier is required.")
  .max(10, "Too many delivery allowance tiers.")
  .transform((tiers) => [...tiers].sort((a, b) => a.maxKm - b.maxKm));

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
  personalShopperFeeKobo: integerKobo(
    "Personal Shopper & Delivery fee",
    50_000_000,
  ),
  storeConciergeFeeKobo: integerKobo("Store concierge fee", 20_000_000),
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
  deliveryAllowanceTiers: deliveryAllowanceTiersSchema,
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
  giftingCutoffDaysBeforePeriod: z
    .number()
    .int("Gifting cutoff before cycle must be a whole number of days.")
    .min(0, "Gifting cutoff before cycle cannot be negative.")
    .max(14, "Gifting cutoff before cycle cannot exceed 14 days."),
  serviceFeeTiers: serviceFeeTiersSchema,
  deliveryFeePerZoneKobo: integerKobo("Delivery fee per zone", 10_000_000),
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
  itemsPerList: z
    .number()
    .int("Items per list must be a whole number.")
    .min(1, "Items per list must be at least 1.")
    .max(50, "Items per list cannot exceed 50."),
  holdDurations: holdDurationsSchema,
  giftingCutoffDaysBeforeShip: z
    .number()
    .int("Gifting cutoff must be a whole number of days.")
    .min(1, "Gifting cutoff must be at least 1 day.")
    .max(30, "Gifting cutoff cannot exceed 30 days."),
  shipDateDaysBeforePeriod: z
    .number()
    .int("Ship date lead time must be a whole number of days.")
    .min(1, "Ship date lead time must be at least 1 day.")
    .max(14, "Ship date lead time cannot exceed 14 days."),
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
  serviceFeePercent: 8.5,
  serviceFeeMinKobo: 25_000, // ₦250
  personalShopperFeeKobo: 2_000_000, // ₦20,000 (legacy fallback)
  storeConciergeFeeKobo: 500_000, // ₦5,000 (legacy fallback)
  personalShopperConciergePercent: 20, // 20% of full basket value
  personalShopperStoreSharePercent: 15, // Store gets 15/20 (75%); Gumdrup keeps 5/20 (25%)
  personalShopperConciergeMinKobo: 100_000, // ₦2,000 floor
  personalShopperConciergeMaxKobo: 500_000, // ₦5,000 cap (0 = uncapped)
  deliveryAllowanceTiers: [
    { maxKm: 3, allowanceKobo: 250_000 }, // ₦2,000
    { maxKm: 5, allowanceKobo: 350_000 }, // ₦3,000
    { maxKm: 10, allowanceKobo: 450_000 }, // ₦4,500
  ],
  riderFareAdjustmentCapKobo: 200_000, // ₦2,000 max receipt-backed top-up (0 = disabled)
  defaultStoreProductSlots: 50,
  storeDiscoveryRadiusKm: 8,
  giftingCutoffDaysBeforePeriod: 2,
  serviceFeeTiers: {
    firstTierLimitKobo: 500_000, // ₦5,000
    firstTierRatePercent: 30,
    aboveTierRatePercent: 25,
    roundingStepKobo: 5_000, // ₦50
  },
  deliveryFeePerZoneKobo: 250_000, // ₦2,500
  itemsPerBasket: 20,
  basketsPerCycle: 1,
  itemsPerList: 50,
  holdDurations: {
    initialMinutes: 10,
    paymentExtensionMinutes: 15,
  },
  giftingCutoffDaysBeforeShip: 1,
  shipDateDaysBeforePeriod: 1,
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
    label: "Care Credits service charge (%)",
    appliesTo: "New contributions",
    description:
      "Percentage service charge paid by contributors on item gifts (0% taken from partner stores).",
  },
  serviceFeeMinKobo: {
    key: "serviceFeeMinKobo",
    label: "Minimum service charge",
    appliesTo: "New contributions",
    description:
      "Minimum flat floor in naira (stored as integer kobo) so gateway fees never exceed the service charge on small gifts.",
  },
  personalShopperFeeKobo: {
    key: "personalShopperFeeKobo",
    label: "Personal Shopper & Delivery fee",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Optional upgrade price in naira (delivery inclusive) for a store rep to shop and deliver her basket.",
  },
  storeConciergeFeeKobo: {
    key: "storeConciergeFeeKobo",
    label: "Store concierge payout (legacy flat)",
    appliesTo: "Legacy Personal Shopper orders",
    description:
      "Legacy flat store concierge payout (superseded by percentage + floor/cap concierge pricing).",
  },
  personalShopperConciergePercent: {
    key: "personalShopperConciergePercent",
    label: "Personal Shopper concierge rate (%)",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Percentage of the recipient's full basket value charged for Personal Shopper concierge service (clamped between floor and cap).",
  },
  personalShopperStoreSharePercent: {
    key: "personalShopperStoreSharePercent",
    label: "Partner store concierge share (%)",
    appliesTo: "New Personal Shopper upgrades",
    description:
      "Portion of the concierge rate paid to the partner store (e.g. 15% of 20% = 75% to store, 25% to Gumdrup across floor and cap).",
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
  deliveryAllowanceTiers: {
    key: "deliveryAllowanceTiers",
    label: "Store delivery allowance tiers",
    appliesTo: "Completed Personal Shopper deliveries",
    description:
      "Default road-adjusted (1.5×) rider allowance tiers paid 100% to the partner store unless overridden per store.",
  },
  riderFareAdjustmentCapKobo: {
    key: "riderFareAdjustmentCapKobo",
    label: "Rider fare adjustment cap",
    appliesTo: "Store rider fare top-up requests",
    description:
      "Maximum receipt-backed top-up Gumdrup can reimburse when a store's actual Bolt/inDrive fare exceeds the delivery allowance (₦0 disables requests).",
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
  giftingCutoffDaysBeforePeriod: {
    key: "giftingCutoffDaysBeforePeriod",
    label: "Gifting cutoff before cycle (days)",
    appliesTo: "Cycle schedule calculation",
    description:
      "Days before predicted period start when gifting closes for the current cycle and rolls to the next.",
  },
  serviceFeeTiers: {
    key: "serviceFeeTiers",
    label: "Service fee tiers",
    appliesTo: "New checkouts",
    description:
      "Tiered service fee charged per item (rounded to the nearest step) and summed into one line at checkout.",
  },
  deliveryFeePerZoneKobo: {
    key: "deliveryFeePerZoneKobo",
    label: "Default delivery fee per zone",
    appliesTo: "New checkouts",
    description:
      "Default delivery fee in naira (stored as integer kobo). Charged once per package.",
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
  itemsPerList: {
    key: "itemsPerList",
    label: "Items per list",
    appliesTo: "New list edits",
    description: "Maximum items a woman can add to her care list.",
  },
  holdDurations: {
    key: "holdDurations",
    label: "Cart hold and payment extension",
    appliesTo: "New holds",
    description:
      "Minutes an item is held in a giver's cart, and the extended hold once payment starts.",
  },
  giftingCutoffDaysBeforeShip: {
    key: "giftingCutoffDaysBeforeShip",
    label: "Gifting cutoff before ship date",
    appliesTo: "Next cycle calculation",
    description:
      "Days before ship date when gifting closes for the current package.",
  },
  shipDateDaysBeforePeriod: {
    key: "shipDateDaysBeforePeriod",
    label: "Ship date before predicted period",
    appliesTo: "Next cycle calculation",
    description:
      "Days before predicted period start used to schedule the ship date.",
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
