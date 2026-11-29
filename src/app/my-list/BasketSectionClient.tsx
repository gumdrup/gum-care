"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BasketFundingMode } from "@/lib/db/collections";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { analyzeBasketStores } from "@/lib/stores/basket";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import { BasketItemGrid, type OwnerCatalogueItem } from "./BasketItemGrid";
import { StoreBasketBrowser } from "./StoreBasketBrowser";
import { saveBasketFundingAction, saveWishlistAction } from "./actions";
import styles from "./my-list.module.css";

interface BasketSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  initialCityCatalogue: OwnerCatalogueItem[];
  initialStoreProducts: OwnerCatalogueItem[];
  initialExtraSelectedProducts?: OwnerCatalogueItem[];
  initialNearbyStores?: NearbyPartnerStoreDto[];
  itemsPerListCap: number;
}

function buildSelectedMapFromProfile(
  profile: ProfileSummaryForOwner,
): Record<string, string | null> {
  const map: Record<string, string | null> = {};
  for (const entry of profile.selectedItems ?? []) {
    map[entry.productId] = entry.brandId ?? null;
  }
  if (Object.keys(map).length === 0) {
    for (const id of profile.selectedProductIds) {
      map[id] = null;
    }
  }
  return map;
}

function buildQuantityMapFromProfile(
  profile: ProfileSummaryForOwner,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const entry of profile.selectedItems ?? []) {
    map[entry.productId] = entry.quantity ?? 1;
  }
  return map;
}

