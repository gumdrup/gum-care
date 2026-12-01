import { DEFAULT_SETTINGS, type AppSettings } from "./schema";

/**
 * The fee settings the older pricing tests were written against (6.5% uncapped service,
 * 5% concierge with ₦1,000–₦5,000 and 3.75 store share, Flutterwave's 2.15% uncapped
 * provider fee). Those tests check fee
 * mechanics with hand-worked amounts, so they pin these values rather than following
 * the live defaults.
 */
export const LEGACY_FEE_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS,
  serviceFeePercent: 6.5,
  serviceFeeMinKobo: 25_000,
  serviceFeeMaxKobo: 0,
  personalShopperConciergePercent: 5,
  personalShopperStoreSharePercent: 3.75,
  personalShopperConciergeMinKobo: 100_000,
  personalShopperConciergeMaxKobo: 500_000,
  providerFeePercent: 2.15,
  providerFeeCapKobo: 0,
  providerFeeFlatKobo: 0,
};
