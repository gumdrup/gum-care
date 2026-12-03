"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import type { CountryCode } from "libphonenumber-js";
import { GoogleLogo } from "@/components/GoogleLogo";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import { PhoneInput } from "@/components/PhoneInput";
import { RequestStoreBox } from "@/components/RequestStoreBox";
import type { BasketFundingMode } from "@/lib/db/collections";
import type { OpenCityOption } from "@/lib/location/cities";
import type { ResolvedPlace } from "@/lib/location/places";
import {
  DEFAULT_PHONE_COUNTRY,
  parseAndValidatePhone,
} from "@/lib/phone/validate";
import type { OnboardingDraftPayload } from "@/lib/profile/action-handlers";
import {
  analyzeBasketStores,
  splitSelectionIntoBaskets,
} from "@/lib/stores/basket";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import type { OwnerCatalogueItem } from "./BasketItemGrid";
import { BasketSplitNotice } from "./BasketSplitNotice";
import { SelectedItemsList } from "./SelectedItemsList";
import { groupNearbyStores, StoreBasketBrowser } from "./StoreBasketBrowser";
import styles from "./my-list.module.css";

export const ONBOARDING_DRAFT_STORAGE_KEY = "gumdrup-onboarding-draft";
export type { OwnerCatalogueItem };

interface GuestOnboardingFlowProps {
  openCities: OpenCityOption[];
  cataloguesByCitySlug: Record<string, OwnerCatalogueItem[]>;
  itemsPerListCap: number;
  /** Each store she picks from becomes a basket after sign-up, up to this many. */
  maxBasketsPerCycle?: number;
  discoveryRadiusKm?: number;
  initialNotice?: string;
}

type Step = "identity" | "location" | "bucket" | "cycle" | "details" | "signup";