export function BasketSectionClient({
  initialProfile,
  initialCityCatalogue,
  initialStoreProducts,
  initialExtraSelectedProducts = [],
  initialNearbyStores = [],
  itemsPerListCap,
}: BasketSectionClientProps) {
  const router = useRouter();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [isPending, startTransition] = useTransition();
  const saveSeqRef = useRef(0);

  const [selectedMap, setSelectedMap] = useState<Record<string, string | null>>(
    () => buildSelectedMapFromProfile(initialProfile),
  );
  const [quantityMap, setQuantityMap] = useState<Record<string, number>>(() =>
    buildQuantityMapFromProfile(initialProfile),
  );

  // Full-screen "Add items" modal state (edits in a draft until "Save basket")
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [draftSelectedMap, setDraftSelectedMap] = useState<
    Record<string, string | null>
  >({});
  const [draftQuantityMap, setDraftQuantityMap] = useState<
    Record<string, number>
  >({});
  const [modalError, setModalError] = useState<string | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!addModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isPending) {
        setAddModalOpen(false);
        setModalError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [addModalOpen, isPending]);

  const selectedIds = Object.keys(selectedMap);
  const draftSelectedIds = Object.keys(draftSelectedMap);

  const allKnownItemsById = useMemo(() => {
    const map = new Map<string, OwnerCatalogueItem>();
    for (const item of initialCityCatalogue) {
      map.set(item.id, item);
    }
    for (const item of initialExtraSelectedProducts) {
      map.set(item.id, item);
    }
    for (const item of initialStoreProducts) {
      map.set(item.id, item);
    }
    return map;
  }, [initialCityCatalogue, initialExtraSelectedProducts, initialStoreProducts]);

  const savedStoreMetaByProduct = useMemo(() => {
    const map = new Map<
      string,
      { storeId: string | null; storeName: string | null }
    >();
    for (const entry of profile.selectedItems ?? []) {
      map.set(entry.productId, {
        storeId: entry.storeId ?? null,
        storeName: entry.storeName ?? null,
      });
    }
    return map;
  }, [profile.selectedItems]);

  const savedStoreByProduct = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const [productId, meta] of savedStoreMetaByProduct.entries()) {
      map[productId] = meta.storeId;
    }
    return map;
  }, [savedStoreMetaByProduct]);

  const currentBasketItems = useMemo<OwnerCatalogueItem[]>(() => {
    const items: OwnerCatalogueItem[] = [];
    for (const productId of selectedIds) {
      const found = allKnownItemsById.get(productId);
      if (found) {
        items.push(found);
      }
    }
    return items;
  }, [allKnownItemsById, selectedIds]);

  const basketStoreAnalysis = useMemo(() => {
    const entries = selectedIds.map((productId) => {
      const known = allKnownItemsById.get(productId);
      const saved = savedStoreMetaByProduct.get(productId);
      return { storeId: known?.storeId ?? saved?.storeId ?? null };
    });
    return analyzeBasketStores(entries);
  }, [allKnownItemsById, savedStoreMetaByProduct, selectedIds]);

  function buildSelectionsPayload(
    map: Record<string, string | null>,
    qtyMap: Record<string, number>,
  ) {
    return Object.entries(map).map(([productId, brandId]) => {
      const known = allKnownItemsById.get(productId);
      const saved = savedStoreMetaByProduct.get(productId);
      return {
        productId,
        quantity: qtyMap[productId] ?? 1,
        brandId,
        storeId: known?.storeId ?? saved?.storeId ?? null,
        storeName: known?.storeName ?? saved?.storeName ?? null,
      };
    });
  }

  function openAddItemsModal() {
    setErrorMessage(null);
    setModalError(null);
    setDraftSelectedMap({ ...selectedMap });
    setDraftQuantityMap({ ...quantityMap });
    setAddModalOpen(true);
  }

  function closeAddItemsModal() {
    if (isPending) return;
    setAddModalOpen(false);
    setModalError(null);
  }

  function persistInlineBasketChange(
    nextMap: Record<string, string | null>,
    nextQtyMap: Record<string, number>,
    prevMap: Record<string, string | null>,
    prevQtyMap: Record<string, number>,
  ) {
    setErrorMessage(null);
    setSuccessMessage(null);
    setSelectedMap(nextMap);
    setQuantityMap(nextQtyMap);

    const seq = ++saveSeqRef.current;
    const selections = buildSelectionsPayload(nextMap, nextQtyMap);
    startTransition(async () => {
      const res = await saveWishlistAction(selections);
      if (seq !== saveSeqRef.current) return;
      if (!res.ok) {
        setSelectedMap(prevMap);
        setQuantityMap(prevQtyMap);
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSelectedMap(buildSelectedMapFromProfile(res.profile));
      setQuantityMap(buildQuantityMapFromProfile(res.profile));
      setSuccessMessage("Updated your care basket.");
      router.refresh();
    });
  }

  function handleSaveFromModal() {
    setModalError(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    const seq = ++saveSeqRef.current;
    const selections = buildSelectionsPayload(
      draftSelectedMap,
      draftQuantityMap,
    );
    startTransition(async () => {
      const res = await saveWishlistAction(selections);
      if (seq !== saveSeqRef.current) return;
      if (!res.ok) {
        setModalError(res.error);
        return;
      }
      setProfile(res.profile);
      setSelectedMap(buildSelectedMapFromProfile(res.profile));
      setQuantityMap(buildQuantityMapFromProfile(res.profile));
      setAddModalOpen(false);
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
                {currentBasketItems.length > 0
                  ? "Every item currently in your basket across stores. Tap an item to remove it or adjust quantity."
                  : `Your basket is empty — add items from partner stores near ${profile.location?.area ?? profile.city}.`}
              </p>
            </div>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={isPending}
              onClick={openAddItemsModal}
            >
              Add items
            </button>
          </div>

          {basketStoreAnalysis.isMultiStore && (
            <div role="status" className={styles.multiStoreNotice}>
              <strong>
                {basketStoreAnalysis.storeIds.length} partner stores selected
              </strong>
              <span>
                Delivery &amp; concierge is disabled — you&apos;ll redeem
                in-store at each store.
              </span>
            </div>
          )}

          {currentBasketItems.length > 0 ? (
            <BasketItemGrid
              items={currentBasketItems}
              cityName={profile.city}
              selectedMap={selectedMap}
              quantityMap={quantityMap}
              lockedPaidIds={profile.lockedPaidProductIds}
              rolloverCoveredIds={profile.rolloverCoveredProductIds}
              maxItems={itemsPerListCap}
              onChange={(nextMap) => {
                const nextQty: Record<string, number> = {};
                for (const id of Object.keys(nextMap)) {
                  nextQty[id] = quantityMap[id] ?? 1;
                }
                persistInlineBasketChange(
                  nextMap,
                  nextQty,
                  selectedMap,
                  quantityMap,
                );
              }}
              onQuantityChange={(productId, nextQtyVal) => {
                const nextQty = {
                  ...quantityMap,
                  [productId]: nextQtyVal,
                };
                persistInlineBasketChange(
                  selectedMap,
                  nextQty,
                  selectedMap,
                  quantityMap,
                );
              }}
              onLimitError={(msg) => setErrorMessage(msg)}
            />
          ) : (
            <div className={styles.basketEmptyState}>
              <p className={styles.hint}>
                No items in your basket yet. Browse nearby stores and pick the
                care items you want for this cycle.
              </p>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={isPending}
                onClick={openAddItemsModal}
              >
                Browse stores &amp; add items
              </button>
            </div>
          )}
        </section>
      )}

      {addModalOpen &&
        typeof document !== "undefined" &&
        profile.city &&
        createPortal(
          <div
            className={styles.basketModal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-items-modal-title"
          >
            <header className={styles.basketModalHeader}>
              <div className={styles.basketModalHeaderInner}>
                <div className={styles.basketModalTitleWrap}>
                  <h2
                    id="add-items-modal-title"
                    className={styles.basketModalTitle}
                  >
                    Add items
                  </h2>
                  <span className={styles.basketModalMeta}>
                    {draftSelectedIds.length} / {itemsPerListCap} selected
                    {initialStoreProducts.length > 0
                      ? ` · Partner stores near ${profile.location?.area ?? profile.city}`
                      : ` · ${profile.city}`}
                  </span>
                </div>
                <button
                  type="button"
                  className={styles.basketModalCloseBtn}
                  onClick={closeAddItemsModal}
                  disabled={isPending}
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
                    storeProducts={initialStoreProducts}
                    fallbackCatalogue={initialCityCatalogue}
                    nearbyStores={initialNearbyStores}
                    cityName={profile.city}
                    selectedMap={draftSelectedMap}
                    quantityMap={draftQuantityMap}
                    savedStoreByProduct={savedStoreByProduct}
                    lockedPaidIds={profile.lockedPaidProductIds}
                    rolloverCoveredIds={profile.rolloverCoveredProductIds}
                    maxItems={itemsPerListCap}
                    toastAboveFooter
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
                        No partner store products are live near{" "}
                        {profile.location?.area ?? profile.city} yet. Visit{" "}
                        <Link
                          href="/my-list/location"
                          onClick={closeAddItemsModal}
                        >
                          Location &amp; Stores
                        </Link>{" "}
                        to request your favourite store.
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
                  disabled={isPending}
                  onClick={handleSaveFromModal}
                >
                  {isPending ? "Saving basket…" : "Save basket"}
                </button>
              </div>
            </footer>
          </div>,
          document.body,
        )}
    </div>
  );
}
