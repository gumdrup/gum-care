"use client";

import { useMemo, useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import type { CountryCode } from "libphonenumber-js";
import { GoogleLogo } from "@/components/GoogleLogo";
import { PhoneInput } from "@/components/PhoneInput";
import type { BasketFundingMode } from "@/lib/db/collections";
import type { OpenCityOption } from "@/lib/location/cities";
import {
  DEFAULT_PHONE_COUNTRY,
  parseAndValidatePhone,
} from "@/lib/phone/validate";
import type { OnboardingDraftPayload } from "@/lib/profile/action-handlers";
import styles from "./my-list.module.css";

export const ONBOARDING_DRAFT_STORAGE_KEY = "gumdrup-onboarding-draft";

export interface OwnerCatalogueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
}

interface GuestOnboardingFlowProps {
  openCities: OpenCityOption[];
  cataloguesByCitySlug: Record<string, OwnerCatalogueItem[]>;
  itemsPerListCap: number;
  initialNotice?: string;
}

type Step = "identity" | "city" | "waitlist" | "bucket" | "details" | "signup";

export function GuestOnboardingFlow({
  openCities,
  cataloguesByCitySlug,
  itemsPerListCap,
  initialNotice,
}: GuestOnboardingFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("identity");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialNotice ?? null,
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Step 1: Identity
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");

  // Step 2: Country -> City / Waitlist
  const countries = useMemo(() => {
    const map = new Map<string, string>();
    for (const city of openCities) {
      map.set(city.countryCode, city.countryName);
    }
    return Array.from(map.entries()).map(([code, countryName]) => ({
      code,
      name: countryName,
    }));
  }, [openCities]);

  const [selectedCountryCode, setSelectedCountryCode] = useState<string>(
    countries[0]?.code ?? "NG",
  );
  const [otherCountry, setOtherCountry] = useState("");
  const citiesInSelectedCountry = useMemo(
    () => openCities.filter((c) => c.countryCode === selectedCountryCode),
    [openCities, selectedCountryCode],
  );
  const [selectedCitySlug, setSelectedCitySlug] = useState<string>(
    openCities[0]?.slug ?? "",
  );
  const [otherCity, setOtherCity] = useState("");
  const [waitlistEmail, setWaitlistEmail] = useState("");
  const [waitlistDone, setWaitlistDone] = useState(false);

  // Step 3: Care bucket & who pays
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [basketFundingMode, setBasketFundingMode] =
    useState<BasketFundingMode>("friends_family");
  const [selfBuyReminderOptedIn, setSelfBuyReminderOptedIn] = useState(false);

  // Step 4: Cycle & private delivery address
  const [lastPeriodStartDate, setLastPeriodStartDate] = useState("");
  const [cycleLengthDays, setCycleLengthDays] = useState("28");
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(
    DEFAULT_PHONE_COUNTRY,
  );
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [street, setStreet] = useState("");
  const [landmark, setLandmark] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");

  // Step 5: Signup to publish
  const [signupEmail, setSignupEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);

  const selectedCity = openCities.find((c) => c.slug === selectedCitySlug);
  const cityItems = selectedCity
    ? (cataloguesByCitySlug[selectedCity.slug] ?? [])
    : [];

  function saveDraftToSession(
    normalizedPhone?: string,
  ): OnboardingDraftPayload {
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    const draft: OnboardingDraftPayload = {
      name: name.trim(),
      phone:
        normalizedPhone ?? (phoneCheck.ok ? phoneCheck.e164 : phone.trim()),
      username: username.trim().toLowerCase(),
      city: selectedCity?.name ?? "",
      area: area.trim(),
      street: street.trim(),
      ...(landmark.trim() ? { landmark: landmark.trim() } : {}),
      ...(deliveryNote.trim() ? { deliveryNote: deliveryNote.trim() } : {}),
      lastPeriodStartDate,
      cycleLengthDays: Number(cycleLengthDays),
      productIds: selectedProductIds,
      basketFundingMode,
      selfBuyReminderOptedIn:
        basketFundingMode === "me" || basketFundingMode === "both"
          ? selfBuyReminderOptedIn
          : false,
    };
    try {
      sessionStorage.setItem(
        ONBOARDING_DRAFT_STORAGE_KEY,
        JSON.stringify(draft),
      );
    } catch {
      // Ignore storage errors
    }
    return draft;
  }

  async function handleIdentityNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (name.trim().length < 2) {
      setErrorMessage("Enter your name (at least 2 characters).");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(
        `/api/public/username/check?username=${encodeURIComponent(username.trim())}`,
      );
      const data = (await res.json()) as {
        available?: boolean;
        normalized?: string;
        error?: string;
      };
      if (!res.ok || !data.available) {
        setErrorMessage(data.error ?? "That username is not available.");
        return;
      }
      setUsername(data.normalized ?? username.trim().toLowerCase());
      setStep("city");
    } catch {
      setErrorMessage("Could not check username right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleCountryChange(nextCode: string) {
    setSelectedCountryCode(nextCode);
    if (nextCode === "__other__") {
      setSelectedCitySlug("__other__");
      return;
    }
    const firstCity = openCities.find((c) => c.countryCode === nextCode);
    setSelectedCitySlug(firstCity?.slug ?? "__other__");
  }

  function handleCityNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (
      selectedCountryCode === "__other__" ||
      selectedCitySlug === "__other__"
    ) {
      if (
        selectedCountryCode === "__other__" &&
        otherCountry.trim().length < 2
      ) {
        setErrorMessage("Enter your country name.");
        return;
      }
      if (otherCity.trim().length < 2) {
        setErrorMessage("Enter your city name.");
        return;
      }
      setStep("waitlist");
      return;
    }

    if (!selectedCity) {
      setErrorMessage("Choose your city.");
      return;
    }

    setSelectedProductIds([]);
    setStep("bucket");
  }

  async function handleJoinWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setBusy(true);

    const countryName =
      selectedCountryCode === "__other__"
        ? otherCountry.trim()
        : (countries.find((c) => c.code === selectedCountryCode)?.name ??
          "Nigeria");

    try {
      const res = await fetch("/api/public/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: waitlistEmail.trim(),
          countryName,
          city: otherCity.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMessage(data.error ?? "Could not join waitlist right now.");
        return;
      }
      setWaitlistDone(true);
      setStatusMessage(
        `You're on the ${otherCity.trim()} waitlist! We'll email ${waitlistEmail.trim()} as soon as we launch there.`,
      );
    } catch {
      setErrorMessage("Network error while joining waitlist.");
    } finally {
      setBusy(false);
    }
  }

  function toggleProduct(id: string) {
    setErrorMessage(null);
    setSelectedProductIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= itemsPerListCap) {
        setErrorMessage(`You can pick up to ${itemsPerListCap} items.`);
        return prev;
      }
      return [...prev, id];
    });
  }

  function handleBucketNext() {
    setErrorMessage(null);
    if (selectedProductIds.length === 0) {
      setErrorMessage("Pick at least one item for your care list.");
      return;
    }
    setStep("details");
  }

  function handleDetailsNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!lastPeriodStartDate) {
      setErrorMessage("Enter your last period start date.");
      return;
    }
    const len = Number(cycleLengthDays);
    if (!Number.isInteger(len) || len < 21 || len > 45) {
      setErrorMessage("Cycle length must be between 21 and 45 days.");
      return;
    }
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    if (!phoneCheck.ok) {
      setErrorMessage(phoneCheck.message);
      return;
    }
    if (area.trim().length < 2 || street.trim().length < 4) {
      setErrorMessage("Enter both your area and street address.");
      return;
    }

    saveDraftToSession(phoneCheck.e164);
    setStep("signup");
  }

  async function markOnboardingIntent(): Promise<boolean> {
    const res = await fetch("/api/public/onboarding/intent", {
      method: "POST",
    });
    return res.ok;
  }

  async function handleGoogleSignup() {
    setErrorMessage(null);
    setBusy(true);
    try {
      saveDraftToSession();
      const ok = await markOnboardingIntent();
      if (!ok) {
        setErrorMessage("Could not start signup. Please try again.");
        setBusy(false);
        return;
      }
      await signIn("google", { callbackUrl: "/my-list?complete=1" });
    } catch {
      setErrorMessage("Could not start Google signup.");
      setBusy(false);
    }
  }

  async function handleRequestSignupCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);

    try {
      saveDraftToSession();
      await markOnboardingIntent();

      const res = await fetch("/api/auth/email-code/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: signupEmail.trim(),
          intent: "onboarding",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        email?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setErrorMessage(data.error ?? "Could not send code.");
        return;
      }
      setSignupEmail(data.email ?? signupEmail.trim().toLowerCase());
      setCodeSent(true);
      setStatusMessage(
        `We sent a 6-digit code to ${data.email ?? signupEmail}.`,
      );
    } catch {
      setErrorMessage("Network error while sending code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifySignupCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setBusy(true);

    try {
      saveDraftToSession();
      const result = await signIn("email-code", {
        email: signupEmail,
        code: emailCode.trim(),
        redirect: false,
      });

      if (!result || result.error) {
        setErrorMessage("That 6-digit code is incorrect or expired.");
        return;
      }

      router.push("/my-list?complete=1");
      router.refresh();
    } catch {
      setErrorMessage("Could not verify code right now.");
    } finally {
      setBusy(false);
    }
  }

  const stepIndex =
    step === "identity"
      ? 1
      : step === "city" || step === "waitlist"
        ? 2
        : step === "bucket"
          ? 3
          : step === "details"
            ? 4
            : 5;

  const stepLabel =
    step === "identity"
      ? "Step 01 · Your link"
      : step === "city" || step === "waitlist"
        ? "Step 02 · Your city"
        : step === "bucket"
          ? "Step 03 · Your basket"
          : step === "details"
            ? "Step 04 · Private details"
            : "Step 05 · Publish";

  return (
    <div className={styles.stack}>
      <div className={styles.stepProgressWrap}>
        <div className={styles.stepProgressHeader}>
          <span className={styles.microLabel}>{stepLabel}</span>
          <span className={styles.stepFraction}>{stepIndex} / 5</span>
        </div>
        <div className={styles.stepTrack} aria-hidden="true">
          <div
            className={styles.stepFill}
            style={{ width: `${(stepIndex / 5) * 100}%` }}
          />
        </div>
      </div>

      {errorMessage && (
        <div role="alert" className={styles.bannerWarning}>
          {errorMessage}
        </div>
      )}
      {statusMessage && (
        <div role="status" className={styles.bannerSuccess}>
          {statusMessage}
        </div>
      )}

      {step === "identity" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Start with your name and link</h2>
          <p className={styles.hint}>
            Anyone who guesses your link can see your page. You don&apos;t need
            an account yet — build your list first, then sign up to publish it.
          </p>

          <form onSubmit={handleIdentityNext} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="guest-name" className={styles.label}>
                Your name
              </label>
              <input
                id="guest-name"
                type="text"
                required
                className={styles.input}
                placeholder="Ada"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="guest-username" className={styles.label}>
                Claim your username (3–20 lowercase letters, numbers, dots,
                underscores)
              </label>
              <div className={styles.prefixInput}>
                <span className={styles.prefix}>gumdrup.com/</span>
                <input
                  id="guest-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={20}
                  className={styles.input}
                  placeholder="ada.okonkwo"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                />
              </div>
            </div>

            <button
              type="submit"
              className={styles.primaryButton}
              disabled={busy}
            >
              {busy ? "Checking link..." : "Continue"}
            </button>
          </form>
        </section>
      )}

      {step === "city" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Where should we deliver?</h2>
          <p className={styles.hint}>
            Pick your city. If we aren&apos;t in your city yet, we&apos;ll add
            you to the waitlist.
          </p>

          <form onSubmit={handleCityNext} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="guest-country" className={styles.label}>
                Country
              </label>
              <select
                id="guest-country"
                className={styles.input}
                value={selectedCountryCode}
                onChange={(e) => handleCountryChange(e.target.value)}
              >
                {countries.map((country) => (
                  <option key={country.code} value={country.code}>
                    {country.name}
                  </option>
                ))}
                <option value="__other__">Another country</option>
              </select>
            </div>

            {selectedCountryCode === "__other__" ? (
              <>
                <div className={styles.field}>
                  <label htmlFor="guest-other-country" className={styles.label}>
                    Your country
                  </label>
                  <input
                    id="guest-other-country"
                    type="text"
                    required
                    className={styles.input}
                    placeholder="Ghana, Kenya, UK..."
                    value={otherCountry}
                    onChange={(e) => setOtherCountry(e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="guest-other-city" className={styles.label}>
                    Your city
                  </label>
                  <input
                    id="guest-other-city"
                    type="text"
                    required
                    className={styles.input}
                    placeholder="Accra, Nairobi, London..."
                    value={otherCity}
                    onChange={(e) => setOtherCity(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <>
                <div className={styles.field}>
                  <label htmlFor="guest-city" className={styles.label}>
                    City
                  </label>
                  <select
                    id="guest-city"
                    className={styles.input}
                    value={selectedCitySlug}
                    onChange={(e) => setSelectedCitySlug(e.target.value)}
                  >
                    {citiesInSelectedCountry.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__other__">Somewhere else</option>
                  </select>
                </div>

                {selectedCitySlug === "__other__" && (
                  <div className={styles.field}>
                    <label htmlFor="guest-other-city" className={styles.label}>
                      Your city
                    </label>
                    <input
                      id="guest-other-city"
                      type="text"
                      required
                      className={styles.input}
                      placeholder="Enugu, Ibadan, Kano..."
                      value={otherCity}
                      onChange={(e) => setOtherCity(e.target.value)}
                    />
                  </div>
                )}
              </>
            )}

            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setStep("identity")}
              >
                Back
              </button>
              <button type="submit" className={styles.primaryButton}>
                Continue
              </button>
            </div>
          </form>
        </section>
      )}

      {step === "waitlist" && (
        <section className={styles.card}>
          <span className={styles.badgeWarning}>City waitlist</span>
          <h2 className={styles.cardTitle}>
            We are not in {otherCity.trim()} yet
          </h2>
          <p className={styles.hint}>
            Leave your email and we&apos;ll notify you as soon as Gumdrup opens
            in {otherCity.trim()}. No share link is created yet.
          </p>

          {!waitlistDone ? (
            <form onSubmit={handleJoinWaitlist} className={styles.form}>
              <div className={styles.field}>
                <label htmlFor="waitlist-email" className={styles.label}>
                  Email address
                </label>
                <input
                  id="waitlist-email"
                  type="email"
                  required
                  className={styles.input}
                  placeholder="you@example.com"
                  value={waitlistEmail}
                  onChange={(e) => setWaitlistEmail(e.target.value)}
                />
              </div>

              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setStep("city")}
                >
                  Change city
                </button>
                <button
                  type="submit"
                  className={styles.primaryButton}
                  disabled={busy}
                >
                  {busy ? "Joining..." : "Join waitlist"}
                </button>
              </div>
            </form>
          ) : (
            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setWaitlistDone(false);
                  setStep("city");
                }}
              >
                Pick an open city instead
              </button>
            </div>
          )}
        </section>
      )}

      {step === "bucket" && selectedCity && (
        <section className={styles.card}>
          <div className={styles.listHeader}>
            <div>
              <h2 className={styles.cardTitle}>
                Build your {selectedCity.name} basket (
                {selectedProductIds.length} / {itemsPerListCap})
              </h2>
              <p className={styles.hint}>
                {basketFundingMode === "me"
                  ? "Tap the care items you want in your monthly pack."
                  : "Tap the items you want people close to you to gift."}
              </p>
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>Who pays for your basket?</span>
            <div
              className={styles.fundingGrid}
              role="radiogroup"
              aria-label="Who pays for your basket"
            >
              {(
                [
                  {
                    value: "me",
                    title: "Me",
                    desc: "Just for you. Keeps your public link private and pauses friend reminders.",
                  },
                  {
                    value: "friends_family",
                    title: "Friends / Family",
                    desc: "Share your link so loved ones can gift items from your basket.",
                  },
                  {
                    value: "both",
                    title: "Both",
                    desc: "Friends & family can gift items, and you can fill any unpaid gaps.",
                  },
                ] as const
              ).map((option) => {
                const active = basketFundingMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setBasketFundingMode(option.value);
                      if (option.value === "friends_family") {
                        setSelfBuyReminderOptedIn(false);
                      }
                    }}
                    className={`${styles.fundingOption} ${active ? styles.fundingOptionSelected : ""}`}
                  >
                    <strong className={styles.fundingTitle}>
                      {option.title}
                    </strong>
                    <span className={styles.fundingDesc}>{option.desc}</span>
                  </button>
                );
              })}
            </div>

            {(basketFundingMode === "me" || basketFundingMode === "both") && (
              <div className={styles.reminderBox}>
                <label className={styles.reminderToggle}>
                  <input
                    type="checkbox"
                    checked={selfBuyReminderOptedIn}
                    onChange={(e) =>
                      setSelfBuyReminderOptedIn(e.target.checked)
                    }
                  />
                  <span>
                    <strong>Remind me to pay before my ship date</strong>
                    <span className={styles.reminderSub}>
                      Sends one gentle email about 10 days before ship date if
                      your basket still has unpaid items. No card stored and
                      never auto-charged.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </div>

          <div className={styles.catalogueGrid}>
            {cityItems.map((item) => {
              const isSelected = selectedProductIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleProduct(item.id)}
                  className={`${styles.productCard} ${isSelected ? styles.productCardSelected : ""}`}
                  aria-pressed={isSelected}
                >
                  <div className={styles.productRow}>
                    {item.photoUrl && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={item.photoUrl}
                        alt={item.name}
                        className={styles.productThumb}
                      />
                    )}
                    <div className={styles.productBody}>
                      <strong className={styles.productName}>
                        {item.name}
                      </strong>
                      {item.description && (
                        <p className={styles.productDesc}>{item.description}</p>
                      )}
                      <span className={styles.productState}>
                        {isSelected ? "In your bucket" : "Tap to add"}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className={styles.rowActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setStep("city")}
            >
              Back
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={handleBucketNext}
            >
              Continue
            </button>
          </div>
        </section>
      )}

      {step === "details" && selectedCity && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>
            Your private cycle &amp; delivery address
          </h2>
          <p className={styles.hint}>
            These stay strictly private. Givers see only your ship date and your
            neighbourhood zone — never your street address, phone, or period
            dates.
          </p>

          <form onSubmit={handleDetailsNext} className={styles.form}>
            <div className={styles.grid}>
              <div className={styles.field}>
                <label htmlFor="guest-period" className={styles.label}>
                  Last period start date
                </label>
                <input
                  id="guest-period"
                  type="date"
                  required
                  className={styles.input}
                  value={lastPeriodStartDate}
                  onChange={(e) => setLastPeriodStartDate(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="guest-cycle" className={styles.label}>
                  Usual cycle length (days)
                </label>
                <input
                  id="guest-cycle"
                  type="number"
                  min={21}
                  max={45}
                  required
                  className={styles.input}
                  value={cycleLengthDays}
                  onChange={(e) => setCycleLengthDays(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="guest-phone" className={styles.label}>
                  Phone number (private)
                </label>
                <PhoneInput
                  id="guest-phone"
                  required
                  countryCode={phoneCountry}
                  onCountryChange={setPhoneCountry}
                  value={phone}
                  onChange={setPhone}
                />
                <span className={styles.fieldHint}>
                  Used only to coordinate delivery of your care package — shared
                  solely with your assigned dispatcher until delivery, never
                  shown to givers. You can delete your data anytime from
                  History.
                </span>
              </div>

              <div className={styles.field}>
                <label htmlFor="guest-area" className={styles.label}>
                  Area / neighbourhood in {selectedCity.name}
                </label>
                <input
                  id="guest-area"
                  type="text"
                  required
                  className={styles.input}
                  placeholder="Wuse II, Lekki, New GRA..."
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="guest-street" className={styles.label}>
                Street address (private)
              </label>
              <input
                id="guest-street"
                type="text"
                required
                className={styles.input}
                placeholder="House number and street name"
                value={street}
                onChange={(e) => setStreet(e.target.value)}
              />
            </div>

            <div className={styles.grid}>
              <div className={styles.field}>
                <label htmlFor="guest-landmark" className={styles.label}>
                  Nearest landmark (optional)
                </label>
                <input
                  id="guest-landmark"
                  type="text"
                  className={styles.input}
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="guest-note" className={styles.label}>
                  Delivery note (optional)
                </label>
                <input
                  id="guest-note"
                  type="text"
                  className={styles.input}
                  value={deliveryNote}
                  onChange={(e) => setDeliveryNote(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setStep("bucket")}
              >
                Back
              </button>
              <button type="submit" className={styles.primaryButton}>
                Continue to publish
              </button>
            </div>
          </form>
        </section>
      )}

      {step === "signup" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>
            {basketFundingMode === "me"
              ? "Sign up to save your private basket"
              : `Sign up to publish gumdrup.com/${username}`}
          </h2>
          <p className={styles.hint}>
            {basketFundingMode === "me"
              ? "Everything is set — sign up below to save your private basket and schedule."
              : "Everything is set — sign up below to save your list and share your link."}
          </p>

          <dl className={styles.summaryStrip}>
            <div className={styles.summaryCell}>
              <dt className={styles.metaLabel}>Your link</dt>
              <dd className={styles.summaryVal}>gumdrup.com/{username}</dd>
            </div>
            <div className={styles.summaryCell}>
              <dt className={styles.metaLabel}>Basket</dt>
              <dd className={styles.summaryVal}>
                {selectedProductIds.length} item
                {selectedProductIds.length === 1 ? "" : "s"} ·{" "}
                {selectedCity?.name}
              </dd>
            </div>
            <div className={styles.summaryCell}>
              <dt className={styles.metaLabel}>Who pays</dt>
              <dd className={styles.summaryVal}>
                {basketFundingMode === "me"
                  ? "Me (private)"
                  : basketFundingMode === "both"
                    ? "Both"
                    : "Friends / Family"}
              </dd>
            </div>
          </dl>

          <div className={styles.rowActions}>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={busy}
              onClick={handleGoogleSignup}
            >
              <GoogleLogo />
              <span>{busy ? "Opening Google..." : "Continue with Google"}</span>
            </button>
          </div>

          {!codeSent ? (
            <form onSubmit={handleRequestSignupCode} className={styles.form}>
              <div className={styles.field}>
                <label htmlFor="signup-email" className={styles.label}>
                  Or sign up with an email code
                </label>
                <input
                  id="signup-email"
                  type="email"
                  required
                  className={styles.input}
                  placeholder="you@example.com"
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                />
              </div>

              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setStep("details")}
                >
                  Back
                </button>
                <button
                  type="submit"
                  className={styles.secondaryButton}
                  disabled={busy}
                >
                  {busy ? "Sending code..." : "Send 6-digit code"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleVerifySignupCode} className={styles.form}>
              <div className={styles.field}>
                <label htmlFor="signup-code" className={styles.label}>
                  6-digit code sent to {signupEmail}
                </label>
                <input
                  id="signup-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  className={styles.input}
                  placeholder="123456"
                  value={emailCode}
                  onChange={(e) =>
                    setEmailCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
              </div>

              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setCodeSent(false)}
                >
                  Change email
                </button>
                <button
                  type="submit"
                  className={styles.primaryButton}
                  disabled={busy || emailCode.length !== 6}
                >
                  {busy ? "Publishing..." : "Verify & publish list"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
