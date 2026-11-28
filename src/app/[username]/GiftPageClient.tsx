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

export function GiftPageClient({
  initialData,
  topCarerBadge = null,
  giverStreakMessage = null,
  prefillEmail = null,
  prefillProductIds = [],
}: GiftPageClientProps) {
  const [data, setData] = useState<GiftPageData>(initialData);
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

  async function refreshList() {
    try {
      const response = await fetch(
        `/api/gifts/${encodeURIComponent(data.username)}`,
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
    data.items.every(
      (item) => item.state === "gifted" || item.state === "covered_by_rollover",
    );

  const wantsPersonalShopper =
    includePersonalShopper && data.personalShopper.eligible;
  const displayPersonalShopperFeeKobo = wantsPersonalShopper
    ? data.personalShopper.feeKobo
    : 0;
  const displayTotalKobo =
    data.cart.itemsSubtotalKobo +
    data.cart.serviceFeeKobo +
    displayPersonalShopperFeeKobo;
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
        <section className={styles.heroCard} aria-label="Recipient care list">
          {data.headerImageUrl ? (
            <div className={styles.bannerWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={data.headerImageUrl}
                alt={`${data.displayName}'s care list banner`}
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
                    {topCarerBadge.cyclesCount === 1 ? "cycle" : "cycles"}
                  </span>
                )}
              </div>
            )}

            <h1 className={styles.title}>
              {data.displayName}&apos;s care basket
            </h1>
            <p className={styles.subtitle}>Pick one or more items below.</p>

            <div className={styles.scheduleRow}>
              <span>
                Gifting closes{" "}
                <strong>{formatCalendarDate(data.giftingCutoffDate)}</strong>
              </span>
              <span aria-hidden="true">·</span>
            </div>

            {data.nextPackageNotice && (
              <p className={styles.noticeBanner} role="status">
                {data.rolloverReason === "cycle_filled"
                  ? `This cycle's basket is already filled — your gift will roll over to ${data.displayName}'s next cycle.`
                  : `This cycle's gifting window has closed — your gift will roll over to ${data.displayName}'s next cycle.`}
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

        <div className={styles.workspace}>
          <section
            className={styles.itemsSection}
            aria-labelledby="items-heading"
          >
            <div className={styles.sectionHeader}>
              <h2 id="items-heading" className={styles.sectionTitle}>
                Items she picked
              </h2>
              <span className={styles.sectionMeta}>
                {data.items.length} {data.items.length === 1 ? "item" : "items"}
              </span>
            </div>

            {data.items.length === 0 ? (
              <div className={styles.emptyCard}>
                <p>
                  She hasn&apos;t added items to her care list yet. Check back
                  soon.
                </p>
              </div>
            ) : allGifted ? (
              <div className={styles.emptyCard} role="status">
                <p>
                  {data.displayName}&apos;s basket for this cycle is completely
                  filled. Any future gift will roll over to her next cycle.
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
                              {item.quantity} × {formatKobo(item.unitPriceKobo)}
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

                        {item.state === "covered_by_rollover" && (
                          <span className={styles.giftedBadge}>
                            Covered from last cycle
                          </span>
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
                {data.personalShopper.eligible && (
                  <div className={styles.personalShopperCard}>
                    <div>
                      <strong>
                        Personal Shopper &amp; Delivery ·{" "}
                        {formatKobo(data.personalShopper.feeKobo)}
                      </strong>
                      <p className={styles.fieldHint}>
                        Concierge{" "}
                        {formatKobo(data.personalShopper.conciergeFeeKobo)} +
                        Doorstep delivery{" "}
                        {formatKobo(data.personalShopper.deliveryFeeKobo)} — a
                        dedicated concierge at {data.personalShopper.storeName}{" "}
                        shops &amp; delivers her basket straight to her door.
                      </p>
                    </div>
                    <button
                      type="button"
                      className={styles.personalShopperBtn}
                      onClick={() => setIncludePersonalShopper(true)}
                    >
                      Add Personal Shopper
                    </button>
                  </div>
                )}
                {data.personalShopper.alreadyCovered && (
                  <p className={styles.coveredNote}>
                    Personal Shopper &amp; Delivery is already covered for this
                    cycle.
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
                    <span>
                      <strong>
                        Add Personal Shopper &amp; Delivery (
                        {formatKobo(data.personalShopper.feeKobo)})
                      </strong>
                      <span
                        className={styles.fieldHint}
                        style={{ display: "block" }}
                      >
                        Concierge{" "}
                        {formatKobo(data.personalShopper.conciergeFeeKobo)} +
                        Doorstep delivery{" "}
                        {formatKobo(data.personalShopper.deliveryFeeKobo)} — a
                        concierge at {data.personalShopper.storeName} shops and
                        delivers her basket directly to her door.
                      </span>
                    </span>
                  </label>
                )}

                {data.personalShopper.alreadyCovered && (
                  <p className={styles.coveredNote}>
                    Personal Shopper &amp; Delivery is already covered for this
                    cycle.
                  </p>
                )}

                <dl className={styles.totals}>
                  {cartCount > 0 && (
                    <>
                      <div className={styles.totalRow}>
                        <dt>Care Credits funded (100%)</dt>
                        <dd>{formatKobo(data.cart.itemsSubtotalKobo)}</dd>
                      </div>

                      <div className={styles.totalRow}>
                        <dt className={styles.feeLabel}>
                          <span>Service fee</span>
                          <button
                            type="button"
                            className={styles.whyButton}
                            aria-expanded={showFeeWhy}
                            onClick={() => setShowFeeWhy((prev) => !prev)}
                          >
                            Why?
                          </button>
                        </dt>
                        <dd>{formatKobo(data.cart.serviceFeeKobo)}</dd>
                      </div>

                      {showFeeWhy && (
                        <div className={styles.whyBox}>
                          100% of your item subtotal goes into her Care Credits
                          (0% commission taken from partner stores, ₦0 packaging
                          or delivery fees). This small service charge covers
                          payment processing and running Gumdrup.
                        </div>
                      )}
                    </>
                  )}

                  {wantsPersonalShopper && (
                    <>
                      <div className={styles.totalRow}>
                        <dt>Personal Shopper concierge</dt>
                        <dd>
                          {formatKobo(data.personalShopper.conciergeFeeKobo)}
                        </dd>
                      </div>
                      <div className={styles.totalRow}>
                        <dt>Doorstep delivery</dt>
                        <dd>
                          {formatKobo(data.personalShopper.deliveryFeeKobo)}
                        </dd>
                      </div>
                    </>
                  )}

                  <div className={`${styles.totalRow} ${styles.grandTotalRow}`}>
                    <dt>Total</dt>
                    <dd>{formatKobo(displayTotalKobo)}</dd>
                  </div>
                </dl>

                <div className={styles.transparencyBox} role="note">
                  <p>
                    <strong>Brand &amp; item flexibility:</strong> If her chosen
                    brand or item isn&apos;t available in-store, she&apos;s free
                    to pick another brand or self-care item she loves with her
                    Care Credits.
                  </p>
                  <p>
                    <strong>Partial basket top-up:</strong> If her full basket
                    isn&apos;t covered before her cycle starts, she can still
                    redeem everything funded so far and simply cover any
                    remaining balance at the counter.
                  </p>
                </div>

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
                        Count my cycles anonymously towards her Top Carer (your
                        name stays hidden)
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
                      placeholder="Take it easy this week — thinking of you."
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
                      Remind me before {data.displayName}&apos;s next cycle so I
                      can gift again. You can unsubscribe anytime.
                    </span>
                  </label>

                  {remindNextCycle && (
                    <div className={styles.field}>
                      <label htmlFor="giver-whatsapp" className={styles.label}>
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
                        Optional — receive a one-tap WhatsApp reminder alongside
                        email. Kept private and never shared with her.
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
      </main>
    </div>
  );
}
