"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CountryCode } from "libphonenumber-js";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import { PhoneInput } from "@/components/PhoneInput";
import { RequestStoreBox } from "@/components/RequestStoreBox";
import type { BasketFundingMode } from "@/lib/db/collections";
import type { OpenCityOption } from "@/lib/location/cities";
import type { ResolvedPlace } from "@/lib/location/places";
import {
  DEFAULT_PHONE_COUNTRY,
  parseAndValidatePhone,
  toNationalInputValue,
} from "@/lib/phone/validate";
import type { OnboardingDraftPayload } from "@/lib/profile/action-handlers";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import type {
  OwnerHistoryView,
  SelfBuyCheckoutView,
} from "@/lib/records/service";
import { analyzeBasketStores } from "@/lib/stores/basket";
import type { StoreProductDto } from "@/lib/stores/products";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import type {
  CarePassSummaryDto,
  RecipientActiveRequestDto,
} from "@/lib/care-pass/service";
import type { PersonalShopperSummaryDto } from "@/lib/personal-shopper/service";
import { SelfBuyClient } from "@/app/self-buy/SelfBuyClient";
import {
  BasketItemGrid,
  type OwnerCatalogueItem,
} from "./BasketItemGrid";
import { CarePassPanel } from "./CarePassPanel";
import { ONBOARDING_DRAFT_STORAGE_KEY } from "./GuestOnboardingFlow";
import { HistoryClient } from "./history/HistoryClient";
import {
  OwnerWorkspaceShell,
  type ListSectionKey,
} from "./OwnerWorkspaceShell";
import {
  claimUsernameAction,
  completeOnboardingAction,
  saveAccountAction,
  saveBasketFundingAction,
  saveCityAddressAction,
  saveCycleAction,
  saveWishlistAction,
} from "./actions";
import styles from "./my-list.module.css";

export type { ListSectionKey };

const LIST_SECTIONS: Array<{
  key: ListSectionKey;
  label: string;
  subtitle: string;
}> = [
  {
    key: "basket",
    label: "My Basket",
    subtitle: "Pick the care items you want on your list.",
  },
  {
    key: "pass",
    label: "Care Pass",
    subtitle:
      "Redeem your Care Credits at any participating partner store with a single-use 4-digit PIN.",
  },
  {
    key: "details",
    label: "Details",
    subtitle: "Your name, private phone number, and optional page header image.",
  },
  {
    key: "link",
    label: "My Link",
    subtitle: "Claim, copy, or update your shareable Gumdrup link.",
  },
  {
    key: "cycle",
    label: "Cycle",
    subtitle: "Private cycle dates used to set your gifting cutoff date.",
  },
  {
    key: "delivery",
    label: "Location & Stores",
    subtitle: "Your location, partner stores near you, and private delivery notes.",
  },
  {
    key: "history",
    label: "Past Baskets & Notes",
    subtitle:
      "Your funded cycles newest first — who showed up for you, their kind notes, your Top Carer, and privacy controls.",
  },
  {
    key: "self-buy",
    label: "Set aside for myself",
    subtitle:
      "Got extra cash or a stipend? Pre-fund items into your Care Credits ahead of your cycle so they're safely waiting when you head to the store.",
  },
];

interface MyListWorkspaceProps {
  userEmail: string;
  isAdmin: boolean;
  signOutAction: () => Promise<void>;
  initialSection?: ListSectionKey;
  initialProfile: ProfileSummaryForOwner;
  initialCarePass: CarePassSummaryDto;
  initialActiveRedemption: RecipientActiveRequestDto | null;
  initialPersonalShopper: PersonalShopperSummaryDto;
  initialHistory: OwnerHistoryView;
  initialSelfBuyView: SelfBuyCheckoutView | null;
  openCities: OpenCityOption[];
  initialCityCatalogue: OwnerCatalogueItem[];
  initialNearbyStores?: NearbyPartnerStoreDto[];
  initialStoreProducts?: OwnerCatalogueItem[];
  discoveryRadiusKm?: number;
  itemsPerListCap: number;
  headerImageMaxSizeBytes: number;
  usernameChangeLimitDays: number;
}

