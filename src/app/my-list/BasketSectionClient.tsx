"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BasketFundingMode } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import type {
  OwnerBasketSummary,
  ProfileSummaryForOwner,
} from "@/lib/profile/service";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import type { OwnerCatalogueItem } from "./BasketItemGrid";
import { SelectedItemsList } from "./SelectedItemsList";
import { StoreBasketBrowser } from "./StoreBasketBrowser";
import {
  createBasketAction,
  deleteBasketAction,
  moveBasketAction,
  saveBasketFundingAction,
  saveWishlistAction,
  setBasketClosedAction,
  setBasketStoreAction,
  updateBasketAction,
} from "./actions";
import styles from "./my-list.module.css";

interface BasketSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  initialCityCatalogue: OwnerCatalogueItem[];
  initialStoreProducts: OwnerCatalogueItem[];
  initialExtraSelectedProducts?: OwnerCatalogueItem[];
  initialNearbyStores?: NearbyPartnerStoreDto[];
  itemsPerListCap: number;
  maxBaskets: number;
}

type Selection = Record<string, string | null>;

function selectionFor(
  profile: ProfileSummaryForOwner,
  basketId: string,
): { map: Selection; qty: Record<string, number> } {
  const map: Selection = {};
  const qty: Record<string, number> = {};
  for (const entry of profile.selectedItems ?? []) {
    if (entry.basketId !== basketId) continue;
    map[entry.productId] = entry.brandId ?? null;
    qty[entry.productId] = entry.quantity ?? 1;
  }
  return { map, qty };
}

