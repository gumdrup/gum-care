"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PackagingSelector } from "@/components/PackagingSelector";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { GiftPageData } from "@/lib/gifting/service";
import { formatKobo } from "@/lib/money";
import styles from "./gift-page.module.css";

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
  const [includePersonalShopper, setIncludePersonalShopper] = useState(false);
  const [selectedPackagingId, setSelectedPackagingId] = useState<string | null>(
    () =>
      initialData.cart.defaultPackagingOptionId ??
      initialData.packagingOptions[0]?.id ??
      null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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
      const response = await fetch(`/api/gifts/${encodeURIComponent(data.username)}`, {
        cache: "no-store",
      });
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
        setStatusMessage(payload.error ?? "Could not reserve that item right now.");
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

    const needsPackagingChoice =
      !data.packagingCovered && data.packagingOptions.length > 0;
    const effectivePackagingOption = needsPackagingChoice
      ? data.packagingOptions.find((o) => o.id === selectedPackagingId) ??
        data.packagingOptions[0] ??
        null
      : null;

    if (needsPackagingChoice && !effectivePackagingOption) {
      setFormError("Choose a packaging option before paying.");
      return;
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
            packagingOptionId:
              data.cart.lines.length > 0
                ? effectivePackagingOption?.id
                : undefined,
            includePersonalShopper: wantsPersonalShopper,
            email: email.trim(),
            remindNextCycle,
          }),
        },
      );
      const payload = await response.json();
      if (!response.ok) {
        setFormError(payload.error ?? "Could not start payment. Please try again.");
        await refreshList();
        return;
      }

      if (typeof payload.checkoutUrl === "string" && payload.checkoutUrl.length > 0) {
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
      (item) =>
        item.state === "gifted" || item.state === "covered_by_rollover",
    );

  const activePackagingOption =
    !data.packagingCovered && data.packagingOptions.length > 0
      ? data.packagingOptions.find((o) => o.id === selectedPackagingId) ??
        data.packagingOptions[0] ??
        null
      : null;
  const displayPackagingFeeKobo =
    cartCount > 0 && !data.packagingCovered && activePackagingOption
      ? activePackagingOption.priceKobo
      : 0;
  const isFirstContributor =
    cartCount > 0 &&
    (data.cart.deliveryIncluded ||
      (!data.packagingCovered && activePackagingOption !== null));
  const wantsPersonalShopper =
    includePersonalShopper && data.personalShopper.eligible;
  const displayPersonalShopperFeeKobo = wantsPersonalShopper
    ? data.personalShopper.feeKobo
    : 0;
  const displayTotalKobo =
    data.cart.itemsSubtotalKobo +
    data.cart.serviceFeeKobo +
    data.cart.deliveryFeeKobo +
    displayPackagingFeeKobo +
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
            <div className={styles.pillRow}>
              <span className={styles.zonePill}>
                {data.city} · {data.zone}
              </span>
              {data.deliveryCovered && (
                <span className={styles.coveredPill}>
                  {data.selectedPackaging
                    ? `Packaging (${data.selectedPackaging.name}) & delivery covered`
                    : "Packaging & delivery already covered"}
                </span>
              )}
              {topCarerBadge && (
                <span className={styles.coveredPill}>
                  Top Carer: {topCarerBadge.displayName} · {topCarerBadge.cyclesCount}{" "}
                  {topCarerBadge.cyclesCount === 1 ? "cycle" : "cycles"}
                </span>
              )}
            </div>

            <h1 className={styles.title}>{data.displayName}&apos;s care list</h1>
            <p className={styles.subtitle}>
              Pick one or more items below. Gumdrup wraps everything discreetly and
              delivers it straight to her door — no account needed.
            </p>

            <div className={styles.scheduleRow}>
              <span>
                Ships around <strong>{formatCalendarDate(data.shipDate)}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Gifting closes{" "}
                <strong>{formatCalendarDate(data.giftingCutoffDate)}</strong>
              </span>
            </div>

            {data.nextPackageNotice && (
              <p className={styles.noticeBanner} role="status">
                Gifting for her current box has closed — any item you pick now goes
                straight into her next care package.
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
          <section className={styles.itemsSection} aria-labelledby="items-heading">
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
                <p>She hasn&apos;t added items to her care list yet. Check back soon.</p>
              </div>
            ) : allGifted ? (
              <div className={styles.emptyCard}>
                <p>
                  Every item on {data.displayName}&apos;s list for this package has
                  already been gifted.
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
                        <div className={styles.itemPhotoFallback} aria-hidden="true">
                          G
                        </div>
                      )}
                    </div>

                    <div className={styles.itemContent}>
                      <div className={styles.itemTop}>
                        <h3 className={styles.itemName}>{item.name}</h3>
                        <span className={styles.itemPrice}>
                          {formatKobo(item.priceKobo)}
                        </span>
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

          <aside className={styles.checkoutPanel} aria-labelledby="cart-heading">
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
                        Cover a dedicated concierge at{" "}
                        {data.personalShopper.storeName} to shop &amp; deliver
                        her basket straight to her door.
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
                {data.deliveryCovered && (
                  <p className={styles.coveredNote}>
                    {data.selectedPackaging
                      ? `${data.selectedPackaging.name} packaging and delivery are already covered for this basket — you'll only pay for the items you choose and the service fee.`
                      : "Packaging and delivery are already covered for this basket — you'll only pay for the items you choose and the service fee."}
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
                            <span className={styles.cartItemName}>{line.name}</span>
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
                      <span className={styles.fieldHint} style={{ display: "block" }}>
                        A concierge at {data.personalShopper.storeName} shops
                        and delivers her basket directly to her door.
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

                {cartCount > 0 &&
                  !data.packagingCovered &&
                  data.packagingOptions.length > 0 && (
                    <PackagingSelector
                      options={data.packagingOptions}
                      selectedId={activePackagingOption?.id ?? null}
                      onSelect={setSelectedPackagingId}
                    />
                  )}

                {data.packagingCovered && data.selectedPackaging && (
                  <p className={styles.coveredNote}>
                    Packaging ({data.selectedPackaging.name}) and delivery are
                    already covered for this basket.
                  </p>
                )}

                <dl className={styles.totals}>
                  {cartCount > 0 && (
                    <>
                      <div className={styles.totalRow}>
                        <dt>Products</dt>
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
                          It covers sourcing, quality checks, and running
                          Gumdrup so her care basket arrives on time.
                        </div>
                      )}

                      {!data.packagingCovered && activePackagingOption && (
                        <div className={styles.totalRow}>
                          <dt>Packaging ({activePackagingOption.name})</dt>
                          <dd>{formatKobo(displayPackagingFeeKobo)}</dd>
                        </div>
                      )}

                      {data.cart.deliveryIncluded && (
                        <div className={styles.totalRow}>
                          <dt>Delivery</dt>
                          <dd>{formatKobo(data.cart.deliveryFeeKobo)}</dd>
                        </div>
                      )}
                    </>
                  )}

                  {wantsPersonalShopper && (
                    <div className={styles.totalRow}>
                      <dt>Personal Shopper &amp; Delivery</dt>
                      <dd>{formatKobo(displayPersonalShopperFeeKobo)}</dd>
                    </div>
                  )}

                  <div className={`${styles.totalRow} ${styles.grandTotalRow}`}>
                    <dt>Total</dt>
                    <dd>{formatKobo(displayTotalKobo)}</dd>
                  </div>
                </dl>

                {isFirstContributor && (
                  <p className={styles.firstContributorNote} role="note">
                    You&apos;re the first to contribute! Your checkout also
                    covers the packaging and delivery of this care basket, so it
                    can be sent to her even if nobody else contributes. Future
                    contributors will only pay for the items they choose.
                  </p>
                )}

                <form className={styles.checkoutForm} onSubmit={handleCheckout} noValidate>
                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>How should she see this gift?</legend>
                    <div className={styles.togglePair}>
                      <button
                        type="button"
                        className={
                          !anonymous ? styles.toggleOptionActive : styles.toggleOption
                        }
                        onClick={() => setAnonymous(false)}
                      >
                        Show my name
                      </button>
                      <button
                        type="button"
                        className={
                          anonymous ? styles.toggleOptionActive : styles.toggleOption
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
                    <span className={styles.fieldHint}>
                      Shared digitally inside her paid basket &amp; Care History
                      — never printed.
                    </span>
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
                      onChange={(e) => setEmail(e.target.value)}
                      className={styles.input}
                    />
                    <span className={styles.fieldHint}>
                      For your payment receipt only — never shared with her.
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
                      Send me an email reminder before {data.displayName}&apos;s next
                      package so I can gift again. You can unsubscribe anytime.
                    </span>
                  </label>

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