export function MyListWorkspace({
  userEmail,
  isAdmin,
  signOutAction,
  initialSection = "basket",
  initialProfile,
  initialCarePass,
  initialActiveRedemption,
  initialPersonalShopper,
  initialHistory,
  initialSelfBuyView,
  initialCityCatalogue,
  initialNearbyStores = [],
  initialStoreProducts = [],
  discoveryRadiusKm = 30,
  itemsPerListCap,
  headerImageMaxSizeBytes,
  usernameChangeLimitDays,
}: MyListWorkspaceProps) {
  const router = useRouter();
  const [activeSection, setActiveSection] =
    useState<ListSectionKey>(initialSection);
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [isPending, startTransition] = useTransition();

  // Section 1: Account & username
  const [name, setName] = useState(initialProfile.name);
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(
    DEFAULT_PHONE_COUNTRY,
  );
  const [phone, setPhone] = useState(() =>
    toNationalInputValue(initialProfile.phone, DEFAULT_PHONE_COUNTRY),
  );
  const [username, setUsername] = useState(initialProfile.username ?? "");

  // Section 2: Cycle
  const [lastPeriodStartDate, setLastPeriodStartDate] = useState(
    initialProfile.lastPeriodStartDate ?? "",
  );
  const [cycleLengthDays, setCycleLengthDays] = useState(
    String(initialProfile.cycleLengthDays ?? 28),
  );

  // Section 3: Location autocomplete & nearby partner stores
  const [selectedLocation, setSelectedLocation] = useState<ResolvedPlace | null>(
    () =>
      initialProfile.location
        ? {
            placeId: "saved",
            formattedAddress: initialProfile.location.formattedAddress,
            area: initialProfile.location.area,
            city: initialProfile.location.city,
            citySlug: initialProfile.location.citySlug,
            countryCode: initialProfile.location.countryCode,
            lat: initialProfile.location.lat,
            lng: initialProfile.location.lng,
          }
        : null,
  );
  const [nearbyStores, setNearbyStores] =
    useState<NearbyPartnerStoreDto[]>(initialNearbyStores);
  const [storeProducts, setStoreProducts] =
    useState<OwnerCatalogueItem[]>(initialStoreProducts);
  const [activeRadiusKm, setActiveRadiusKm] = useState(discoveryRadiusKm);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [storeFilter, setStoreFilter] = useState<string>("all");
  const [landmark, setLandmark] = useState(
    initialProfile.address?.landmark ?? "",
  );
  const [deliveryNote, setDeliveryNote] = useState(
    initialProfile.address?.deliveryNote ?? "",
  );

  // Section 4: Header image
  const [imageBusy, setImageBusy] = useState(false);

  // Section 5: Wishlist (productId -> selected brandId or null, plus quantity)
  const [selectedMap, setSelectedMap] = useState<Record<string, string | null>>(
    () => {
      const map: Record<string, string | null> = {};
      for (const entry of initialProfile.selectedItems ?? []) {
        map[entry.productId] = entry.brandId ?? null;
      }
      if (Object.keys(map).length === 0) {
        for (const id of initialProfile.selectedProductIds) {
          map[id] = null;
        }
      }
      return map;
    },
  );
  const [quantityMap, setQuantityMap] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const entry of initialProfile.selectedItems ?? []) {
      map[entry.productId] = entry.quantity ?? 1;
    }
    return map;
  });
  const selectedIds = Object.keys(selectedMap);
  const [copied, setCopied] = useState(false);

  // Global status messages
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const hydratedDraftRef = useRef(false);

  // If the user just completed guest onboarding and signed up, publish their draft automatically.
  useEffect(() => {
    if (hydratedDraftRef.current) return;
    hydratedDraftRef.current = true;

    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(ONBOARDING_DRAFT_STORAGE_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    let draft: OnboardingDraftPayload;
    try {
      draft = JSON.parse(raw) as OnboardingDraftPayload;
    } catch {
      sessionStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
      return;
    }

    startTransition(async () => {
      const res = await completeOnboardingAction(draft);
      sessionStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setName(res.profile.name);
      setPhone(res.profile.phone);
      setUsername(res.profile.username ?? "");
      setLastPeriodStartDate(res.profile.lastPeriodStartDate ?? "");
      setCycleLengthDays(String(res.profile.cycleLengthDays ?? 28));
      if (res.profile.location) {
        setSelectedLocation({
          placeId: "saved",
          formattedAddress: res.profile.location.formattedAddress,
          area: res.profile.location.area,
          city: res.profile.location.city,
          citySlug: res.profile.location.citySlug,
          countryCode: res.profile.location.countryCode,
          lat: res.profile.location.lat,
          lng: res.profile.location.lng,
        });
      }
      setLandmark(res.profile.address?.landmark ?? "");
      setDeliveryNote(res.profile.address?.deliveryNote ?? "");
      const nextMap: Record<string, string | null> = {};
      const nextQty: Record<string, number> = {};
      for (const entry of res.profile.selectedItems ?? []) {
        nextMap[entry.productId] = entry.brandId ?? null;
        nextQty[entry.productId] = entry.quantity ?? 1;
      }
      setSelectedMap(nextMap);
      setQuantityMap(nextQty);
      setSuccessMessage(
        res.profile.basketFundingMode === "me"
          ? "Your Gumdrup basket is saved and ready!"
          : "Your Gumdrup list is live and ready to share!",
      );
      router.replace("/my-list");
      router.refresh();
    });
  }, [router]);

  const maxMbLabel = (headerImageMaxSizeBytes / (1024 * 1024)).toFixed(1);

  function clearFeedback() {
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function handleSaveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    if (!phoneCheck.ok) {
      setErrorMessage(phoneCheck.message);
      return;
    }
    startTransition(async () => {
      const res = await saveAccountAction({ name, phone: phoneCheck.e164 });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setPhone(toNationalInputValue(res.profile.phone, phoneCountry));
      setSuccessMessage("Saved your name and phone number privately.");
    });
  }

  function handleClaimUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    startTransition(async () => {
      const res = await claimUsernameAction(username);
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setUsername(res.profile.username ?? username);
      setSuccessMessage(
        res.previousUsername
          ? `Your link is now gumdrup.com/${res.profile.username}. Your old link will redirect.`
          : `Claimed gumdrup.com/${res.profile.username}.`,
      );
    });
  }

  function handleSaveCycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    startTransition(async () => {
      const res = await saveCycleAction({
        lastPeriodStartDate,
        cycleLengthDays: Number(cycleLengthDays),
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage(
        "Updated your cycle and calculated your next gifting cutoff date.",
      );
    });
  }

  const basketItems =
    storeProducts.length > 0 ? storeProducts : initialCityCatalogue;

  const storeFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of storeProducts) {
      if (item.storeId && item.storeName) {
        map.set(item.storeId, item.storeName);
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [storeProducts]);

  const visibleBasketItems = useMemo(() => {
    if (storeFilter === "all") return basketItems;
    return basketItems.filter((item) => item.storeId === storeFilter);
  }, [basketItems, storeFilter]);

  const basketItemById = useMemo(
    () => new Map(basketItems.map((item) => [item.id, item])),
    [basketItems],
  );

  const basketStoreAnalysis = useMemo(() => {
    const savedStoreByProduct = new Map(
      (profile.selectedItems ?? []).map((entry) => [
        entry.productId,
        entry.storeId ?? null,
      ]),
    );
    const entries = selectedIds.map((productId) => ({
      storeId:
        basketItemById.get(productId)?.storeId ??
        savedStoreByProduct.get(productId) ??
        null,
    }));
    return analyzeBasketStores(entries);
  }, [basketItemById, profile.selectedItems, selectedIds]);

  async function handleLocationSelect(place: ResolvedPlace | null) {
    setSelectedLocation(place);
    clearFeedback();
    setStoreFilter("all");
    if (!place) {
      setNearbyStores([]);
      setStoreProducts([]);
      return;
    }

    setLoadingNearby(true);
    try {
      const res = await fetch(
        `/api/stores/nearby?lat=${encodeURIComponent(String(place.lat))}&lng=${encodeURIComponent(String(place.lng))}`,
      );
      if (!res.ok) {
        setNearbyStores([]);
        setStoreProducts([]);
        return;
      }
      const data = (await res.json()) as {
        radiusKm?: number;
        stores?: NearbyPartnerStoreDto[];
        products?: StoreProductDto[];
      };
      setActiveRadiusKm(data.radiusKm ?? discoveryRadiusKm);
      setNearbyStores(data.stores ?? []);
      setStoreProducts(
        (data.products ?? []).map((p) => ({
          id: p.id,
          slug: p.id,
          name: p.brandName ? `${p.name} (${p.brandName})` : p.name,
          description: p.description,
          photoUrl: p.photoUrl,
          brands: [],
          storeId: p.storeId,
          storeName: p.storeName,
          categoryName: p.categoryName,
          priceKobo: p.priceKobo,
        })),
      );
    } catch {
      setNearbyStores([]);
      setStoreProducts([]);
    } finally {
      setLoadingNearby(false);
    }
  }

  function handleSaveCityAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    if (!selectedLocation) {
      setErrorMessage(
        "Select your location from the suggestions before saving.",
      );
      return;
    }

    startTransition(async () => {
      const res = await saveCityAddressAction({
        city: selectedLocation.city,
        street: selectedLocation.formattedAddress,
        area: selectedLocation.area,
        landmark: landmark.trim() || undefined,
        deliveryNote: deliveryNote.trim() || undefined,
        location: {
          formattedAddress: selectedLocation.formattedAddress,
          area: selectedLocation.area,
          city: selectedLocation.city,
          citySlug: selectedLocation.citySlug,
          countryCode: selectedLocation.countryCode,
          lat: selectedLocation.lat,
          lng: selectedLocation.lng,
        },
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage(
        "Saved your location privately. Your address and area are never shown on your public gifting page.",
      );
      router.refresh();
    });
  }

  async function handleHeaderImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    clearFeedback();
    setImageBusy(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/me/header-image", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json()) as {
        headerImage?: {
          url: string;
          moderationStatus: "approved" | "pending" | "rejected";
        };
        error?: string;
      };

      if (!response.ok || !data.headerImage) {
        setErrorMessage(data.error ?? "Could not upload header image.");
        return;
      }

      setProfile((prev) => ({
        ...prev,
        headerImage: data.headerImage ?? null,
      }));
      if (data.headerImage.moderationStatus === "approved") {
        setSuccessMessage("Header image uploaded and approved.");
      } else if (data.headerImage.moderationStatus === "pending") {
        setSuccessMessage(
          "Header image uploaded and is pending review. It will not appear on your public page until approved.",
        );
      } else {
        setErrorMessage(
          "That image did not pass our safety check and will not be shown. Please choose another image.",
        );
      }
    } catch {
      setErrorMessage("Network error while uploading header image.");
    } finally {
      setImageBusy(false);
      event.target.value = "";
    }
  }

  async function handleRemoveHeaderImage() {
    clearFeedback();
    setImageBusy(true);
    try {
      const response = await fetch("/api/me/header-image", {
        method: "DELETE",
      });
      if (!response.ok) {
        setErrorMessage("Could not remove header image.");
        return;
      }
      setProfile((prev) => ({ ...prev, headerImage: null }));
      setSuccessMessage("Header image removed.");
    } catch {
      setErrorMessage("Network error while removing header image.");
    } finally {
      setImageBusy(false);
    }
  }

  function handleSaveWishlist() {
    clearFeedback();
    const selections = Object.entries(selectedMap).map(
      ([productId, brandId]) => {
        const meta = basketItemById.get(productId);
        return {
          productId,
          quantity: quantityMap[productId] ?? 1,
          brandId,
          storeId: meta?.storeId ?? null,
          storeName: meta?.storeName ?? null,
        };
      },
    );
    startTransition(async () => {
      const res = await saveWishlistAction(selections);
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      const nextQty: Record<string, number> = {};
      for (const entry of res.profile.selectedItems ?? []) {
        nextQty[entry.productId] = entry.quantity ?? 1;
      }
      setQuantityMap(nextQty);
      setSuccessMessage("Saved your care basket.");
    });
  }

  function handleFundingChange(
    nextMode: BasketFundingMode,
    nextReminderOptIn?: boolean,
  ) {
    clearFeedback();
    const reminderVal =
      nextMode === "friends_family"
        ? false
        : (nextReminderOptIn ?? profile.selfBuyReminderOptedIn);

    startTransition(async () => {
      const res = await saveBasketFundingAction({
        fundingMode: nextMode,
        selfBuyReminderOptedIn: reminderVal,
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      if (nextMode === "me") {
        setSuccessMessage(
          "Saved — only you pay for this basket. Your public link is now private and friend reminders are paused.",
        );
      } else if (nextMode === "both") {
        setSuccessMessage(
          "Saved — friends & family can gift items and you can fill any unpaid gaps yourself.",
        );
      } else {
        setSuccessMessage("Saved — set to Friends / Family.");
      }
    });
  }

  async function handleCopyShareLink() {
    const targetPath =
      profile.sharePath ?? (profile.username ? `/${profile.username}` : null);
    if (!targetPath) return;
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${targetPath}`
        : `https://gumdrup.com${targetPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setSuccessMessage(`Share link: ${fullUrl}`);
    }
  }

  const activeMeta =
    LIST_SECTIONS.find((s) => s.key === activeSection) ?? LIST_SECTIONS[0]!;

  function selectSection(key: ListSectionKey) {
    setActiveSection(key);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  return (
    <OwnerWorkspaceShell
      activeKey={activeSection}
      title={activeMeta.label}
      subtitle={activeMeta.subtitle}
      userName={profile.name}
      userEmail={userEmail}
      isAdmin={isAdmin}
      readyForSelfBuy={profile.readyForSelfBuy}
      basketCountLabel={`${selectedIds.length}/${itemsPerListCap}`}
      onSelectSection={selectSection}
      signOutAction={signOutAction}
    >
      <div className={styles.stack}>
            {errorMessage && (
              <div role="alert" className={styles.bannerWarning}>
                {errorMessage}
              </div>
            )}
            {successMessage && (
              <div role="status" className={styles.bannerSuccess}>
                {successMessage}
              </div>
            )}

            {/* SECTION: MY BASKET */}
            {activeSection === "basket" && (
              <>
                <section
                  className={styles.card}
                  aria-labelledby="basket-funding-heading"
                >
                  <div className={styles.listHeader}>
                    <div>
                      <h2
                        id="basket-funding-heading"
                        className={styles.cardTitle}
                      >
                        Who pays for your basket?
                      </h2>
                      <p className={styles.hint}>
                        Choose whether you pay yourself, share with friends &amp;
                        family, or both.
                      </p>
                    </div>
                  </div>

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
                      const active = profile.basketFundingMode === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={isPending}
                          onClick={() => handleFundingChange(option.value)}
                          className={`${styles.fundingOption} ${active ? styles.fundingOptionSelected : ""}`}
                        >
                          <strong className={styles.fundingTitle}>
                            {option.title}
                          </strong>
                          <span className={styles.fundingDesc}>
                            {option.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {(profile.basketFundingMode === "me" ||
                    profile.basketFundingMode === "both") && (
                    <div className={styles.reminderBox}>
                      <label className={styles.reminderToggle}>
                        <input
                          type="checkbox"
                          checked={profile.selfBuyReminderOptedIn}
                          disabled={isPending}
                          onChange={(e) =>
                            handleFundingChange(
                              profile.basketFundingMode,
                              e.target.checked,
                            )
                          }
                        />
                        <span>
                          <strong>Remind me to top up before my cycle</strong>
                          <span className={styles.reminderSub}>
                            Sends one gentle email before your gifting window
                            closes if your basket still has uncovered items. No
                            card stored and never auto-charged.
                          </span>
                        </span>
                      </label>

                      {profile.readyForSelfBuy && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() => selectSection("self-buy")}
                        >
                          Set aside for myself
                        </button>
                      )}
                    </div>
                  )}
                </section>

                {profile.careCredits &&
                  (profile.careCredits.availableKobo > 0 ||
                    profile.careCredits.rolledInKobo > 0) && (
                    <section
                      className={styles.creditsStrip}
                      aria-label="Your Care Credits"
                    >
                      <div className={styles.creditsMetrics}>
                        <div>
                          <span className={styles.metaLabel}>
                            Available Care Credits
                          </span>
                          <strong className={styles.creditsAmount}>
                            ₦
                            {Math.round(
                              profile.careCredits.availableKobo / 100,
                            ).toLocaleString("en-NG")}
                          </strong>
                        </div>
                        {profile.careCredits.rolledInKobo > 0 && (
                          <div>
                            <span className={styles.metaLabel}>
                              Rolled from last cycle
                            </span>
                            <strong>
                              ₦
                              {Math.round(
                                profile.careCredits.rolledInKobo / 100,
                              ).toLocaleString("en-NG")}
                            </strong>
                          </div>
                        )}
                      </div>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          onClick={() => selectSection("pass")}
                        >
                          Open Care Pass
                        </button>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() => selectSection("history")}
                        >
                          View notes &amp; past baskets
                        </button>
                        {profile.readyForSelfBuy && (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            onClick={() => selectSection("self-buy")}
                          >
                            Set aside more
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                {profile.waitlistedCity ? (
                  <section
                    className={styles.waitlistCard}
                    aria-label="City waitlist"
                  >
                    <span className={styles.badgeWarning}>City waitlist</span>
                    <h2 className={styles.cardTitle}>
                      We are not in {profile.waitlistedCity} yet
                    </h2>
                    <p className={styles.hint}>
                      Your city is currently waitlisted. Once it opens, or if
                      you switch to an open city in Delivery, you can pick items
                      for your basket.
                    </p>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => selectSection("delivery")}
                    >
                      Manage delivery city
                    </button>
                  </section>
                ) : !profile.city ? (
                  <section className={styles.card}>
                    <h2 className={styles.cardTitle}>
                      Pick your delivery city first
                    </h2>
                    <p className={styles.hint}>
                      Choose your city in Delivery so we can show the care items
                      available near you.
                    </p>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => selectSection("delivery")}
                    >
                      Set delivery city
                    </button>
                  </section>
                ) : (
                  <section
                    className={styles.card}
                    aria-labelledby="list-builder-step"
                  >
                    <div className={styles.listHeader}>
                      <div>
                        <h2 id="list-builder-step" className={styles.cardTitle}>
                          Items in your basket ({selectedIds.length} /{" "}
                          {itemsPerListCap})
                        </h2>
                        <p className={styles.hint}>
                          {storeProducts.length > 0
                            ? `Showing approved products from partner stores near ${profile.location?.area ?? profile.city}.`
                            : `Showing items available in ${profile.city}.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={styles.primaryButton}
                        disabled={isPending}
                        onClick={handleSaveWishlist}
                      >
                        Save my basket
                      </button>
                    </div>

                    {storeFilterOptions.length > 1 && (
                      <div
                        className={styles.filterBar}
                        role="group"
                        aria-label="Filter by partner store"
                      >
                        <button
                          type="button"
                          className={`${styles.filterChip} ${storeFilter === "all" ? styles.filterChipActive : ""}`}
                          onClick={() => setStoreFilter("all")}
                        >
                          All nearby stores ({storeProducts.length})
                        </button>
                        {storeFilterOptions.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`${styles.filterChip} ${storeFilter === opt.id ? styles.filterChipActive : ""}`}
                            onClick={() => setStoreFilter(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {basketStoreAnalysis.isMultiStore && (
                      <div role="status" className={styles.multiStoreNotice}>
                        <strong>
                          Items from {basketStoreAnalysis.storeIds.length}{" "}
                          partner stores selected
                        </strong>
                        <span>
                          Shopping across multiple stores means you&apos;ll need
                          to visit each store in person to pick up your items.
                          Optional Personal Shopper &amp; Delivery is
                          automatically disabled for multi-store baskets.
                        </span>
                      </div>
                    )}

                    {visibleBasketItems.length === 0 ? (
                      <p className={styles.hint}>
                        No partner store products are live near{" "}
                        {profile.location?.area ?? profile.city} yet. Visit{" "}
                        Location &amp; Stores to request your favourite store.
                      </p>
                    ) : (
                      <BasketItemGrid
                        items={visibleBasketItems}
                        cityName={profile.city}
                        selectedMap={selectedMap}
                        quantityMap={quantityMap}
                        lockedPaidIds={profile.lockedPaidProductIds}
                        rolloverCoveredIds={profile.rolloverCoveredProductIds}
                        maxItems={itemsPerListCap}
                        onChange={(nextMap) => {
                          setErrorMessage(null);
                          setSelectedMap(nextMap);
                          setQuantityMap((prev) => {
                            const nextQty: Record<string, number> = {};
                            for (const id of Object.keys(nextMap)) {
                              nextQty[id] = prev[id] ?? 1;
                            }
                            return nextQty;
                          });
                        }}
                        onQuantityChange={(productId, nextQty) => {
                          setErrorMessage(null);
                          setQuantityMap((prev) => ({
                            ...prev,
                            [productId]: nextQty,
                          }));
                        }}
                        onLimitError={(msg) => setErrorMessage(msg)}
                      />
                    )}
                  </section>
                )}
              </>
            )}

            {/* SECTION: CARE PASS */}
            {activeSection === "pass" && (
              <CarePassPanel
                initialPass={initialCarePass}
                initialActiveRequest={initialActiveRedemption}
                initialPersonalShopper={initialPersonalShopper}
                nearbyStores={nearbyStores}
              />
            )}

            {/* SECTION: DETAILS (Account Details + Header Image) */}
            {activeSection === "details" && (
              <>
                <section className={styles.card} aria-labelledby="account-step">
                  <h2 id="account-step" className={styles.cardTitle}>
                    Your details
                  </h2>
                  <p className={styles.hint}>
                    Your phone number stays private and is used only for
                    delivery coordination.
                  </p>

                  <form onSubmit={handleSaveAccount} className={styles.form}>
                    <div className={styles.field}>
                      <label htmlFor="owner-name" className={styles.label}>
                        Your name
                      </label>
                      <input
                        id="owner-name"
                        type="text"
                        required
                        className={styles.input}
                        placeholder="Ada"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="owner-phone" className={styles.label}>
                        Phone number (private)
                      </label>
                      <PhoneInput
                        id="owner-phone"
                        required
                        countryCode={phoneCountry}
                        onCountryChange={setPhoneCountry}
                        value={phone}
                        onChange={setPhone}
                      />
                      <span className={styles.fieldHint}>
                        Used only to coordinate delivery of your care package —
                        shared solely with your assigned dispatcher until
                        delivery, never shown to givers. You can delete your
                        data anytime from History.
                      </span>
                    </div>

                    <button
                      type="submit"
                      className={styles.primaryButton}
                      disabled={isPending}
                    >
                      Save details
                    </button>
                  </form>
                </section>

                <section
                  className={styles.card}
                  aria-labelledby="header-image-step"
                >
                  <h2 id="header-image-step" className={styles.cardTitle}>
                    Header image (optional)
                  </h2>
                  <p className={styles.hint}>
                    Anyone with your link can see this image. Upload a JPG or
                    PNG up to {maxMbLabel} MB — we crop it into a wide banner
                    and check it before it goes live.
                  </p>

                  {profile.headerImage && (
                    <div className={styles.headerPreview}>
                      {profile.headerImage.url && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={profile.headerImage.url}
                          alt="Your header banner preview"
                          className={styles.headerBannerImg}
                        />
                      )}
                      <span
                        className={
                          profile.headerImage.moderationStatus === "approved"
                            ? styles.badgeSuccess
                            : styles.badgeWarning
                        }
                      >
                        {profile.headerImage.moderationStatus === "approved"
                          ? "Approved & live"
                          : profile.headerImage.moderationStatus === "pending"
                            ? "Pending review (hidden from public page)"
                            : "Not approved (hidden from public page)"}
                      </span>
                    </div>
                  )}

                  <div className={styles.rowActions}>
                    <label className={styles.secondaryButton}>
                      {imageBusy
                        ? "Uploading..."
                        : profile.headerImage
                          ? "Replace header image"
                          : "Upload header image"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png"
                        className="sr-only"
                        disabled={imageBusy}
                        onChange={handleHeaderImageUpload}
                      />
                    </label>

                    {profile.headerImage && (
                      <button
                        type="button"
                        className={styles.ghostButton}
                        disabled={imageBusy}
                        onClick={handleRemoveHeaderImage}
                      >
                        Remove image
                      </button>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* SECTION: MY LINK */}
            {activeSection === "link" && (() => {
              const missingName = !profile.name?.trim() || profile.name.trim().length < 2;
              const missingPhone = !profile.phone?.trim();
              const missingCycle = !profile.schedule;
              const missingDelivery =
                !profile.city ||
                !profile.address?.street?.trim() ||
                !profile.address?.area?.trim();

              const missingItems: Array<{
                label: string;
                section: ListSectionKey;
              }> = [];
              if (missingName) {
                missingItems.push({ label: "Name", section: "details" });
              }
              if (missingPhone) {
                missingItems.push({ label: "Phone number", section: "details" });
              }
              if (missingCycle) {
                missingItems.push({ label: "Cycle dates", section: "cycle" });
              }
              if (missingDelivery) {
                missingItems.push({
                  label: "Delivery city & address",
                  section: "delivery",
                });
              }

              const firstMissing = missingItems[0] ?? null;
              const isPrivateMode = profile.basketFundingMode === "me";

              return (
                <>
                  {profile.username && (
                    <section
                      className={styles.shareCard}
                      aria-label="Your shareable link"
                    >
                      <div className={styles.shareText}>
                        {profile.sharePath && !profile.waitlistedCity ? (
                          <>
                            <span className={styles.badgeSuccess}>
                              Ready to share
                            </span>
                            <h2 className={styles.cardTitle}>
                              gumdrup.com/{profile.username}
                            </h2>
                            <p className={styles.hint}>
                              Your public page shows only your name, gifting
                              cutoff date ({profile.schedule?.giftingCutoffDate}
                              ), and selected items. Never your address,
                              location, phone, or cycle dates.
                            </p>
                          </>
                        ) : profile.waitlistedCity ? (
                          <>
                            <span className={styles.badgeWarning}>
                              Waitlisted ({profile.waitlistedCity})
                            </span>
                            <h2 className={styles.cardTitle}>
                              gumdrup.com/{profile.username}
                            </h2>
                            <p className={styles.hint}>
                              Your link is reserved. It will go live as soon as
                              your city opens.
                            </p>
                          </>
                        ) : isPrivateMode && missingItems.length === 0 ? (
                          <>
                            <span className={styles.badgeWarning}>
                              Private (Me only)
                            </span>
                            <h2 className={styles.cardTitle}>
                              gumdrup.com/{profile.username}
                            </h2>
                            <p className={styles.hint}>
                              Your page is private because &ldquo;Me&rdquo; is
                              selected under Who pays on My Basket. Switch to
                              Friends / Family or Both to make your link public.
                            </p>
                          </>
                        ) : (
                          <>
                            <span className={styles.badgeWarning}>
                              Finish setup to go public
                            </span>
                            <h2 className={styles.cardTitle}>
                              gumdrup.com/{profile.username}
                            </h2>
                            <p className={styles.hint}>
                              Your link stays private until you complete{" "}
                              {missingItems.map((m) => m.label).join(", ")}
                              {isPrivateMode
                                ? ' and switch "Who pays" to Friends / Family or Both.'
                                : "."}
                            </p>
                          </>
                        )}
                      </div>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          onClick={handleCopyShareLink}
                        >
                          {copied ? "Link copied" : "Copy link"}
                        </button>
                        {profile.sharePath && !profile.waitlistedCity ? (
                          <Link
                            href={profile.sharePath}
                            className={styles.secondaryButton}
                          >
                            Preview page
                          </Link>
                        ) : firstMissing && !profile.waitlistedCity ? (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            onClick={() => selectSection(firstMissing.section)}
                          >
                            Complete {firstMissing.label.toLowerCase()}
                          </button>
                        ) : isPrivateMode && !profile.waitlistedCity ? (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            onClick={() => selectSection("basket")}
                          >
                            Change on My Basket
                          </button>
                        ) : null}
                      </div>
                    </section>
                  )}

                <section
                  className={styles.card}
                  aria-labelledby="username-step"
                >
                  <h2 id="username-step" className={styles.cardTitle}>
                    {profile.username
                      ? "Update your link"
                      : "Claim your link"}
                  </h2>
                  <p className={styles.hint}>
                    Anyone who guesses your link can see your page. You can
                    change your username once every {usernameChangeLimitDays}{" "}
                    days, and your old link will redirect.
                  </p>

                  <form
                    onSubmit={handleClaimUsername}
                    className={styles.form}
                  >
                    <div className={styles.field}>
                      <label htmlFor="owner-username" className={styles.label}>
                        Username (3–20 lowercase letters, numbers, dots,
                        underscores)
                      </label>
                      <div className={styles.prefixInput}>
                        <span className={styles.prefix}>gumdrup.com/</span>
                        <input
                          id="owner-username"
                          type="text"
                          required
                          minLength={3}
                          maxLength={20}
                          className={styles.input}
                          placeholder="ada.okonkwo"
                          value={username}
                          onChange={(e) =>
                            setUsername(e.target.value.toLowerCase())
                          }
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      className={styles.primaryButton}
                      disabled={isPending || username.trim().length < 3}
                    >
                      {profile.username ? "Update username" : "Claim username"}
                    </button>
                  </form>
                </section>
              </>
              );
            })()}

            {/* SECTION: CYCLE */}
            {activeSection === "cycle" && (
              <section className={styles.card} aria-labelledby="cycle-step">
                <h2 id="cycle-step" className={styles.cardTitle}>
                  Your cycle
                </h2>
                <p className={styles.hint}>
                  Private to you. Your public page shows only your gifting
                  cutoff date — never your cycle dates or location.
                </p>

                <form onSubmit={handleSaveCycle} className={styles.form}>
                  <div className={styles.field}>
                    <label htmlFor="last-period" className={styles.label}>
                      Last period start date
                    </label>
                    <input
                      id="last-period"
                      type="date"
                      required
                      className={styles.input}
                      value={lastPeriodStartDate}
                      onChange={(e) => setLastPeriodStartDate(e.target.value)}
                    />
                  </div>

                  <div className={styles.field}>
                    <label htmlFor="cycle-length" className={styles.label}>
                      Usual cycle length (days)
                    </label>
                    <input
                      id="cycle-length"
                      type="number"
                      min={21}
                      max={45}
                      required
                      className={styles.input}
                      value={cycleLengthDays}
                      onChange={(e) => setCycleLengthDays(e.target.value)}
                    />
                  </div>

                  {profile.schedule && (
                    <div className={styles.scheduleBox}>
                      <div>
                        <span className={styles.metaLabel}>Gifting cutoff</span>
                        <strong>{profile.schedule.giftingCutoffDate}</strong>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={isPending || !lastPeriodStartDate}
                  >
                    Save cycle
                  </button>
                </form>
              </section>
            )}

            {/* SECTION: LOCATION & STORES */}
            {activeSection === "delivery" && (
              <>
                <section
                  className={styles.card}
                  aria-labelledby="address-step"
                >
                  <h2 id="address-step" className={styles.cardTitle}>
                    Enter your location to see partner stores near you
                  </h2>
                  <p className={styles.hint}>
                    Your exact address is stored privately and only confirmed if
                    you ever book a Personal Shopper. Givers see only your area.
                  </p>

                  <form
                    onSubmit={handleSaveCityAddress}
                    className={styles.form}
                  >
                    <LocationAutocomplete
                      label="Your street, estate, or neighbourhood"
                      value={selectedLocation}
                      onSelect={handleLocationSelect}
                      hint={`Showing active partner stores within ${activeRadiusKm} km.`}
                    />

                    <div className={styles.grid}>
                      <div className={styles.field}>
                        <label
                          htmlFor="addr-landmark"
                          className={styles.label}
                        >
                          Nearest landmark (optional, private)
                        </label>
                        <input
                          id="addr-landmark"
                          type="text"
                          className={styles.input}
                          placeholder="Near..."
                          value={landmark}
                          onChange={(e) => setLandmark(e.target.value)}
                        />
                      </div>

                      <div className={styles.field}>
                        <label htmlFor="addr-note" className={styles.label}>
                          Delivery note (optional, private)
                        </label>
                        <input
                          id="addr-note"
                          type="text"
                          className={styles.input}
                          placeholder="Call on arrival"
                          value={deliveryNote}
                          onChange={(e) => setDeliveryNote(e.target.value)}
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      className={styles.primaryButton}
                      disabled={isPending || !selectedLocation}
                    >
                      Save private location
                    </button>
                  </form>
                </section>

                <section
                  className={styles.card}
                  aria-labelledby="nearby-stores-heading"
                >
                  <div className={styles.nearbyHeadingRow}>
                    <h2
                      id="nearby-stores-heading"
                      className={styles.cardTitle}
                    >
                      Partner stores near{" "}
                      {selectedLocation?.area ?? profile.zone ?? "you"}
                    </h2>
                    {loadingNearby && (
                      <span className={styles.hint}>Updating stores…</span>
                    )}
                  </div>

                  {!loadingNearby && nearbyStores.length > 0 ? (
                    <div className={styles.nearbyList}>
                      {nearbyStores.map((store) => (
                        <div key={store.id} className={styles.nearbyStoreCard}>
                          <div className={styles.nearbyStoreInfo}>
                            <span className={styles.nearbyStoreName}>
                              {store.displayName}
                            </span>
                            <span className={styles.nearbyStoreMeta}>
                              {store.area}, {store.city}
                            </span>
                          </div>
                          <span className={styles.distanceTag}>
                            {store.distanceKm.toFixed(1)} km
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    !loadingNearby && (
                      <p className={styles.hint}>
                        {selectedLocation
                          ? `No active partner stores within ${activeRadiusKm} km of ${selectedLocation.area} yet.`
                          : "Enter your location above to see partner pharmacies and supermarkets near you."}
                      </p>
                    )
                  )}

                  <RequestStoreBox
                    defaultArea={
                      selectedLocation?.area ?? profile.address?.area ?? ""
                    }
                    defaultCity={selectedLocation?.city ?? profile.city ?? ""}
                    lat={selectedLocation?.lat ?? profile.location?.lat ?? null}
                    lng={selectedLocation?.lng ?? profile.location?.lng ?? null}
                    hasNearbyStores={nearbyStores.length > 0}
                  />
                </section>
              </>
            )}

            {/* SECTION: PAST BASKETS & NOTES */}
            {activeSection === "history" && (
              <HistoryClient initialHistory={initialHistory} />
            )}

            {/* SECTION: SET ASIDE FOR MYSELF */}
            {activeSection === "self-buy" &&
              (initialSelfBuyView ? (
                <SelfBuyClient
                  view={initialSelfBuyView}
                  signedToken={null}
                  hideHeader
                  initialSelfBuyOptedIn={profile.selfBuyReminderOptedIn}
                  initialSelfBuyWhatsappOptedIn={
                    initialHistory.selfBuyWhatsappOptedIn
                  }
                  onGoToHistory={() => selectSection("history")}
                />
              ) : (
                <section className={styles.card}>
                  <h2 className={styles.cardTitle}>
                    Finish setting up your basket first
                  </h2>
                  <p className={styles.hint}>
                    Add your location, cycle dates, and items on your basket
                    before setting aside Care Credits.
                  </p>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => selectSection("basket")}
                  >
                    Go to My Basket
                  </button>
                </section>
              ))}
          </div>
    </OwnerWorkspaceShell>
  );
}
