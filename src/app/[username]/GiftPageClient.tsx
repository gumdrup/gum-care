"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { GiftPageData } from "@/lib/gifting/service";
import { formatKobo } from "@/lib/money";
import styles from "./gift-page.module.css";

const GIVER_EMAIL_STORAGE_KEY = "gumdrup:giver-email";
const GIVER_WHATSAPP_STORAGE_KEY = "gumdrup:giver-whatsapp";

interface GiftPageClientProps {
  initialData: GiftPageData;
  topCarerBadge?: { displayName: string; cyclesCount: number } | null;
  giverStreakMessage?: string | null;
  prefillEmail?: string | null;
  prefillProductIds?: string[];
}

function formatCalendarDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

/** How she will use the basket. Never shows an address. */
const REDEEM_TAG_LABELS: Record<GiftPageData["baskets"][number]["redeemTag"], string> = {
  delivery: "Delivered to her",
  in_store: "Collected in store",
  both: "Delivered or collected in store",
};

export function GiftPageClient({
  initialData,
  topCarerBadge = null,
  giverStreakMessage = null,
  prefillEmail = null,
  prefillProductIds = [],
}: GiftPageClientProps) {
  const [data, setData] = useState<GiftPageData>(initialData);
  // With one basket it opens straight away; with several, givers pick from the list
  // (a basket link or an existing cart opens that basket directly).
  const [view, setView] = useState<"list" | "basket">(
    initialData.baskets.length <= 1 ||
      initialData.basketLinked ||
      initialData.cart.lines.length > 0
      ? "basket"
      : "list",
  );
  const [pendingSwitch, setPendingSwitch] = useState<
    GiftPageData["baskets"][number] | null
  >(null);
  const [switching, setSwitching] = useState(false);
  const selectedBasket =
    data.baskets.find((b) => b.id === data.selectedBasketId) ?? null;
  const multipleBaskets = data.baskets.length > 1;
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [fillingLastItems, setFillingLastItems] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showFeeWhy, setShowFeeWhy] = useState(false);

  const [anonymous, setAnonymous] = useState(false);
  const [topCarerOptIn, setTopCarerOptIn] = useState(false);
  const [giverName, setGiverName] = useState("");
  const [note, setNote] = useState("");
  const [email, setEmail] = useState(prefillEmail ?? "");
  const [remindNextCycle, setRemindNextCycle] = useState(false);
  const [reminderWhatsappPhone, setReminderWhatsappPhone] = useState("");
  const [includePersonalShopper, setIncludePersonalShopper] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const savedWa = window.localStorage.getItem(GIVER_WHATSAPP_STORAGE_KEY);
      if (savedWa && savedWa.trim()) {
        setReminderWhatsappPhone((current) =>
          current ? current : savedWa.trim(),
        );
      }
    } catch {
      // Ignore storage restrictions
    }
    if (prefillEmail) {
      try {
        window.localStorage.setItem(
          GIVER_EMAIL_STORAGE_KEY,
          prefillEmail.trim(),
        );
      } catch {
        // Ignore storage restrictions
      }
      return;
    }
    try {
      const savedEmail = window.localStorage.getItem(GIVER_EMAIL_STORAGE_KEY);
      if (savedEmail && savedEmail.trim()) {
        setEmail((current) => (current ? current : savedEmail.trim()));
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [prefillEmail]);

  function handleEmailChange(nextValue: string) {
    setEmail(nextValue);
    const trimmed = nextValue.trim();
    if (trimmed.includes("@") && trimmed.includes(".")) {
      try {
        window.localStorage.setItem(GIVER_EMAIL_STORAGE_KEY, trimmed);
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  const availablePrefillIds = prefillProductIds.filter((pid) =>
    data.items.some((item) => item.id === pid && item.state === "available"),
  );

  async function handleFillLastItems() {
    if (availablePrefillIds.length === 0) return;
    setFillingLastItems(true);
    setStatusMessage(null);
    let latestData = data;
    let addedCount = 0;
    try {
      for (const productId of availablePrefillIds) {
        const response = await fetch(
          `/api/gifts/${encodeURIComponent(data.username)}/holds`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ productId }),
          },
        );
        if (response.ok) {
          latestData = (await response.json()) as GiftPageData;
          addedCount += 1;
        }
      }
      setData(latestData);
      if (addedCount > 0) {
        setStatusMessage(
          `Added ${addedCount} ${addedCount === 1 ? "item" : "items"} from your last gift to your box.`,
        );
      }
    } finally {
      setFillingLastItems(false);
    }
  }

  async function loadBasket(slug: string | null): Promise<GiftPageData | null> {
    const query = slug ? `?basket=${encodeURIComponent(slug)}` : "";
    const response = await fetch(
      `/api/gifts/${encodeURIComponent(data.username)}${query}`,
      { cache: "no-store" },
    );
    return response.ok ? ((await response.json()) as GiftPageData) : null;
  }

  /** Opens a basket. A cart never spans two baskets, so switching asks to clear it first. */
  async function openBasket(basket: GiftPageData["baskets"][number]) {
    setStatusMessage(null);
    setFormError(null);
    if (data.cart.lines.length > 0 && data.cart.basketId !== basket.id) {
      setPendingSwitch(basket);
      return;
    }
    const next = await loadBasket(basket.slug).catch(() => null);
    if (next) setData(next);
    setIncludePersonalShopper(false);
    setView("basket");
  }

  async function confirmSwitch() {
    if (!pendingSwitch) return;
    setSwitching(true);
    try {
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}/holds?all=1&basket=${encodeURIComponent(pendingSwitch.slug)}`,
        { method: "DELETE" },
      );
      if (response.ok) {
        setData((await response.json()) as GiftPageData);
        setIncludePersonalShopper(false);
        setView("basket");
        setPendingSwitch(null);
      } else {
        setStatusMessage("Could not clear your cart. Please try again.");
      }
    } catch {
      setStatusMessage("Network issue. Please try again.");
    } finally {
      setSwitching(false);
    }
  }

  async function refreshList() {
    try {
      const slugQuery = selectedBasket
        ? `?basket=${encodeURIComponent(selectedBasket.slug)}`
        : "";
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}${slugQuery}`,
        {
          cache: "no-store",
        },
      );
      if (response.ok) {
        const next: GiftPageData = await response.json();
        setData(next);
      }
    } catch {
      // Keep current state if refresh fails transiently.
    }
  }

  async function handleHold(productId: string) {
    setBusyProductId(productId);
    setStatusMessage(null);
    setFormError(null);
    try {
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}/holds`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productId }),
        },
      );
      const payload = await response.json();
      if (!response.ok) {
        setStatusMessage(
          payload.error ?? "Could not reserve that item right now.",
        );
        await refreshList();
        return;
      }
      setData(payload as GiftPageData);
    } catch {
      setStatusMessage("Network issue — please try again.");
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleRelease(productId: string) {
    setBusyProductId(productId);
    setStatusMessage(null);
    setFormError(null);
    try {
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}/holds?productId=${encodeURIComponent(productId)}`,
        { method: "DELETE" },
      );
      const payload = await response.json();
      if (!response.ok) {
        setStatusMessage(payload.error ?? "Could not update your cart.");
        await refreshList();
        return;
      }
      setData(payload as GiftPageData);
    } catch {
      setStatusMessage("Network issue — please try again.");
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setStatusMessage(null);

    const wantsPersonalShopper =
      includePersonalShopper && data.personalShopper.eligible;

    if (data.cart.lines.length === 0 && !wantsPersonalShopper) {
      setFormError("Pick at least one item to gift first.");
      return;
    }

    if (!anonymous && !giverName.trim()) {
      setFormError("Enter your name, or choose to give anonymously.");
      return;
    }

    if (!email.trim()) {
      setFormError("Enter your email address for your receipt.");
      return;
    }

    try {
      window.localStorage.setItem(GIVER_EMAIL_STORAGE_KEY, email.trim());
      if (remindNextCycle && reminderWhatsappPhone.trim()) {
        window.localStorage.setItem(
          GIVER_WHATSAPP_STORAGE_KEY,
          reminderWhatsappPhone.trim(),
        );
      }
    } catch {
      // Ignore storage restrictions
    }

    setSubmitting(true);
    try {
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}/checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            anonymous,
            topCarerOptIn: anonymous ? topCarerOptIn : false,
            giverName: anonymous ? undefined : giverName.trim(),
            note: note.trim() || undefined,
            includePersonalShopper: wantsPersonalShopper,
            basketId: data.selectedBasketId ?? undefined,
            email: email.trim(),
            remindNextCycle,
            reminderWhatsappPhone:
              remindNextCycle && reminderWhatsappPhone.trim()
                ? reminderWhatsappPhone.trim()
                : undefined,
          }),
        },
      );
      const payload = await response.json();
      if (!response.ok) {
        setFormError(
          payload.error ?? "Could not start payment. Please try again.",
        );
        await refreshList();
        return;
      }

      if (
        typeof payload.checkoutUrl === "string" &&
        payload.checkoutUrl.length > 0
      ) {
        window.location.assign(payload.checkoutUrl);
      }
    } catch {
      setFormError("Network issue starting payment. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const cartCount = data.cart.lines.length;
  const allGifted =
    data.items.length > 0 &&
    data.items.every((item) => item.state === "gifted");

  const wantsPersonalShopper =
    includePersonalShopper && data.personalShopper.eligible;
  // Display only: the server recomputes every amount at checkout. With delivery the
  // service charge covers goods + concierge + delivery as one line.
  const withDelivery = wantsPersonalShopper ? data.cart.withDelivery : null;
  const displayServiceFeeKobo =
    withDelivery?.serviceFeeKobo ?? data.cart.serviceFeeKobo;
  const displayTotalKobo = withDelivery?.totalKobo ?? data.cart.totalKobo;
  const hasCheckoutSelection = cartCount > 0 || wantsPersonalShopper;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link href="/" className={styles.brandLink} aria-label="Gumdrup">
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={92}
            height={40}
            priority
          />
        </Link>
        <ThemeToggle variant="surface" />
      </header>

      <main className={styles.container}>
        <section className={styles.heroCard} aria-label="Recipient care basket">
          {data.headerImageUrl ? (
            <div className={styles.bannerWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={data.headerImageUrl}
                alt={`${data.displayName}'s basket banner`}
                className={styles.bannerImage}
              />
            </div>
          ) : (
            <div className={styles.bannerFallback} aria-hidden="true">
              <span className={styles.bannerMark}>Gumdrup</span>
            </div>
          )}

          <div className={styles.heroBody}>
            {(data.personalShopper.alreadyCovered || topCarerBadge) && (
              <div className={styles.pillRow}>
                {data.personalShopper.alreadyCovered && (
                  <span className={styles.coveredPill}>
                    Personal Shopper &amp; Delivery covered
                  </span>
                )}
                {topCarerBadge && (
                  <span className={styles.coveredPill}>
                    Top Carer: {topCarerBadge.displayName} ·{" "}
                    {topCarerBadge.cyclesCount}{" "}
                    {topCarerBadge.cyclesCount === 1 ? "restock" : "restocks"}
                  </span>
                )}
              </div>
            )}

            <h1 className={styles.title}>
              {data.displayName}&apos;s care basket
            </h1>
            <p className={styles.subtitle}>
              She picked the exact products she uses. Choose one or more items
              below to cover.
            </p>

            <div className={styles.scheduleRow}>
              <span>
                Gifting closes{" "}
                <strong>{formatCalendarDate(data.giftingCutoffDate)}</strong>
              </span>
            </div>

            {data.nextPackageNotice && (
              <p className={styles.noticeBanner} role="status">
                {data.rolloverReason === "cycle_filled"
                  ? `This restock's basket is already covered — your gift will roll over to ${data.displayName}'s next restock.`
                  : data.rolloverReason === "cycle_closed"
                    ? `${data.displayName} has already used her baskets for this restock — your gift goes to her next restock.`
                    : `Gifting for this restock has closed — your gift will roll over to ${data.displayName}'s next restock.`}
              </p>
            )}

            {data.closedBasketNames.length > 0 && (
              <p className={styles.noticeBanner} role="status">
                {data.displayName} has already used her {data.closedBasketNames.join(" and ")}{" "}
                {data.closedBasketNames.length === 1 ? "basket" : "baskets"} for this restock.{" "}
                {data.closedBasketNames.length === 1 ? "It reopens" : "They reopen"} when her other baskets are done.
              </p>
            )}

            {(giverStreakMessage || availablePrefillIds.length > 0) && (
              <div className={styles.streakBox}>
                {giverStreakMessage && (
                  <p className={styles.streakText}>{giverStreakMessage}</p>
                )}
                {availablePrefillIds.length > 0 && (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={fillingLastItems}
                    onClick={handleFillLastItems}
                  >
                    {fillingLastItems
                      ? "Adding your last items…"
                      : `Add last time's ${availablePrefillIds.length === 1 ? "item" : `${availablePrefillIds.length} items`} in one tap`}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {statusMessage && (
          <p className={styles.alertBanner} role="status">
            {statusMessage}
          </p>
        )}

        {data.monthlyGoal && (
          <section className={styles.overallProgress} aria-label="Monthly goal">
            <div className={styles.basketCardTop}>
              <strong>This month&apos;s goal</strong>
              <span className={styles.basketMeta}>
                {formatKobo(data.monthlyGoal.giftedKobo)} of{" "}
                {formatKobo(data.monthlyGoal.goalKobo)}
              </span>
            </div>
            <div
              className={styles.progressTrack}
              role="progressbar"
              aria-label="Monthly goal progress"
              aria-valuenow={data.monthlyGoal.progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={styles.progressFill}
                style={{ width: `${data.monthlyGoal.progressPercent}%` }}
              />
            </div>
          </section>
        )}

        {multipleBaskets && (
          <section
            className={styles.overallProgress}
            aria-label="Overall progress"
          >
            <div className={styles.basketCardTop}>
              <strong>All baskets</strong>
              <span className={styles.basketMeta}>
                {data.overallProgressPercent}% gifted
              </span>
            </div>
            <div
              className={styles.progressTrack}
              role="progressbar"
              aria-valuenow={data.overallProgressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={styles.progressFill}
                style={{ width: `${data.overallProgressPercent}%` }}
              />
            </div>
          </section>
        )}

        {pendingSwitch && (
          <section
            className={styles.switchBox}
            role="alertdialog"
            aria-label="Switch basket"
          >
            <strong>
              Your gift box has items from{" "}
              {selectedBasket?.name ?? "another basket"}.
            </strong>
            <p className={styles.basketMeta}>
              A gift can only go to one basket. Clear your gift box to open{" "}
              {pendingSwitch.name}, or keep gifting{" "}
              {selectedBasket?.name ?? "your current basket"}.
            </p>
            <div className={styles.switchActions}>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={switching}
                onClick={confirmSwitch}
              >
                {switching
                  ? "Clearing…"
                  : `Clear and open ${pendingSwitch.name}`}
              </button>
              <button
                type="button"
                className={styles.secondaryAction}
                onClick={() => {
                  setPendingSwitch(null);
                  setView("basket");
                }}
              >
                Keep my gift box
              </button>
            </div>
          </section>
        )}

        {multipleBaskets && view === "list" ? (
          <section
            className={styles.itemsSection}
            aria-labelledby="baskets-heading"
          >
            <div className={styles.sectionHeader}>
              <h2 id="baskets-heading" className={styles.sectionTitle}>
                Her baskets
              </h2>
              <span className={styles.sectionMeta}>Pick one to gift</span>
            </div>
            <div className={styles.basketList}>
              {data.baskets.map((basket) => (
                <button
                  key={basket.id}
                  type="button"
                  className={`${styles.basketCard} ${basket.id === data.defaultBasketId ? styles.basketCardHighlight : ""}`}
                  onClick={() => void openBasket(basket)}
                >
                  <div className={styles.basketCardTop}>
                    <h3 className={styles.basketName}>{basket.name}</h3>
                    <span className={styles.basketMeta}>
                      {basket.progressPercent}%
                    </span>
                  </div>
                  <p className={styles.basketMeta}>
                    {basket.storeName ?? "Store coming soon"} ·{" "}
                    {basket.items.length}{" "}
                    {basket.items.length === 1 ? "item" : "items"}
                    {basket.fullyFunded ? " · fully gifted" : ""}
                  </p>
                  <span className={styles.redeemTag}>
                    {REDEEM_TAG_LABELS[basket.redeemTag]}
                  </span>
                  <div
                    className={styles.progressTrack}
                    role="progressbar"
                    aria-label={`${basket.name} progress`}
                    aria-valuenow={basket.progressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={styles.progressFill}
                      style={{ width: `${basket.progressPercent}%` }}
                    />
                  </div>
                  {basket.personalShopper.eligible && (
                    <p className={styles.basketMeta}>
                      Optional delivery for this basket:{" "}
                      {formatKobo(basket.personalShopper.feeKobo)}
                    </p>
                  )}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <div className={styles.workspace}>
            <section
              className={styles.itemsSection}
              aria-labelledby="items-heading"
            >
              {multipleBaskets && (
                <button
                  type="button"
                  className={styles.basketBackBtn}
                  onClick={() => setView("list")}
                >
                  ← All baskets
                </button>
              )}
              <div className={styles.sectionHeader}>
                <h2 id="items-heading" className={styles.sectionTitle}>
                  {selectedBasket ? selectedBasket.name : "Items she picked"}
                </h2>
                <span className={styles.sectionMeta}>
                  {data.items.length}{" "}
                  {data.items.length === 1 ? "item" : "items"}
                </span>
              </div>

              {selectedBasket && (
                <div className={styles.overallProgress}>
                  <p className={styles.basketMeta}>
                    From {selectedBasket.storeName ?? "her store"} ·{" "}
                    {selectedBasket.progressPercent}% gifted
                  </p>
                  <span className={styles.redeemTag}>
                    {REDEEM_TAG_LABELS[selectedBasket.redeemTag]}
                  </span>
                  <div
                    className={styles.progressTrack}
                    role="progressbar"
                    aria-label={`${selectedBasket.name} progress`}
                    aria-valuenow={selectedBasket.progressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={styles.progressFill}
                      style={{ width: `${selectedBasket.progressPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {data.items.length === 0 ? (
                <div className={styles.emptyCard}>
                  <p>
                    She hasn&apos;t added items to her basket yet. Check back
                    soon.
                  </p>
                </div>
              ) : allGifted ? (
                <div className={styles.emptyCard} role="status">
                  <p>
                    {data.displayName}&apos;s basket for this restock is fully
                    covered. Any new gift will roll over to her next restock.
                  </p>
                </div>
              ) : null}

              <div className={styles.itemsGrid}>
                {data.items.map((item) => {
                  const isBusy = busyProductId === item.id;
                  return (
                    <article key={item.id} className={styles.itemCard}>
                      <div className={styles.itemMedia}>
                        {item.photoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.photoUrl}
                            alt={item.name}
                            className={styles.itemPhoto}
                          />
                        ) : (
                          <div
                            className={styles.itemPhotoFallback}
                            aria-hidden="true"
                          >
                            G
                          </div>
                        )}
                      </div>

                      <div className={styles.itemContent}>
                        <div className={styles.itemTop}>
                          <h3 className={styles.itemName}>
                            {item.quantity > 1 && (
                              <span className={styles.qtyBadge}>
                                {item.quantity}×
                              </span>
                            )}
                            {item.name}
                          </h3>
                          <div className={styles.itemPriceCol}>
                            <span className={styles.itemPrice}>
                              {formatKobo(item.priceKobo)}
                            </span>
                            {item.quantity > 1 && (
                              <span className={styles.itemUnitHint}>
                                {item.quantity} ×{" "}
                                {formatKobo(item.unitPriceKobo)}
                              </span>
                            )}
                          </div>
                        </div>

                        {item.description && (
                          <p className={styles.itemDesc}>{item.description}</p>
                        )}

                        <div className={styles.itemActionRow}>
                          {item.state === "available" && (
                            <button
                              type="button"
                              className={styles.primaryBtn}
                              disabled={isBusy}
                              onClick={() => handleHold(item.id)}
                            >
                              {isBusy ? "Holding…" : "Gift this"}
                            </button>
                          )}

                          {item.state === "in_your_cart" && (
                            <button
                              type="button"
                              className={styles.inCartBtn}
                              disabled={isBusy}
                              onClick={() => handleRelease(item.id)}
                            >
                              {isBusy ? "Updating…" : "In your cart · Remove"}
                            </button>
                          )}

                          {item.state === "being_gifted" && (
                            <span className={styles.beingGiftedBadge}>
                              Being gifted right now
                            </span>
                          )}

                          {item.state === "gifted" && (
                            <span className={styles.giftedBadge}>Gifted</span>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <aside
              className={styles.checkoutPanel}
              aria-labelledby="cart-heading"
            >
              <div className={styles.cartHeader}>
                <h2 id="cart-heading" className={styles.cartTitle}>
                  Your gift box
                </h2>
                <span className={styles.cartCount}>
                  {cartCount} / {data.cart.maxItems}
                </span>
              </div>

              {!hasCheckoutSelection ? (
                <div className={styles.emptyCart}>
                  <p>
                    Tap <strong>Gift this</strong> on any item to hold it for{" "}
                    {data.holdMinutes} minutes while you check out.
                  </p>

                  {data.personalShopper.alreadyCovered && (
                    <p className={styles.coveredNote}>
                      Personal Shopper &amp; Delivery is already covered for
                      this restock.
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {cartCount > 0 && (
                    <>
                      <p className={styles.holdHint}>
                        Held for {data.holdMinutes} minutes while you finish.
                      </p>

                      <ul className={styles.cartList}>
                        {data.cart.lines.map((line) => (
                          <li key={line.productId} className={styles.cartRow}>
                            <div className={styles.cartRowMain}>
                              <span className={styles.cartItemName}>
                                {line.name}
                              </span>
                              <button
                                type="button"
                                className={styles.removeLink}
                                disabled={busyProductId === line.productId}
                                onClick={() => handleRelease(line.productId)}
                              >
                                Remove
                              </button>
                            </div>
                            <span className={styles.cartRowPrice}>
                              {formatKobo(line.priceKobo)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {data.personalShopper.eligible && (
                    <label className={styles.personalShopperToggle}>
                      <input
                        type="checkbox"
                        checked={includePersonalShopper}
                        onChange={(e) =>
                          setIncludePersonalShopper(e.target.checked)
                        }
                        className={styles.checkbox}
                      />

                      <span className={styles.shopperContent}>
                        <strong className={styles.shopperTitle}>
                          Add Personal Shopper & Delivery
                          <span className={styles.shopperTotal}>
                            {formatKobo(data.personalShopper.feeKobo)}
                          </span>
                        </strong>

                        <span className={styles.shopperBreakdown}>
                          <span>
                            <span>Personal concierge</span>
                            <strong>
                              {formatKobo(
                                data.personalShopper.conciergeFeeKobo,
                              )}
                            </strong>
                          </span>

                          <span>
                            <span>Doorstep delivery</span>
                            <strong>
                              {formatKobo(data.personalShopper.deliveryFeeKobo)}
                            </strong>
                          </span>
                        </span>

                        <span className={styles.shopperHint}>
                          A concierge at {data.personalShopper.storeName} will
                          shop for her and deliver her basket straight to her
                          doorstep.
                        </span>
                      </span>
                    </label>
                  )}

                  {data.personalShopper.alreadyCovered && (
                    <p className={styles.coveredNote}>
                      Personal Shopper &amp; Delivery is already covered for
                      this restock.
                    </p>
                  )}

                  <dl className={styles.totals}>
                    {cartCount > 0 && (
                      <>
                        <div className={styles.totalRow}>
                          <dt className={styles.feeItems}>Basket total</dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(data.cart.itemsSubtotalKobo)}
                          </dd>
                        </div>

                        <div className={styles.totalRow}>
                          <dt className={styles.feeLabel}>
                            <span className={styles.feeItems}>
                              Service fee (VAT incl.)
                            </span>
                            <button
                              type="button"
                              className={styles.whyButton}
                              aria-expanded={showFeeWhy}
                              onClick={() => setShowFeeWhy((prev) => !prev)}
                            >
                              Why?
                            </button>
                          </dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(displayServiceFeeKobo)}
                          </dd>
                        </div>

                        {showFeeWhy && (
                          <div className={styles.whyBox}>
                            100% of the item price goes to her store as Care
                            Credits. This small fee covers payment processing
                            and running Gumdrup, and includes VAT.
                          </div>
                        )}
                      </>
                    )}

                    {wantsPersonalShopper && (
                      <>
                        <div className={styles.totalRow}>
                          <dt className={styles.feeItems}>
                            Personal Shopper concierge
                          </dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(data.personalShopper.conciergeFeeKobo)}
                          </dd>
                        </div>
                        <div className={styles.totalRow}>
                          <dt className={styles.feeItems}>Doorstep delivery</dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(data.personalShopper.deliveryFeeKobo)}
                          </dd>
                        </div>
                      </>
                    )}

                    {cartCount === 0 &&
                      wantsPersonalShopper &&
                      displayServiceFeeKobo > 0 && (
                        <div className={styles.totalRow}>
                          <dt className={styles.feeItems}>
                            Service fee (VAT incl.)
                          </dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(displayServiceFeeKobo)}
                          </dd>
                        </div>
                      )}

                    <div
                      className={`${styles.totalRow} ${styles.grandTotalRow}`}
                    >
                      <dt className={styles.totalItems}>Total</dt>
                      <dd className={styles.totalItems}>
                        {formatKobo(displayTotalKobo)}
                      </dd>
                    </div>
                  </dl>

                  <form
                    className={styles.checkoutForm}
                    onSubmit={handleCheckout}
                    noValidate
                  >
                    <fieldset className={styles.fieldset}>
                      <legend className={styles.legend}>
                        How should she see this gift?
                      </legend>
                      <div className={styles.togglePair}>
                        <button
                          type="button"
                          className={
                            !anonymous
                              ? styles.toggleOptionActive
                              : styles.toggleOption
                          }
                          onClick={() => setAnonymous(false)}
                        >
                          Show my name
                        </button>
                        <button
                          type="button"
                          className={
                            anonymous
                              ? styles.toggleOptionActive
                              : styles.toggleOption
                          }
                          onClick={() => setAnonymous(true)}
                        >
                          Give anonymously
                        </button>
                      </div>
                    </fieldset>

                    {!anonymous ? (
                      <div className={styles.field}>
                        <label htmlFor="giver-name" className={styles.label}>
                          Your name
                        </label>
                        <input
                          id="giver-name"
                          type="text"
                          maxLength={60}
                          required
                          placeholder="e.g. Tunde"
                          value={giverName}
                          onChange={(e) => setGiverName(e.target.value)}
                          className={styles.input}
                        />
                      </div>
                    ) : (
                      <label className={styles.checkboxLabel}>
                        <input
                          type="checkbox"
                          checked={topCarerOptIn}
                          onChange={(e) => setTopCarerOptIn(e.target.checked)}
                          className={styles.checkbox}
                        />
                        <span>
                          Count my gifts anonymously toward her Top Carer badge
                          (your name stays hidden)
                        </span>
                      </label>
                    )}

                    <div className={styles.field}>
                      <label htmlFor="giver-note" className={styles.label}>
                        Add a note for {data.displayName} (optional)
                      </label>
                      <textarea
                        id="giver-note"
                        rows={2}
                        maxLength={240}
                        placeholder="Your restock is on me this month."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className={styles.input}
                      />
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="giver-email" className={styles.label}>
                        Your email
                      </label>
                      <input
                        id="giver-email"
                        type="email"
                        required
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => handleEmailChange(e.target.value)}
                        className={styles.input}
                      />
                      <span className={styles.fieldHint}>
                        For your payment receipt only
                      </span>
                    </div>

                    <label className={styles.checkboxLabel}>
                      <input
                        type="checkbox"
                        checked={remindNextCycle}
                        onChange={(e) => setRemindNextCycle(e.target.checked)}
                        className={styles.checkbox}
                      />
                      <span>
                        Remind me before {data.displayName}&apos;s next restock
                        day (unsubscribe anytime)
                      </span>
                    </label>

                    {remindNextCycle && (
                      <div className={styles.field}>
                        <label
                          htmlFor="giver-whatsapp"
                          className={styles.label}
                        >
                          WhatsApp number for reminder (optional)
                        </label>
                        <input
                          id="giver-whatsapp"
                          type="tel"
                          autoComplete="tel"
                          maxLength={24}
                          placeholder="e.g. 0803 123 4567"
                          value={reminderWhatsappPhone}
                          onChange={(e) =>
                            setReminderWhatsappPhone(e.target.value)
                          }
                          className={styles.input}
                        />
                        <span className={styles.fieldHint}>
                          Optional — receive a one-tap WhatsApp reminder
                          alongside email. Kept private and never shared with
                          her.
                        </span>
                      </div>
                    )}

                    {formError && (
                      <p className={styles.alertBanner} role="alert">
                        {formError}
                      </p>
                    )}

                    <button
                      type="submit"
                      className={styles.payButton}
                      disabled={submitting}
                    >
                      {submitting
                        ? "Starting payment…"
                        : `Pay ${formatKobo(displayTotalKobo)}`}
                    </button>
                  </form>
                </>
              )}
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