export function BasketSectionClient({
  initialProfile,
  initialStoreProducts,
  initialExtraSelectedProducts = [],
  initialNearbyStores = [],
  itemsPerListCap,
  maxBaskets,
}: BasketSectionClientProps) {
  const router = useRouter();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [isPending, startTransition] = useTransition();
  const saveSeqRef = useRef(0);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [newBasketName, setNewBasketName] = useState("");
  const [storeDrafts, setStoreDrafts] = useState<Record<string, string>>({});
  const [pendingDrop, setPendingDrop] = useState<{
    basketId: string;
    storeId: string;
    storeName: string;
    droppedNames: string[];
  } | null>(null);
  const [editing, setEditing] = useState<{
    basketId: string;
    name: string;
    slug: string;
  } | null>(null);

  // Add-items modal for one basket at a time (edits a draft until "Save basket").
  const [activeBasketId, setActiveBasketId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [draftSelectedMap, setDraftSelectedMap] = useState<Selection>({});
  const [draftQuantityMap, setDraftQuantityMap] = useState<
    Record<string, number>
  >({});
  const [modalError, setModalError] = useState<string | null>(null);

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

  const baskets = useMemo(
    () => [...profile.baskets].sort((a, b) => a.priority - b.priority),
    [profile.baskets],
  );
  const openBasketCount = baskets.filter((b) => b.status !== "closed").length;
  const activeBasket = baskets.find((b) => b.id === activeBasketId) ?? null;
  const draftSelectedIds = Object.keys(draftSelectedMap);

  const itemsById = useMemo(() => {
    const map = new Map<string, OwnerCatalogueItem>();
    for (const item of initialExtraSelectedProducts) map.set(item.id, item);
    for (const item of initialStoreProducts) map.set(item.id, item);
    return map;
  }, [initialExtraSelectedProducts, initialStoreProducts]);

  const activeStoreProducts = useMemo(
    () =>
      initialStoreProducts.filter(
        (p) => activeBasket && p.storeId === activeBasket.storeId,
      ),
    [initialStoreProducts, activeBasket],
  );
  const activeStores = useMemo(
    () =>
      initialNearbyStores.filter(
        (st) => activeBasket && st.id === activeBasket.storeId,
      ),
    [initialNearbyStores, activeBasket],
  );

  function run<T>(
    task: () => Promise<
      | { ok: true; value: T; profile: ProfileSummaryForOwner }
      | { ok: false; error: string }
    >,
    onOk: (value: T) => string | null,
  ) {
    setErrorMessage(null);
    setSuccessMessage(null);
    startTransition(async () => {
      const res = await task();
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage(onOk(res.value));
      router.refresh();
    });
  }

  function addBasket() {
    const name = newBasketName.trim();
    if (!name) return;
    run(
      () => createBasketAction({ name }),
      () => {
        setNewBasketName("");
        return `Added "${name}". Now pick its store.`;
      },
    );
  }

  function chooseStore(
    basket: OwnerBasketSummary,
    storeId: string,
    confirmDropUnstocked = false,
  ) {
    run(
      () =>
        setBasketStoreAction({
          basketId: basket.id,
          storeId,
          confirmDropUnstocked,
        }),
      (result) => {
        if (result.status === "confirm_drop") {
          setPendingDrop({
            basketId: basket.id,
            storeId,
            storeName: result.storeName,
            droppedNames: result.droppedNames,
          });
          return null;
        }
        setPendingDrop(null);
        return result.droppedNames.length > 0
          ? `${basket.name} now uses ${result.basket.storeName}. Removed: ${result.droppedNames.join(", ")}.`
          : `${basket.name} now uses ${result.basket.storeName}.`;
      },
    );
  }

  function saveEdit() {
    if (!editing) return;
    const basket = baskets.find((b) => b.id === editing.basketId);
    run(
      () =>
        updateBasketAction({
          basketId: editing.basketId,
          name: editing.name,
          ...(basket && !basket.slugLocked ? { slug: editing.slug } : {}),
        }),
      () => {
        setEditing(null);
        return "Saved.";
      },
    );
  }

  function persistItems(
    basketId: string,
    map: Selection,
    qty: Record<string, number>,
    message: string,
  ) {
    const seq = ++saveSeqRef.current;
    const selections = Object.entries(map).map(([productId, brandId]) => ({
      basketId,
      productId,
      quantity: qty[productId] ?? 1,
      brandId,
    }));
    setErrorMessage(null);
    setSuccessMessage(null);
    startTransition(async () => {
      const res = await saveWishlistAction(basketId, selections);
      if (seq !== saveSeqRef.current) return;
      if (!res.ok) {
        if (addModalOpen) setModalError(res.error);
        else setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setAddModalOpen(false);
      setSuccessMessage(message);
      router.refresh();
    });
  }

  function openAddItemsModal(basket: OwnerBasketSummary) {
    const { map, qty } = selectionFor(profile, basket.id);
    setActiveBasketId(basket.id);
    setDraftSelectedMap(map);
    setDraftQuantityMap(qty);
    setModalError(null);
    setAddModalOpen(true);
  }

  function closeAddItemsModal() {
    if (isPending) return;
    setAddModalOpen(false);
    setModalError(null);
  }

  function handleSaveFromModal() {
    if (!activeBasket) return;
    setModalError(null);
    persistItems(
      activeBasket.id,
      draftSelectedMap,
      draftQuantityMap,
      `Saved ${activeBasket.name}.`,
    );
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

  const usedStoreIds = new Set(
    baskets.map((b) => b.storeId).filter(Boolean) as string[],
  );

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

      <section className={styles.card} aria-labelledby="basket-funding-heading">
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

      {profile.storeCredits.length > 0 && (
        <section className={styles.creditsStrip} aria-label="Your credit">
          <div className={styles.creditsMetrics}>
            {profile.storeCredits.map((credit) => (
              <div key={credit.storeId}>
                <span className={styles.metaLabel}>
                  Credit at {credit.storeName}
                </span>
                <strong className={styles.creditsAmount}>
                  {formatKobo(credit.goodsKobo)}
                </strong>
                {credit.deliveryKobo > 0 && (
                  <span className={styles.metaLabel}>
                    + {formatKobo(credit.deliveryKobo)} concierge credit
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className={styles.rowActions}>
            <Link href="/my-list/care-pass" className={styles.primaryButton}>
              Open Care Pass
            </Link>
            <Link href="/my-list/history" className={styles.secondaryButton}>
              View notes &amp; past baskets
            </Link>
            {profile.readyForSelfBuy && (
              <Link href="/my-list/self-buy" className={styles.secondaryButton}>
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
            care items available around you.
          </p>
          <Link href="/my-list/location" className={styles.primaryButton}>
            Set delivery location
          </Link>
        </section>
      ) : (
        <>
          <section className={styles.card} aria-labelledby="baskets-heading">
            <div className={styles.listHeader}>
              <div>
                <h2 id="baskets-heading" className={styles.cardTitle}>
                  Your baskets ({openBasketCount} / {maxBaskets})
                </h2>
                <p className={styles.hint}>
                  Make a basket for each kind of care (for example Period care,
                  Skincare, Hair), each from one store. Friends gift one basket
                  at a time, and the money goes straight to that basket&apos;s
                  store.
                </p>
              </div>
            </div>
            {openBasketCount < maxBaskets ? (
              <div className={styles.rowActions}>
                <input
                  className={styles.input}
                  aria-label="New basket name"
                  placeholder="New basket name, e.g. Skincare"
                  maxLength={40}
                  value={newBasketName}
                  onChange={(e) => setNewBasketName(e.target.value)}
                />
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={isPending || !newBasketName.trim()}
                  onClick={addBasket}
                >
                  Add basket
                </button>
              </div>
            ) : (
              <p className={styles.hint}>
                You have the maximum of {maxBaskets} baskets.
              </p>
            )}
          </section>

          {baskets.map((basket, index) => {
            const items = Object.keys(selectionFor(profile, basket.id).map)
              .map((id) => itemsById.get(id))
              .filter((item): item is OwnerCatalogueItem => Boolean(item));
            const { map, qty } = selectionFor(profile, basket.id);
            const storeChoices = initialNearbyStores.filter(
              (st) => st.id === basket.storeId || !usedStoreIds.has(st.id),
            );
            const isEditing = editing?.basketId === basket.id;
            const closed = basket.status === "closed";
            return (
              <section
                key={basket.id}
                className={styles.card}
                aria-label={basket.name}
              >
                <div className={styles.listHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>
                      {index + 1}. {basket.name}
                      {closed ? " (closed)" : ""}
                    </h2>
                    <p className={styles.hint}>
                      {basket.storeName ?? "No store yet"}
                      {profile.username
                        ? ` · gumdrup.com/${profile.username}/${basket.slug}`
                        : ""}
                      {basket.storeLocked ? " · store locked this cycle" : ""}
                    </p>
                  </div>
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      aria-label={`Move ${basket.name} up`}
                      disabled={isPending || index === 0}
                      onClick={() =>
                        run(
                          () =>
                            moveBasketAction({
                              basketId: basket.id,
                              direction: "up",
                            }),
                          () => null,
                        )
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      aria-label={`Move ${basket.name} down`}
                      disabled={isPending || index === baskets.length - 1}
                      onClick={() =>
                        run(
                          () =>
                            moveBasketAction({
                              basketId: basket.id,
                              direction: "down",
                            }),
                          () => null,
                        )
                      }
                    >
                      ↓
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className={styles.form}>
                    <input
                      className={styles.input}
                      aria-label="Basket name"
                      maxLength={40}
                      value={editing.name}
                      onChange={(e) =>
                        setEditing({ ...editing, name: e.target.value })
                      }
                    />
                    <input
                      className={styles.input}
                      aria-label="Basket link"
                      disabled={basket.slugLocked}
                      value={editing.slug}
                      onChange={(e) =>
                        setEditing({ ...editing, slug: e.target.value })
                      }
                    />
                    {basket.slugLocked && (
                      <p className={styles.hint}>
                        The link is fixed now that someone has gifted to this
                        basket.
                      </p>
                    )}
                    <div className={styles.rowActions}>
                      <button
                        type="button"
                        className={styles.primaryButton}
                        disabled={isPending}
                        onClick={saveEdit}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}

                {!closed && (
                  <div className={styles.rowActions}>
                    <select
                      className={styles.input}
                      aria-label={`Store for ${basket.name}`}
                      value={storeDrafts[basket.id] ?? basket.storeId ?? ""}
                      disabled={isPending || basket.storeLocked}
                      onChange={(e) =>
                        setStoreDrafts((prev) => ({
                          ...prev,
                          [basket.id]: e.target.value,
                        }))
                      }
                    >
                      <option value="">Choose a store</option>
                      {storeChoices.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.displayName} · {st.distanceKm.toFixed(1)} km
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={
                        isPending ||
                        basket.storeLocked ||
                        !storeDrafts[basket.id] ||
                        storeDrafts[basket.id] === basket.storeId
                      }
                      onClick={() =>
                        chooseStore(basket, storeDrafts[basket.id]!)
                      }
                    >
                      {basket.storeId ? "Change store" : "Use this store"}
                    </button>
                  </div>
                )}

                {pendingDrop?.basketId === basket.id && (
                  <div role="alert" className={styles.bannerWarning}>
                    <p>
                      {pendingDrop.storeName} does not stock:{" "}
                      {pendingDrop.droppedNames.join(", ")}. These will be
                      removed from {basket.name}.
                    </p>
                    <div className={styles.rowActions}>
                      <button
                        type="button"
                        className={styles.primaryButton}
                        disabled={isPending}
                        onClick={() =>
                          chooseStore(basket, pendingDrop.storeId, true)
                        }
                      >
                        Switch and remove them
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => setPendingDrop(null)}
                      >
                        Keep current store
                      </button>
                    </div>
                  </div>
                )}

                {items.length > 0 ? (
                  <SelectedItemsList
                    items={items}
                    selectedMap={map}
                    quantityMap={qty}
                    lockedIds={profile.lockedPaidProductIds}
                    readOnly={closed}
                    onRemove={(productId) => {
                      const nextMap = { ...map };
                      const nextQty = { ...qty };
                      delete nextMap[productId];
                      delete nextQty[productId];
                      persistItems(
                        basket.id,
                        nextMap,
                        nextQty,
                        `Updated ${basket.name}.`,
                      );
                    }}
                    onQuantityChange={(productId, nextQtyVal) =>
                      persistItems(
                        basket.id,
                        map,
                        { ...qty, [productId]: nextQtyVal },
                        `Updated ${basket.name}.`,
                      )
                    }
                  />
                ) : (
                  <p className={styles.hint}>
                    {basket.storeId
                      ? `No items yet. Add some from ${basket.storeName}.`
                      : "Pick a store, then add items from it."}
                  </p>
                )}

                <div className={styles.rowActions}>
                  {!closed && (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={isPending || !basket.storeId}
                      onClick={() => openAddItemsModal(basket)}
                    >
                      Add items
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() =>
                      setEditing({
                        basketId: basket.id,
                        name: basket.name,
                        slug: basket.slug,
                      })
                    }
                  >
                    Rename
                  </button>
                  {basket.hasPaidGifts ? (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={isPending}
                      onClick={() =>
                        run(
                          () => setBasketClosedAction(basket.id, !closed),
                          () =>
                            closed
                              ? `Reopened ${basket.name}.`
                              : `Closed ${basket.name}.`,
                        )
                      }
                    >
                      {closed ? "Reopen" : "Close basket"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={isPending}
                      onClick={() =>
                        run(
                          () => deleteBasketAction(basket.id),
                          () => `Deleted ${basket.name}.`,
                        )
                      }
                    >
                      Delete
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </>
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
                    {activeBasket?.name ?? "Basket"} · {draftSelectedIds.length}{" "}
                    / {itemsPerListCap} selected
                    {` · ${activeBasket?.storeName ?? profile.city}`}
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
                    storeProducts={activeStoreProducts}
                    nearbyStores={activeStores}
                    initialStoreId={activeBasket?.storeId ?? null}
                    cityName={profile.city}
                    selectedMap={draftSelectedMap}
                    quantityMap={draftQuantityMap}
                    lockedPaidIds={profile.lockedPaidProductIds}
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
                        {activeBasket?.storeName ?? "This store"} has no live
                        products yet. Visit{" "}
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
                  {draftSelectedIds.length === 1 ? "" : "s"} in{" "}
                  {activeBasket?.name ?? "basket"}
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
