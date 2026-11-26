import {
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";

export interface SupportedPhoneCountry {
  code: CountryCode;
  name: string;
  dialCode: string;
  example: string;
}

/**
 * Supported countries for the phone country-code picker.
 * Currently Nigeria only; add entries here as new countries launch.
 */
export const SUPPORTED_PHONE_COUNTRIES: readonly SupportedPhoneCountry[] = [
  {
    code: "NG",
    name: "Nigeria",
    dialCode: "+234",
    example: "803 123 4567",
  },
];

export const DEFAULT_PHONE_COUNTRY: CountryCode = "NG";

export type PhoneValidationResult =
  | {
      ok: true;
      e164: string;
      national: string;
      country: CountryCode;
    }
  | {
      ok: false;
      message: string;
    };

export function parseAndValidatePhone(
  rawPhone: string,
  countryCode: CountryCode = DEFAULT_PHONE_COUNTRY,
): PhoneValidationResult {
  const countryMeta = SUPPORTED_PHONE_COUNTRIES.find(
    (entry) => entry.code === countryCode,
  );
  if (!countryMeta) {
    return {
      ok: false,
      message: "Selected phone country code is not supported yet.",
    };
  }

  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: `Enter a valid ${countryMeta.name} phone number (e.g. ${countryMeta.example}).`,
    };
  }

  const parsed = parsePhoneNumberFromString(trimmed, countryCode);
  if (!parsed || !parsed.isValid() || parsed.country !== countryCode) {
    return {
      ok: false,
      message: `Enter a valid ${countryMeta.name} phone number (e.g. ${countryMeta.example}).`,
    };
  }

  return {
    ok: true,
    e164: parsed.number,
    national: parsed.formatNational(),
    country: parsed.country,
  };
}

/**
 * Converts a stored E.164 phone (e.g. +2348012345678) into its national number
 * for clean editing beside the country code selector.
 */
export function toNationalInputValue(
  storedPhone: string,
  countryCode: CountryCode = DEFAULT_PHONE_COUNTRY,
): string {
  const trimmed = storedPhone.trim();
  if (!trimmed) return "";
  const parsed = parsePhoneNumberFromString(trimmed, countryCode);
  if (parsed && parsed.isValid()) {
    return parsed.nationalNumber;
  }
  return trimmed;
}
