"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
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

/** A basket's progress as a ring with the percentage in the middle. */
function ProgressRing({ percent, label }: { percent: number; label: string }) {
  const value = Math.max(0, Math.min(100, percent));
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  return (
    <div
      className={styles.progressRing}
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg viewBox="0 0 56 56" aria-hidden="true" focusable="false">
        <circle className={styles.progressRingTrack} cx="28" cy="28" r={radius} />
        <circle
          className={styles.progressRingFill}
          cx="28"
          cy="28"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - value / 100)}
        />
      </svg>
      <span className={styles.progressRingValue} aria-hidden="true">
        {value}%
      </span>
    </div>
  );
}

/**
 * Pink progress bar with a heart at the current progress. The track uses the blush line
 * colour so the unfilled part shows on both the page background and white cards. The heart
 * is drawn (not an emoji) so it looks the same on every phone and stays brand pink.
 */
function ProgressBar({
  percent,
  label,
  tone = "pink",
}: {
  percent: number;
  label?: string;
  /** Fill and heart colour: brand pink, or berry to tell a second bar apart. */
  tone?: "pink" | "berry";
}) {
  const value = Math.max(0, Math.min(100, percent));
  return (
    <div
      className={`${styles.progressBar} ${tone === "berry" ? styles.progressBerry : ""}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      style={{ "--progress": `${value}%` } as React.CSSProperties}
    >
      <div className={styles.progressTrack}>
        <div className={styles.progressFill} />
      </div>
      <svg className={styles.progressHeart} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.9 4.5 6.6 4.5c2.1 0 3.9 1.1 5.4 3.1 1.5-2 3.3-3.1 5.4-3.1 3.7 0 5.7 3.9 4.2 7.3C19.5 16.4 12 21 12 21z" />
      </svg>
    </div>
  );
}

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

  // Phones: the gift box is a drawer from the left, opened from a floating cart button.
  const [cartOpen, setCartOpen] = useState(false);
  const cartCloseRef = useRef<HTMLButtonElement | null>(null);
  const cartFabRef = useRef<HTMLButtonElement | null>(null);
  const switchBoxRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!cartOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cartCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCartOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const fab = cartFabRef.current;
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
      // Back to the cart button that opened it.
      fab?.focus();
    };
  }, [cartOpen]);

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

  // Nothing left to check out (last item removed, or holds expired): close the drawer.
  useEffect(() => {
    if (!hasCheckoutSelection) setCartOpen(false);
  }, [hasCheckoutSelection]);

  // The "switch basket" notice appears near the top; if the giver is further down the
  // page, bring it into view (and focus its first button) so they see why nothing opened.
  useEffect(() => {
    if (!pendingSwitch) return;
    const box = switchBoxRef.current;
    if (!box) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    box.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [pendingSwitch]);

  function openCart() {
    setView("basket");
    setCartOpen(true);
  }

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
                    {data.personalShopper.deliveryOnlyMode
                      ? "Delivery covered"
                      : "Personal Shopper & Delivery covered"}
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

        {(data.monthlyGoal || multipleBaskets) && (
          // Side by side at every width (one takes the full row when it's alone).
          <div
            className={`${styles.progressPanel} ${data.monthlyGoal && multipleBaskets ? styles.progressPanelTwo : ""}`}
          >
            {data.monthlyGoal && (
              <section className={styles.progressStat} aria-label="Monthly goal">
                <span className={styles.progressStatLabel}>This month&apos;s goal</span>
                <span className={styles.progressStatValue}>
                  {formatKobo(data.monthlyGoal.giftedKobo)}
                  <span className={styles.progressStatOf}> of {formatKobo(data.monthlyGoal.goalKobo)}</span>
                </span>
                <ProgressBar percent={data.monthlyGoal.progressPercent} label="Monthly goal progress" />
              </section>
            )}
            {multipleBaskets && (
              <section className={styles.progressStat} aria-label="Overall progress">
                <span className={styles.progressStatLabel}>All baskets</span>
                <span className={styles.progressStatValue}>
                  {data.overallProgressPercent}%<span className={styles.progressStatOf}> gifted</span>
                </span>
                <ProgressBar percent={data.overallProgressPercent} label="All baskets progress" tone="berry" />
              </section>
            )}
          </div>
        )}

        {pendingSwitch && (
          <section
            ref={switchBoxRef}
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
                  className={styles.basketCard}
                  onClick={() => void openBasket(basket)}
                >
                  <div className={styles.basketCardTop}>
                    <div className={styles.basketCardHeading}>
                      {basket.id === data.defaultBasketId && (
                        <span className={styles.startBadge}>Start here</span>
                      )}
                      <h3 className={styles.basketName}>{basket.name}</h3>
                    </div>
                    <ProgressRing percent={basket.progressPercent} label={`${basket.name} progress`} />
                  </div>
                  <p className={styles.basketMeta}>
                    {/* The store only when it isn't already the basket's name. */}
                    {basket.storeName && basket.storeName !== basket.name ? `${basket.storeName} · ` : ""}
                    {basket.items.length} {basket.items.length === 1 ? "item" : "items"}
                    {basket.fullyFunded ? " · fully gifted" : ""}
                    {basket.personalShopper.eligible
                      ? ` · delivery ${formatKobo(basket.personalShopper.feeKobo)} optional`
                      : ""}
                  </p>
                  <div className={styles.basketCardFooter}>
                    <span className={styles.redeemTag}>{REDEEM_TAG_LABELS[basket.redeemTag]}</span>
                    <span className={styles.basketArrow} aria-hidden="true">
                      <svg viewBox="0 0 24 24" focusable="false">
                        <path d="M5 12h13M13 6l6 6-6 6" />
                      </svg>
                    </span>
                  </div>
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
                <div className={styles.basketCardTop}>
                  <div className={styles.overallProgress}>
                    <p className={styles.basketMeta}>
                      {selectedBasket.storeName && selectedBasket.storeName !== selectedBasket.name
                        ? `From ${selectedBasket.storeName} · `
                        : ""}
                      {selectedBasket.progressPercent}% gifted
                    </p>
                    <span className={styles.redeemTag}>{REDEEM_TAG_LABELS[selectedBasket.redeemTag]}</span>
                  </div>
                  <ProgressRing percent={selectedBasket.progressPercent} label={`${selectedBasket.name} progress`} />
                </div>
              )}

              {data.items.length === 0 ? (
                <div className={styles.emptyCard}>
                  <p>
                    No items are available to gift right now. Check back soon.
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
              id="gift-box"
              className={`${styles.checkoutPanel} ${cartOpen ? styles.checkoutPanelOpen : ""}`}
              aria-labelledby="cart-heading"
            >
              <div className={styles.cartHeader}>
                <h2 id="cart-heading" className={styles.cartTitle}>
                  Your gift box
                </h2>
                <span className={styles.cartCount}>
                  {cartCount} / {data.cart.maxItems}
                </span>
                <button
                  ref={cartCloseRef}
                  type="button"
                  className={styles.cartClose}
                  aria-label="Close gift box"
                  onClick={() => setCartOpen(false)}
                >
                  ✕
                </button>
              </div>

              {!hasCheckoutSelection ? (
                <div className={styles.emptyCart}>
                  <p>
                    Tap <strong>Gift this</strong> on any item to hold it for{" "}
                    {data.holdMinutes} minutes while you check out.
                  </p>

                  {data.personalShopper.alreadyCovered && (
                    <p className={styles.coveredNote}>
                      {data.personalShopper.deliveryOnlyMode
                        ? "Delivery is already covered for this restock."
                        : "Personal Shopper & Delivery is already covered for this restock."}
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
                          {data.personalShopper.deliveryOnlyMode
                            ? "Add Delivery"
                            : "Add Personal Shopper & Delivery"}
                          <span className={styles.shopperTotal}>
                            {formatKobo(data.personalShopper.feeKobo)}
                          </span>
                        </strong>

                        <span className={styles.shopperBreakdown}>
                          {!data.personalShopper.deliveryOnlyMode && (
                            <span>
                              <span>Personal concierge</span>
                              <strong>
                                {formatKobo(
                                  data.personalShopper.conciergeFeeKobo,
                                )}
                              </strong>
                            </span>
                          )}

                          <span>
                            <span>
                              {data.personalShopper.deliveryOnlyMode
                                ? "Nationwide delivery"
                                : "Doorstep delivery"}
                            </span>
                            <strong>
                              {formatKobo(data.personalShopper.deliveryFeeKobo)}
                            </strong>
                          </span>
                        </span>

                        <span className={styles.shopperHint}>
                          {data.personalShopper.deliveryOnlyMode
                            ? `${data.personalShopper.storeName} will pack and deliver her basket straight to her doorstep.`
                            : `A concierge at ${data.personalShopper.storeName} will shop for her and deliver her basket straight to her doorstep.`}
                        </span>
                      </span>
                    </label>
                  )}

                  {data.personalShopper.alreadyCovered && (
                    <p className={styles.coveredNote}>
                      {data.personalShopper.deliveryOnlyMode
                        ? "Delivery is already covered for this restock."
                        : "Personal Shopper & Delivery is already covered for this restock."}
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
                              aria-controls="service-fee-why"
                              aria-label="Why is there a service fee?"
                              title="Why is there a service fee?"
                              onClick={() => setShowFeeWhy((prev) => !prev)}
                            >
                              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                                <circle cx="12" cy="12" r="9.5" />
                                <path d="M12 11v5.5" />
                                <circle cx="12" cy="7.6" r="0.6" className={styles.whyDot} />
                              </svg>
                            </button>
                          </dt>
                          <dd className={styles.feeItems}>
                            {formatKobo(displayServiceFeeKobo)}
                          </dd>
                        </div>

                        {showFeeWhy && (
                          <div id="service-fee-why" className={styles.whyBox}>
                            100% of the item price goes to her store as Care
                            Credits. This small fee covers payment processing
                            and running Gumdrup, and includes VAT.
                          </div>
                        )}
                      </>
                    )}

                    {wantsPersonalShopper && (
                      <>
                        {!data.personalShopper.deliveryOnlyMode && (
                          <div className={styles.totalRow}>
                            <dt className={styles.feeItems}>
                              Personal Shopper concierge
                            </dt>
                            <dd className={styles.feeItems}>
                              {formatKobo(data.personalShopper.conciergeFeeKobo)}
                            </dd>
                          </div>
                        )}
                        <div className={styles.totalRow}>
                          <dt className={styles.feeItems}>
                            {data.personalShopper.deliveryOnlyMode
                              ? "Nationwide delivery"
                              : "Doorstep delivery"}
                          </dt>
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

      {cartOpen && (
        <button
          type="button"
          className={styles.cartBackdrop}
          aria-label="Close gift box"
          onClick={() => setCartOpen(false)}
        />
      )}

      {hasCheckoutSelection && (
        <button
          ref={cartFabRef}
          type="button"
          className={`${styles.cartFab} ${cartOpen ? styles.cartFabHidden : ""}`}
          tabIndex={cartOpen ? -1 : undefined}
          aria-controls="gift-box"
          aria-expanded={cartOpen}
          aria-label={`Open gift box, ${cartCount} ${cartCount === 1 ? "item" : "items"}`}
          onClick={openCart}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M3 4h2l2.4 10.2a1.5 1.5 0 0 0 1.5 1.1h8.3a1.5 1.5 0 0 0 1.4-1l2-6.3H6.2" />
            <circle cx="9.5" cy="19.5" r="1.4" />
            <circle cx="17" cy="19.5" r="1.4" />
          </svg>
          {/* Re-keyed so the count bumps each time an item is added. */}
          <span key={cartCount} className={styles.cartFabCount}>
            {cartCount}
          </span>
        </button>
      )}
    </div>
  );
}
