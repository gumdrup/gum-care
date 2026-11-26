"use client";

import type { CountryCode } from "libphonenumber-js";
import {
  DEFAULT_PHONE_COUNTRY,
  SUPPORTED_PHONE_COUNTRIES,
} from "@/lib/phone/validate";
import styles from "./PhoneInput.module.css";

interface PhoneInputProps {
  id: string;
  value: string;
  onChange: (nextValue: string) => void;
  countryCode?: CountryCode;
  onCountryChange?: (nextCountry: CountryCode) => void;
  disabled?: boolean;
  required?: boolean;
}

export function PhoneInput({
  id,
  value,
  onChange,
  countryCode = DEFAULT_PHONE_COUNTRY,
  onCountryChange,
  disabled,
  required,
}: PhoneInputProps) {
  const activeCountry =
    SUPPORTED_PHONE_COUNTRIES.find((c) => c.code === countryCode) ??
    SUPPORTED_PHONE_COUNTRIES[0]!;

  return (
    <div className={styles.group}>
      <select
        aria-label="Phone country code"
        className={styles.countrySelect}
        value={activeCountry.code}
        disabled={disabled}
        onChange={(e) => {
          onCountryChange?.(e.target.value as CountryCode);
        }}
      >
        {SUPPORTED_PHONE_COUNTRIES.map((country) => (
          <option key={country.code} value={country.code}>
            {country.code} {country.dialCode}
          </option>
        ))}
      </select>

      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        required={required}
        disabled={disabled}
        className={styles.numberInput}
        placeholder={activeCountry.example}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
