"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import type { BasketFundingMode } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import { DELIVERY_ESTIMATE_COPY } from "@/lib/personal-shopper/copy";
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
  setBasketShopperAction,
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
  const confirm = useConfirm();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [isPending, startTransition] = useTransition();
  const saveSeqRef = useRef(0);

  // Keep client state synced when server props refresh (e.g. after first-signup onboarding completes).
  useEffect(() => {
    setProfile(initialProfile);
  }, [initialProfile]);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [highlightedBasketId, setHighlightedBasketId] = useState<string | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [newBasketName, setNewBasketName] = useState("");
  /** Store search filter: every store, or only stores she can walk into. */
  const [inStoreOnly, setInStoreOnly] = useState(false);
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
  const [knownItems, setKnownItems] = useState<Record<string, OwnerCatalogueItem>>({});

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
    for (const item of Object.values(knownItems)) map.set(item.id, item);
    return map;
  }, [initialExtraSelectedProducts, initialStoreProducts, knownItems]);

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

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  function showToast(message: string) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(message);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 5500);
  }

  function dismissToast() {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = null;
    setToastMessage(null);
  }

  function addBasket() {
    const name = newBasketName.trim();
    if (!name) return;
    run(
      () => createBasketAction({ name }),
      ({ basketId }) => {
        setNewBasketName("");
        const msg = `Created "${name}". Pick a store below to add items.`;
        showToast(msg);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        setHighlightedBasketId(basketId);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedBasketId(null);
          highlightTimerRef.current = null;
        }, 3000);
        requestAnimationFrame(() => {
          document
            .getElementById(`basket-${basketId}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        return msg;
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

  async function handleFundingChange(
    nextMode: BasketFundingMode,
    nextReminderOptIn?: boolean,
  ) {
    if (nextMode === "me" && profile.basketFundingMode !== "me") {
      const ok = await confirm({
        title: "Switch basket to private?",
        description:
          "Your public gifting link will be hidden and friend reminders will pause until you switch back.",
        confirmLabel: "Switch to Me",
        tone: "warning",
      });
      if (!ok) return;
    }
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

  async function toggleShopper(basket: OwnerBasketSummary) {
    const next = !basket.allowShopper;
    const storeForBasket = basket.storeId ? storesById.get(basket.storeId) : undefined;
    const isDeliveryOnlyMode = Boolean(storeForBasket?.outsideLocalRadius);
    const featureLabel = isDeliveryOnlyMode ? "delivery" : "Personal Shopper";
    if (!next) {
      const ok = await confirm({
        title: `Turn off ${featureLabel} for ${basket.name}?`,
        description: isDeliveryOnlyMode
          ? "Friends won't be able to add delivery for this basket. Any delivery credit already covered stays yours."
          : "Friends won't be able to add delivery for this basket and you'll collect items in store. Any delivery credit already covered stays yours.",
        confirmLabel: "Turn off",
        tone: "warning",
      });
      if (!ok) return;
    }
    run(
      () => setBasketShopperAction({ basketId: basket.id, allowShopper: next }),
      () =>
        next
          ? `${isDeliveryOnlyMode ? "Delivery" : "Personal Shopper"} is on for ${basket.name}. Friends can add delivery again.`
          : isDeliveryOnlyMode
            ? `Delivery is off for ${basket.name}. Any delivery credit already covered stays yours.`
            : `Personal Shopper is off for ${basket.name}. You'll collect it in store; any delivery credit already covered stays yours.`,
    );
  }

  const storesById = new Map(initialNearbyStores.map((st) => [st.id, st]));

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
                <strong>Remind me before my restock day</strong>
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
                  Make a basket for each kind of care (for example Skincare,
                  Hair care, Body care), each from one beauty store. Friends
                  cover one basket at a time, and your Care Credits stay at that
                  store.
                </p>
              </div>
            </div>
            {openBasketCount < maxBaskets ? (
              <form
                className={styles.rowActions}
                onSubmit={(e) => {
                  e.preventDefault();
                  addBasket();
                }}
              >
                <input
                  className={styles.input}
                  aria-label="New basket name"
                  placeholder="New basket name, e.g. Skincare"
                  maxLength={40}
                  value={newBasketName}
                  onChange={(e) => setNewBasketName(e.target.value)}
                />
                <button
                  type="submit"
                  className={styles.primaryButton}
                  disabled={isPending || !newBasketName.trim()}
                >
                  {isPending ? "Adding…" : "Add basket"}
                </button>
              </form>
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
              (st) =>
                st.id === basket.storeId ||
                (!usedStoreIds.has(st.id) && (!inStoreOnly || st.acceptsWalkIns)),
            );
            const currentStore = basket.storeId ? storesById.get(basket.storeId) : undefined;
            const storeUnavailable = Boolean(basket.storeId && !basket.storeAvailable);
            const storeDeliveryOnly = currentStore ? !currentStore.acceptsWalkIns : false;
            const storeOutsideLocalRadius = Boolean(currentStore?.outsideLocalRadius);
            const isEditing = editing?.basketId === basket.id;
            const closed = basket.status === "closed";
            return (
              <section
                key={basket.id}
                id={`basket-${basket.id}`}
                className={`${styles.card} ${
                  highlightedBasketId === basket.id ? styles.basketCardNew : ""
                }`}
                aria-label={basket.name}
              >
                <div className={styles.listHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>
                      {index + 1}. {basket.name}
                      {closed ? " (closed)" : ""}
                      {storeUnavailable && !closed ? (
                        <>
                          {" "}
                          <span className={styles.badgeWarning}>Store unavailable</span>
                        </>
                      ) : null}
                    </h2>
                    <p className={styles.hint}>
                      {basket.storeName ?? "No store yet"}
                      {storeDeliveryOnly
                        ? " · Delivery only"
                        : storeOutsideLocalRadius
                          ? " · Nationwide delivery"
                          : ""}
                      {profile.username
                        ? ` · gumdrup.com/${profile.username}/${basket.slug}`
                        : ""}
                      {basket.storeLocked ? " · store locked until next restock" : ""}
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

                {storeUnavailable && !closed && (
                  <div role="alert" className={styles.bannerWarning}>
                    {basket.hasPaidGifts
                      ? `${basket.storeName ?? "This store"} is currently paused on Gumdrup. This basket is hidden from your public page for new gifts, while your existing Care Credits and active orders remain safe.`
                      : `${basket.storeName ?? "This store"} is currently unavailable on Gumdrup, so this basket is hidden from your public page. Switch to another store below or remove this basket to free up the slot.`}
                  </div>
                )}

                {!closed && (
                  <div className={styles.rowActions}>
                    <select
                      className={styles.input}
                      aria-label={`Store for ${basket.name}`}
                      value={
                        storeDrafts[basket.id] ??
                        (storeUnavailable ? "" : (basket.storeId ?? ""))
                      }
                      disabled={isPending || basket.storeLocked}
                      onChange={(e) =>
                        setStoreDrafts((prev) => ({
                          ...prev,
                          [basket.id]: e.target.value,
                        }))
                      }
                    >
                      <option value="">
                        {storeUnavailable ? "Choose another store" : "Choose a store"}
                      </option>
                      {storeChoices.map((st) => {
                        // A basket needs a way to redeem: no delivery-only store without delivery enabled.
                        const blocked = !st.acceptsWalkIns && !basket.allowShopper && st.id !== basket.storeId;
                        const locationOrDist = st.hideDistance
                          ? st.cityState || st.city
                          : `${st.distanceKm.toFixed(1)} km`;
                        return (
                          <option key={st.id} value={st.id} disabled={blocked}>
                            {st.displayName}
                            {st.acceptsWalkIns ? "" : " · Delivery only"}
                            {st.nationwide ? " · Nationwide" : ""} · {locationOrDist}
                            {blocked
                              ? st.outsideLocalRadius
                                ? " (turn on delivery to choose)"
                                : " (turn on the personal shopper to choose)"
                              : ""}
                          </option>
                        );
                      })}
                    </select>
                    <select
                      className={styles.input}
                      aria-label="Which stores to show"
                      value={inStoreOnly ? "in_store" : "all"}
                      disabled={isPending || basket.storeLocked}
                      onChange={(e) => setInStoreOnly(e.target.value === "in_store")}
                    >
                      <option value="all">All stores</option>
                      <option value="in_store">In-store available only</option>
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

                {!closed && !storeUnavailable && (
                  <label className={styles.reminderToggle}>
                    <input
                      type="checkbox"
                      checked={basket.allowShopper}
                      disabled={isPending || (storeDeliveryOnly && basket.allowShopper)}
                      onChange={() => toggleShopper(basket)}
                    />
                    <span>
                      <strong>
                        {storeOutsideLocalRadius ? "Allow Delivery" : "Allow Personal Shopper"}
                      </strong>
                      <span className={styles.reminderSub}>
                        {storeOutsideLocalRadius
                          ? storeDeliveryOnly
                            ? `${basket.storeName ?? "This store"} is delivery only, so this basket uses nationwide delivery.`
                            : basket.allowShopper
                              ? "Friends can add delivery from this store, and you choose when to have it dispatched."
                              : "Off: friends won't see delivery for this basket. Any delivery credit already covered stays yours."
                          : storeDeliveryOnly
                            ? `${basket.storeName ?? "This store"} is delivery only, so this basket uses Personal Shopper.`
                            : basket.allowShopper
                              ? "Friends can add delivery, and you choose whether to use it. You can always go in yourself."
                              : "Off: friends won't see delivery for this basket and you'll collect it in store. Any delivery credit already covered stays yours."}
                      </span>
                      {basket.allowShopper && (
                        <span className={styles.reminderSub}>{DELIVERY_ESTIMATE_COPY}</span>
                      )}
                    </span>
                  </label>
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
                    lockedIds={profile.lockedPaidProductIds.filter(
                      (id) => profile.itemStoreStatuses[id] !== "cannot_source",
                    )}
                    storeStatuses={profile.itemStoreStatuses}
                    readOnly={closed || storeUnavailable}
                    onRemove={(productId) => {
                      const itemName = itemsById.get(productId)?.name ?? "this item";
                      void confirm({
                        title: `Remove ${itemName}?`,
                        description: `This removes it from ${basket.name}. You can add it back anytime.`,
                        confirmLabel: "Remove item",
                        tone: "warning",
                      }).then((ok) => {
                        if (!ok) return;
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
                      });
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
                      : "Pick a beauty store, then add items from it."}
                  </p>
                )}

                <div className={styles.rowActions}>
                  {!closed && !storeUnavailable && (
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
                      onClick={() => {
                        void confirm({
                          title: closed ? `Reopen ${basket.name}?` : `Close ${basket.name}?`,
                          description: closed
                            ? "This basket will become visible on your public page again."
                            : "Friends won't be able to gift new items in this basket while it's closed. Your existing Care Credits stay safe.",
                          confirmLabel: closed ? "Reopen basket" : "Close basket",
                          tone: closed ? "primary" : "warning",
                        }).then((ok) => {
                          if (!ok) return;
                          run(
                            () => setBasketClosedAction(basket.id, !closed),
                            () =>
                              closed
                                ? `Reopened ${basket.name}.`
                                : `Closed ${basket.name}.`,
                          );
                        });
                      }}
                    >
                      {closed ? "Reopen" : "Close basket"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={isPending}
                      onClick={() => {
                        void confirm({
                          title: `Delete "${basket.name}"?`,
                          description:
                            items.length > 0
                              ? `This deletes ${basket.name} and its ${items.length} ${items.length === 1 ? "item" : "items"}. You can't undo this.`
                              : `This deletes ${basket.name}. You can't undo this.`,
                          confirmLabel: "Delete basket",
                          tone: "warning",
                        }).then((ok) => {
                          if (!ok) return;
                          run(
                            () => deleteBasketAction(basket.id),
                            () => `Deleted ${basket.name}.`,
                          );
                        });
                      }}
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
                    key={activeBasket?.storeId ?? "none"}
                    nearbyStores={activeStores}
                    initialStoreId={activeBasket?.storeId ?? null}
                    initialStoreName={activeBasket?.storeName ?? null}
                    singleStoreOnly
                    allowProductRequests
                    cityName={profile.city}
                    selectedMap={draftSelectedMap}
                    quantityMap={draftQuantityMap}
                    onItemsLoaded={(loaded) => {
                      setKnownItems((prev) => {
                        const next = { ...prev };
                        for (const item of loaded) next[item.id] = item;
                        return next;
                      });
                    }}
                    lockedPaidIds={profile.lockedPaidProductIds.filter(
                      (id) => profile.itemStoreStatuses[id] !== "cannot_source",
                    )}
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
                        to request your favourite beauty store.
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
      {toastMessage && (
        <div
          className={styles.multiStoreToastWrap}
          role="status"
          aria-live="polite"
        >
          <div className={`${styles.multiStoreToast} ${styles.toastSuccess}`}>
            <span className={styles.multiStoreToastText}>{toastMessage}</span>
            <button
              type="button"
              className={`${styles.multiStoreToastClose} ${styles.toastSuccessClose}`}
              onClick={dismissToast}
              aria-label="Dismiss notification"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
