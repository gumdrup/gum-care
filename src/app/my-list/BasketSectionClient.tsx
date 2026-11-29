"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BasketFundingMode } from "@/lib/db/collections";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import type { OwnerCatalogueItem } from "./BasketItemGrid";
import { StoreBasketBrowser } from "./StoreBasketBrowser";
import { saveBasketFundingAction, saveWishlistAction } from "./actions";
import styles from "./my-list.module.css";

interface BasketSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  initialCityCatalogue: OwnerCatalogueItem[];
  initialStoreProducts: OwnerCatalogueItem[];
  initialNearbyStores?: NearbyPartnerStoreDto[];
  itemsPerListCap: number;
}

export function BasketSectionClient({
  initialProfile,
  initialCityCatalogue,
  initialStoreProducts,
  initialNearbyStores = [],
  itemsPerListCap,
}: BasketSectionClientProps) {
  const router = useRouter();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [isPending, startTransition] = useTransition();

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

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const selectedIds = Object.keys(selectedMap);
  const basketItems =
    initialStoreProducts.length > 0
      ? initialStoreProducts
      : initialCityCatalogue;

  const basketItemById = useMemo(
    () => new Map(basketItems.map((item) => [item.id, item])),
    [basketItems],
  );

  const savedStoreByProduct = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const entry of profile.selectedItems ?? []) {
      map[entry.productId] = entry.storeId ?? null;
    }
    return map;
  }, [profile.selectedItems]);

  function handleSaveWishlist() {
    setErrorMessage(null);
    setSuccessMessage(null);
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
      router.refresh();
    });
  }

  function handleFundingChange(
    nextMode: BasketFundingMode,
    nextReminderOptIn?: boolean,
  ) {
    setErrorMessage(null);
    setSuccessMessage(null);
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
      router.refresh();
    });
  }

  return (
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

      <section
        className={styles.card}
        aria-labelledby="basket-funding-heading"
      >
        <h2 id="basket-funding-heading" className={styles.cardTitle}>
          Who pays for your basket?
        </h2>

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
                <strong className={styles.fundingTitle}>{option.title}</strong>
                <span className={styles.fundingDesc}>{option.desc}</span>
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
                <strong>Remind me before my cycle</strong>
                <span className={styles.reminderSub}>
                  One gentle reminder if items remain uncovered. Never
                  auto-charged.
                </span>
              </span>
            </label>

            {profile.readyForSelfBuy && (
              <Link href="/my-list/self-buy" className={styles.secondaryButton}>
                Set aside for myself
              </Link>
            )}
          </div>
        )}
      </section>

      {profile.careCredits &&
        (profile.careCredits.availableKobo > 0 ||
          profile.careCredits.rolledInKobo > 0) && (
          <section className={styles.creditsStrip} aria-label="Your Care Credits">
            <div className={styles.creditsMetrics}>
              <div>
                <span className={styles.metaLabel}>Available Care Credits</span>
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
              <Link href="/my-list/care-pass" className={styles.primaryButton}>
                Open Care Pass
              </Link>
              <Link href="/my-list/history" className={styles.secondaryButton}>
                View notes &amp; past baskets
              </Link>
              {profile.readyForSelfBuy && (
                <Link
                  href="/my-list/self-buy"
                  className={styles.secondaryButton}
                >
                  Set aside more
                </Link>
              )}
            </div>
          </section>
        )}

      {profile.waitlistedCity ? (
        <section className={styles.waitlistCard} aria-label="City waitlist">
          <span className={styles.badgeWarning}>City waitlist</span>
          <h2 className={styles.cardTitle}>
            We are not in {profile.waitlistedCity} yet
          </h2>
          <p className={styles.hint}>
            Your city is currently waitlisted. Once it opens, or if you switch
            to an open city in Location &amp; Stores, you can pick items for
            your basket.
          </p>
          <Link href="/my-list/location" className={styles.primaryButton}>
            Manage delivery city
          </Link>
        </section>
      ) : !profile.city ? (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Pick your delivery city first</h2>
          <p className={styles.hint}>
            Choose your location in Location &amp; Stores so we can show the
            care items available near you.
          </p>
          <Link href="/my-list/location" className={styles.primaryButton}>
            Set delivery location
          </Link>
        </section>
      ) : (
        <section className={styles.card} aria-labelledby="list-builder-step">
          <div className={styles.listHeader}>
            <div>
              <h2 id="list-builder-step" className={styles.cardTitle}>
                Items in your basket ({selectedIds.length} / {itemsPerListCap})
              </h2>
              <p className={styles.hint}>
                {initialStoreProducts.length > 0
                  ? `Partner stores near ${profile.location?.area ?? profile.city}.`
                  : `Items available in ${profile.city}.`}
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

          <StoreBasketBrowser
            storeProducts={initialStoreProducts}
            fallbackCatalogue={initialCityCatalogue}
            nearbyStores={initialNearbyStores}
            cityName={profile.city}
            selectedMap={selectedMap}
            quantityMap={quantityMap}
            savedStoreByProduct={savedStoreByProduct}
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
            emptyState={
              <p className={styles.hint}>
                No partner store products are live near{" "}
                {profile.location?.area ?? profile.city} yet. Visit{" "}
                <Link href="/my-list/location">Location &amp; Stores</Link> to
                request your favourite store.
              </p>
            }
          />
        </section>
      )}
    </div>
  );
}