export function GuestOnboardingFlow({
  cataloguesByCitySlug,
  itemsPerListCap,
  maxBasketsPerCycle = 4,
  discoveryRadiusKm = 5,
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

  // Step 2: Single Location Autocomplete + nearby partner stores
  const [selectedLocation, setSelectedLocation] =
    useState<ResolvedPlace | null>(null);
  const [nearbyStores, setNearbyStores] = useState<NearbyPartnerStoreDto[]>([]);
  const [knownStoreItems, setKnownStoreItems] = useState<
    Record<string, OwnerCatalogueItem>
  >({});
  const [onboardingStoreQuery, setOnboardingStoreQuery] = useState("");
  const [activeRadiusKm, setActiveRadiusKm] = useState(discoveryRadiusKm);
  const [loadingNearby, setLoadingNearby] = useState(false);

  // Step 3: Care basket & who pays
  const [selectedMap, setSelectedMap] = useState<Record<string, string | null>>(
    {},
  );
  const [quantityMap, setQuantityMap] = useState<Record<string, number>>({});
  const selectedProductIds = Object.keys(selectedMap);
  const [basketFundingMode, setBasketFundingMode] =
    useState<BasketFundingMode>("friends_family");
  const [selfBuyReminderOptedIn, setSelfBuyReminderOptedIn] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [modalInitialStoreId, setModalInitialStoreId] = useState<string | null>(
    null,
  );
  const [draftSelectedMap, setDraftSelectedMap] = useState<
    Record<string, string | null>
  >({});
  const [draftQuantityMap, setDraftQuantityMap] = useState<
    Record<string, number>
  >({});
  const [modalError, setModalError] = useState<string | null>(null);

  // Step 4: Restock day & interval
  const [restockDate, setRestockDate] = useState("");
  const [restockIntervalCycles, setRestockIntervalCycles] = useState<1 | 2>(
    1,
  );

  // Step 5: Private phone & optional delivery note
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(
    DEFAULT_PHONE_COUNTRY,
  );
  const [phone, setPhone] = useState("");
  const [landmark, setLandmark] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");

  // Step 6: Signup to publish
  const [signupEmail, setSignupEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);

  const fallbackCityItems = useMemo(() => {
    if (!selectedLocation) return [];
    return cataloguesByCitySlug[selectedLocation.citySlug] ?? [];
  }, [cataloguesByCitySlug, selectedLocation]);

  const itemById = useMemo(() => {
    const map = new Map<string, OwnerCatalogueItem>();
    for (const item of fallbackCityItems) map.set(item.id, item);
    for (const item of Object.values(knownStoreItems)) map.set(item.id, item);
    return map;
  }, [fallbackCityItems, knownStoreItems]);

  const itemStoreById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const item of Object.values(knownStoreItems)) {
      map.set(item.id, item.storeId ?? null);
    }
    return map;
  }, [knownStoreItems]);

  const savedStoreByProduct = useMemo(() => {
    const record: Record<string, string | null> = {};
    for (const item of Object.values(knownStoreItems)) {
      record[item.id] = item.storeId ?? null;
    }
    return record;
  }, [knownStoreItems]);

  const onboardingStoreGroups = useMemo(
    () => groupNearbyStores(nearbyStores, selectedMap, itemStoreById),
    [nearbyStores, selectedMap, itemStoreById],
  );

  const filteredOnboardingStores = useMemo(() => {
    const q = onboardingStoreQuery.trim().toLowerCase();
    if (!q) return onboardingStoreGroups;
    return onboardingStoreGroups.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        (s.area?.toLowerCase().includes(q) ?? false),
    );
  }, [onboardingStoreGroups, onboardingStoreQuery]);

  const hasAvailableItems =
    onboardingStoreGroups.length > 0 || fallbackCityItems.length > 0;

  const selectedCatalogueItems = useMemo<OwnerCatalogueItem[]>(() => {
    const items: OwnerCatalogueItem[] = [];
    for (const productId of selectedProductIds) {
      const found = itemById.get(productId);
      if (found) {
        items.push(found);
      }
    }
    return items;
  }, [itemById, selectedProductIds]);

  const basketStoreAnalysis = useMemo(() => {
    const entries = selectedProductIds.map((productId) => ({
      storeId: itemById.get(productId)?.storeId ?? null,
    }));
    return analyzeBasketStores(entries);
  }, [itemById, selectedProductIds]);

  // The baskets sign-up will create (same split the server uses).
  const basketSplit = useMemo(
    () =>
      splitSelectionIntoBaskets(selectedCatalogueItems, maxBasketsPerCycle)
        .baskets,
    [selectedCatalogueItems, maxBasketsPerCycle],
  );

  const draftSelectedIds = Object.keys(draftSelectedMap);

  useEffect(() => {
    if (!addModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAddModalOpen(false);
        setModalError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [addModalOpen]);

  function openOnboardingStoreModal(initialStoreId: string | null = null) {
    setErrorMessage(null);
    setModalError(null);
    setDraftSelectedMap({ ...selectedMap });
    setDraftQuantityMap({ ...quantityMap });
    setModalInitialStoreId(initialStoreId);
    setAddModalOpen(true);
  }

  function closeOnboardingStoreModal() {
    setAddModalOpen(false);
    setModalError(null);
  }

  function handleSaveOnboardingModal() {
    setSelectedMap({ ...draftSelectedMap });
    setQuantityMap({ ...draftQuantityMap });
    setErrorMessage(null);
    setModalError(null);
    setAddModalOpen(false);
  }

  async function handleLocationSelect(place: ResolvedPlace | null) {
    setSelectedLocation(place);
    setErrorMessage(null);
    setStatusMessage(null);
    if (!place) {
      setNearbyStores([]);
      setKnownStoreItems({});
      setOnboardingStoreQuery("");
      return;
    }

    setLoadingNearby(true);
    try {
      const res = await fetch(
        `/api/stores/nearby?lat=${encodeURIComponent(String(place.lat))}&lng=${encodeURIComponent(String(place.lng))}`,
      );
      if (!res.ok) {
        setNearbyStores([]);
        setKnownStoreItems({});
        return;
      }
      const data = (await res.json()) as {
        radiusKm?: number;
        stores?: NearbyPartnerStoreDto[];
      };
      setActiveRadiusKm(data.radiusKm ?? discoveryRadiusKm);
      setNearbyStores(data.stores ?? []);
      setKnownStoreItems({});
      setOnboardingStoreQuery("");
    } catch {
      setNearbyStores([]);
      setKnownStoreItems({});
    } finally {
      setLoadingNearby(false);
    }
  }

  function saveDraftToSession(
    normalizedPhone?: string,
  ): OnboardingDraftPayload {
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    const draft: OnboardingDraftPayload = {
      name: name.trim(),
      phone:
        normalizedPhone ?? (phoneCheck.ok ? phoneCheck.e164 : phone.trim()),
      username: username.trim().toLowerCase(),
      city: selectedLocation?.city ?? "",
      area: selectedLocation?.area ?? "",
      street: selectedLocation?.formattedAddress ?? "",
      location: selectedLocation
        ? {
            formattedAddress: selectedLocation.formattedAddress,
            area: selectedLocation.area,
            city: selectedLocation.city,
            citySlug: selectedLocation.citySlug,
            countryCode: selectedLocation.countryCode,
            lat: selectedLocation.lat,
            lng: selectedLocation.lng,
          }
        : null,
      ...(landmark.trim() ? { landmark: landmark.trim() } : {}),
      ...(deliveryNote.trim() ? { deliveryNote: deliveryNote.trim() } : {}),
      restockDate,
      restockIntervalCycles,
      productIds: selectedProductIds,
      wishlistItems: Object.entries(selectedMap).map(([productId, brandId]) => {
        const meta = itemById.get(productId);
        return {
          productId,
          quantity: quantityMap[productId] ?? 1,
          brandId,
          storeId: meta?.storeId ?? null,
          storeName: meta?.storeName ?? null,
        };
      }),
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
      setStep("location");
    } catch {
      setErrorMessage("Could not check username right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleLocationNext() {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!selectedLocation) {
      setErrorMessage(
        "Select your location from the suggestions so we can show partner stores around you.",
      );
      return;
    }

    setSelectedMap({});
    setQuantityMap({});
    setStep("bucket");
  }

  function handleBucketNext() {
    setErrorMessage(null);
    if (hasAvailableItems && selectedProductIds.length === 0) {
      setErrorMessage("Pick at least one item for your care basket.");
      return;
    }
    setStep("cycle");
  }

  function handleCycleNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!restockDate) {
      setErrorMessage("Pick your restock day.");
      return;
    }

    setStep("details");
  }

  function handleDetailsNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!selectedLocation) {
      setErrorMessage("Select your location first.");
      setStep("location");
      return;
    }
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    if (!phoneCheck.ok) {
      setErrorMessage(phoneCheck.message);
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
      : step === "location"
        ? 2
        : step === "bucket"
          ? 3
          : step === "cycle"
            ? 4
            : step === "details"
              ? 5
              : 6;

  const stepLabel =
    step === "identity"
      ? "Step 01 · Your link"
      : step === "location"
        ? "Step 02 · Your location"
        : step === "bucket"
          ? "Step 03 · Your basket"
          : step === "cycle"
            ? "Step 04 · Your restock day"
            : step === "details"
              ? "Step 05 · Private details"
              : "Step 06 · Publish";

  return (
    <div className={styles.stack}>
      <div className={styles.stepProgressWrap}>
        <div className={styles.stepProgressHeader}>
          <span className={styles.microLabel}>{stepLabel}</span>
          <span className={styles.stepFraction}>{stepIndex} / 6</span>
        </div>
        <div className={styles.stepTrack} aria-hidden="true">
          <div
            className={styles.stepFill}
            style={{ width: `${(stepIndex / 6) * 100}%` }}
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
          <h2 className={styles.cardTitle}>
            What&apos;s your name and preferred link
          </h2>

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

      {step === "location" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>
            Enter your address to see partner beauty stores around you
          </h2>
          <div className={styles.form}>
            <LocationAutocomplete
              label="Your street, estate, or neighbourhood"
              value={selectedLocation}
              onSelect={handleLocationSelect}
              placeholder="No 10 Williams Street, Lekki Phase 1, Lagos"
            />

            {selectedLocation && (
              <div className={styles.nearbySection}>
                <div className={styles.nearbyHeadingRow}>
                  <span className={styles.label}>
                    Partner beauty stores around {selectedLocation.area}
                  </span>
                </div>

                {loadingNearby && (
                  <div
                    className={styles.nearbyLoadingBox}
                    role="status"
                    aria-live="polite"
                  >
                    <span className={styles.nearbySpinner} aria-hidden="true" />
                    <span>
                      Finding partner beauty stores around {selectedLocation.area}…
                    </span>
                  </div>
                )}

                {!loadingNearby && nearbyStores.length > 0 && (
                  <div
                    className={`${styles.nearbyList} ${styles.scrollableStoreList}`}
                    // Cards aren't focusable, so the scroll area is, for keyboard users.
                    tabIndex={0}
                    role="region"
                    aria-label={`${nearbyStores.length} partner beauty ${nearbyStores.length === 1 ? "store" : "stores"} around ${selectedLocation.area}`}
                  >
                    {nearbyStores.map((store) => (
                      <div key={store.id} className={styles.nearbyStoreCard}>
                        <div className={styles.nearbyStoreInfo}>
                          <span className={styles.nearbyStoreName}>
                            {store.displayName}
                          </span>
                          <span className={styles.nearbyStoreMeta}>
                            {store.hideDistance
                              ? store.acceptsWalkIns === false
                                ? store.nationwide
                                  ? "Delivery only · Delivers nationwide"
                                  : "Delivery only"
                                : store.nationwide
                                  ? "Delivers nationwide"
                                  : store.cityState || store.city
                              : store.acceptsWalkIns === false
                                ? store.nationwide
                                  ? `Delivery only · ${store.city} · Delivers nationwide`
                                  : `Delivery only · ${store.city}`
                                : store.nationwide
                                  ? `${store.area}, ${store.city} · Delivers nationwide`
                                  : `${store.area}, ${store.city}`}
                          </span>
                        </div>
                        <span className={styles.distanceTag}>
                          {store.hideDistance
                            ? store.cityState || store.city
                            : `${store.distanceKm.toFixed(1)} km`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {!loadingNearby && nearbyStores.length === 0 && (
                  <p className={styles.hint}>
                    No active partner beauty stores within {activeRadiusKm} km of{" "}
                    {selectedLocation.area} yet. You can still request your
                    favourite beauty store below and reserve your Gumdrup link.
                  </p>
                )}
              </div>
            )}

            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setStep("identity")}
              >
                Back
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={!selectedLocation || loadingNearby}
                onClick={handleLocationNext}
              >
                {loadingNearby ? "Finding stores…" : "Continue to basket"}
              </button>
            </div>

            {selectedLocation && (
              <RequestStoreBox
                defaultArea={selectedLocation?.area ?? ""}
                defaultCity={selectedLocation?.city ?? ""}
                lat={selectedLocation?.lat ?? null}
                lng={selectedLocation?.lng ?? null}
                hasNearbyStores={!selectedLocation || nearbyStores.length > 0}
              />
            )}
          </div>
        </section>
      )}

      {step === "bucket" && selectedLocation && (
        <section className={styles.card}>
          <div className={styles.listHeader}>
            <div>
              <h2 className={styles.cardTitle}>
                Build your care basket ({selectedProductIds.length} /{" "}
                {itemsPerListCap})
              </h2>
              <p className={styles.hint}>
                {selectedCatalogueItems.length > 0
                  ? "Items in your basket so far. Adjust quantities, remove items, or add more from nearby beauty stores."
                  : basketFundingMode === "me"
                    ? `Pick a beauty store around ${selectedLocation.area} to choose the products you want to set aside.`
                    : `Pick a beauty store around ${selectedLocation.area} to choose products friends and family can cover for you.`}
              </p>
            </div>
            {selectedCatalogueItems.length > 0 && hasAvailableItems && (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => openOnboardingStoreModal(null)}
              >
                Add more
              </button>
            )}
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
                    desc: "Private basket — only you fund it.",
                  },
                  {
                    value: "friends_family",
                    title: "Friends / Family",
                    desc: "Share your link for loved ones to gift.",
                  },
                  {
                    value: "both",
                    title: "Both",
                    desc: "Loved ones gift, and you can top up gaps.",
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
                    <strong>Remind me before my restock day</strong>
                    <span className={styles.reminderSub}>
                      One gentle email if items remain uncovered. Never
                      auto-charged.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </div>

          {selectedCatalogueItems.length > 0 ? (
            <div className={styles.storeBrowserWrap}>
              {basketStoreAnalysis.isMultiStore && (
                <BasketSplitNotice
                  items={selectedCatalogueItems}
                  maxBaskets={maxBasketsPerCycle}
                  showList={false}
                />
              )}

              <SelectedItemsList
                items={selectedCatalogueItems}
                selectedMap={selectedMap}
                quantityMap={quantityMap}
                maxBaskets={maxBasketsPerCycle}
                onRemove={(productId) => {
                  setErrorMessage(null);
                  setSelectedMap((prev) => {
                    const next = { ...prev };
                    delete next[productId];
                    return next;
                  });
                  setQuantityMap((prev) => {
                    const next = { ...prev };
                    delete next[productId];
                    return next;
                  });
                }}
                onQuantityChange={(productId, nextQty) => {
                  setErrorMessage(null);
                  setQuantityMap((prev) => ({ ...prev, [productId]: nextQty }));
                }}
              />
            </div>
          ) : onboardingStoreGroups.length > 0 ? (
            <div className={styles.storeBrowserWrap}>
              <p className={styles.storeDirectoryHint}>
                Choose a store to pick items. Each store you pick from becomes
                its own basket (up to {maxBasketsPerCycle}).
              </p>
              {onboardingStoreGroups.length > 4 && (
                <div className={styles.catalogueSearchWrap}>
                  <input
                    type="search"
                    className={styles.catalogueSearchInput}
                    placeholder="Search stores by name or area…"
                    aria-label="Search nearby partner stores"
                    value={onboardingStoreQuery}
                    onChange={(e) => setOnboardingStoreQuery(e.target.value)}
                  />
                  {onboardingStoreQuery && (
                    <button
                      type="button"
                      className={styles.catalogueSearchClear}
                      aria-label="Clear store search"
                      onClick={() => setOnboardingStoreQuery("")}
                    >
                      ×
                    </button>
                  )}
                </div>
              )}
              <div
                className={`${styles.storeDirectoryGrid} ${styles.scrollableStoreList}`}
              >
                {filteredOnboardingStores.length === 0 ? (
                  <p className={styles.hint}>
                    No nearby stores match &ldquo;{onboardingStoreQuery.trim()}&rdquo;.
                  </p>
                ) : (
                  filteredOnboardingStores.map((store) => {
                    const metaParts = [
                      store.area,
                      typeof store.distanceKm === "number"
                        ? `${store.distanceKm.toFixed(1)} km`
                        : null,
                      `${store.productCount} ${store.productCount === 1 ? "item" : "items"}`,
                    ].filter(Boolean);

                    return (
                      <button
                        key={store.id}
                        type="button"
                        className={styles.storeDirCard}
                        onClick={() => openOnboardingStoreModal(store.id)}
                      >
                        <div className={styles.storeDirMain}>
                          <strong className={styles.storeDirName}>
                            {store.displayName}
                          </strong>
                          <span className={styles.storeDirMeta}>
                            {metaParts.join(" · ")}
                          </span>
                        </div>
                        <div className={styles.storeDirRight}>
                          <span
                            className={styles.storeDirChevron}
                            aria-hidden="true"
                          >
                            →
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : fallbackCityItems.length > 0 ? (
            <div className={styles.basketEmptyState}>
              <p className={styles.hint}>
                Tap below to pick care items available in{" "}
                {selectedLocation.city}.
              </p>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => openOnboardingStoreModal(null)}
              >
                Add items
              </button>
            </div>
          ) : (
            <p className={styles.hint}>
              Partner beauty stores around {selectedLocation.area} are still
              adding products. You can finish setting up your link now and add
              items anytime from My Basket.
            </p>
          )}

          <div className={styles.rowActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setStep("location")}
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

      {addModalOpen &&
        typeof document !== "undefined" &&
        selectedLocation &&
        createPortal(
          <div
            className={styles.basketModal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="onboarding-add-items-title"
          >
            <header className={styles.basketModalHeader}>
              <div className={styles.basketModalHeaderInner}>
                <div className={styles.basketModalTitleWrap}>
                  <h2
                    id="onboarding-add-items-title"
                    className={styles.basketModalTitle}
                  >
                    Add items
                  </h2>
                  <span className={styles.basketModalMeta}>
                    {draftSelectedIds.length} / {itemsPerListCap} selected
                    {onboardingStoreGroups.length > 0
                      ? ` · Partner beauty stores around ${selectedLocation.area}`
                      : ` · ${selectedLocation.city}`}
                  </span>
                </div>
                <button
                  type="button"
                  className={styles.basketModalCloseBtn}
                  onClick={closeOnboardingStoreModal}
                  aria-label="Close add items"
                >
                  ×
                </button>
              </div>
            </header>

            <div className={styles.basketModalBody}>
              <div className={styles.basketModalBodyInner}>
                {modalError && (
                  <div role="alert" className={styles.bannerWarning}>
                    {modalError}
                  </div>
                )}

                <div className={styles.card}>
                  <StoreBasketBrowser
                    key={`${selectedLocation.formattedAddress}-${modalInitialStoreId ?? "all"}`}
                    fallbackCatalogue={fallbackCityItems}
                    nearbyStores={nearbyStores}
                    savedStoreByProduct={savedStoreByProduct}
                    cityName={selectedLocation.city}
                    selectedMap={draftSelectedMap}
                    quantityMap={draftQuantityMap}
                    maxItems={itemsPerListCap}
                    initialStoreId={modalInitialStoreId}
                    maxStores={maxBasketsPerCycle}
                    toastAboveFooter
                    onItemsLoaded={(loaded) => {
                      setKnownStoreItems((prev) => {
                        const next = { ...prev };
                        for (const item of loaded) next[item.id] = item;
                        return next;
                      });
                    }}
                    onChange={(nextMap) => {
                      setModalError(null);
                      setDraftSelectedMap(nextMap);
                      setDraftQuantityMap((prev) => {
                        const nextQty: Record<string, number> = {};
                        for (const id of Object.keys(nextMap)) {
                          nextQty[id] = prev[id] ?? 1;
                        }
                        return nextQty;
                      });
                    }}
                    onQuantityChange={(productId, nextQty) => {
                      setModalError(null);
                      setDraftQuantityMap((prev) => ({
                        ...prev,
                        [productId]: nextQty,
                      }));
                    }}
                    onLimitError={(msg) => setModalError(msg)}
                    emptyState={
                      <p className={styles.hint}>
                        Partner beauty stores around {selectedLocation.area} are
                        still adding products.
                      </p>
                    }
                  />
                </div>
              </div>
            </div>

            <footer className={styles.basketModalFooter}>
              <div className={styles.basketModalFooterInner}>
                <span className={styles.basketModalFooterCount}>
                  {draftSelectedIds.length} / {itemsPerListCap} item
                  {draftSelectedIds.length === 1 ? "" : "s"} in basket
                </span>
                <button
                  type="button"
                  className={`${styles.primaryButton} ${styles.basketModalSaveBtn}`}
                  onClick={handleSaveOnboardingModal}
                >
                  Save basket
                </button>
              </div>
            </footer>
          </div>,
          document.body,
        )}

      {step === "cycle" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Your restock day</h2>
          <p className={styles.hint}>
            Pick the day you like to restock. It repeats each month, and you can
            set a monthly goal anytime after publishing.
          </p>

          <form onSubmit={handleCycleNext} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="guest-restock" className={styles.label}>
                Restock day
              </label>
              <input
                id="guest-restock"
                type="date"
                required
                className={styles.input}
                value={restockDate}
                onChange={(e) => setRestockDate(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <span className={styles.label}>How often do you restock?</span>
              <div
                className={`${styles.fundingGrid} ${styles.twoOptionGrid}`}
                role="radiogroup"
                aria-label="Restock frequency"
              >
                {(
                  [
                    {
                      value: 1,
                      title: "Every month",
                      desc: "On your restock day each month.",
                    },
                    {
                      value: 2,
                      title: "Every 2 months",
                      desc: "Stock up every other month.",
                    },
                  ] as const
                ).map((opt) => {
                  const active = restockIntervalCycles === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setRestockIntervalCycles(opt.value)}
                      className={`${styles.fundingOption} ${
                        active ? styles.fundingOptionSelected : ""
                      }`}
                    >
                      <strong className={styles.fundingTitle}>
                        {opt.title}
                      </strong>
                      <span className={styles.fundingDesc}>{opt.desc}</span>
                    </button>
                  );
                })}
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
                Continue
              </button>
            </div>
          </form>
        </section>
      )}

      {step === "details" && selectedLocation && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Your details</h2>

          <div className={styles.locationSummaryBar}>
            <span>
              <strong>Location:</strong> {selectedLocation.formattedAddress}
            </span>
            <button
              type="button"
              className={styles.removeBrandBtn}
              onClick={() => setStep("location")}
            >
              Change
            </button>
          </div>

          <form onSubmit={handleDetailsNext} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="guest-phone" className={styles.label}>
                Phone number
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
                Used only to coordinate delivery (if booked)
              </span>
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
                  placeholder="Call on arrival"
                  value={deliveryNote}
                  onChange={(e) => setDeliveryNote(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setStep("cycle")}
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
              ? "Everything is set — Sign up to save your basket."
              : "Everything is set — Sign up to save your list."}
          </p>

          <dl className={styles.summaryStrip}>
            <div className={styles.summaryCell}>
              <dt className={styles.summaryLabel}>Link</dt>
              <dd className={styles.summaryVal}>gumdrup.com/{username}</dd>
            </div>
            <div className={styles.summaryCell}>
              <dt className={styles.summaryLabel}>
                {basketSplit.length > 1 ? "Baskets" : "Basket"}
              </dt>
              <dd className={styles.summaryVal}>
                {basketSplit.length > 0 ? (
                  <ul className={styles.summaryBaskets}>
                    {basketSplit.map((basket) => (
                      <li key={basket.storeId}>
                        {basket.storeName}{" "}
                        <span className={styles.summaryMuted}>
                          · {basket.items.length}{" "}
                          {basket.items.length === 1 ? "item" : "items"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    {selectedProductIds.length}{" "}
                    {selectedProductIds.length === 1 ? "item" : "items"}
                    <span className={styles.summaryMuted}>
                      {" "}
                      · {selectedLocation?.area ?? selectedLocation?.city}
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className={styles.summaryCell}>
              <dt className={styles.summaryLabel}>Who pays</dt>
              <dd className={styles.summaryVal}>
                {basketFundingMode === "me"
                  ? "Me (private)"
                  : basketFundingMode === "both"
                    ? "Me and friends / family"
                    : "Friends / family"}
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
                  className={
                    signupEmail.trim().length < 1
                      ? styles.secondaryButton
                      : styles.primaryButton
                  }
                  disabled={busy || signupEmail.trim().length === 0}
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
