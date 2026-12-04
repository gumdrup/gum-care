import Image from "next/image";
import Link from "next/link";

import { PublicFooter } from "@/components/PublicPageShell";
import { RequestStoreModalTrigger } from "@/components/RequestStoreModalTrigger";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getControlAppUrl, getStoreAppUrl, isWaitlistMode } from "@/lib/env";

import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import { getSettings } from "@/lib/settings/service";
import { getLandingShowcaseData } from "@/lib/stores/products";
import { LandingFaq, type FaqItem } from "./LandingFaq";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const FALLBACK_PACK_ITEMS = [
  {
    id: "fallback-pads",
    name: "Gentle hydrating cleanser",
    description:
      "Everyday skincare from verified partner beauty stores around you.",
    photoUrl: "",
  },
  {
    id: "fallback-heat",
    name: "Leave-in hair conditioner",
    description:
      "Daily hair care and moisture picked straight from your store's shelves.",
    photoUrl: "",
  },
  {
    id: "fallback-tea",
    name: "Nourishing body butter",
    description: "Rich body care ready for your monthly restock.",
    photoUrl: "",
  },
  {
    id: "fallback-choco",
    name: "Daily SPF moisturiser",
    description: "The exact products you already use, added to your basket.",
    photoUrl: "",
  },
];

function buildLandingFaqs(__settings: AppSettings): FaqItem[] {
  return [
    {
      question: "How does store credit and the Care Pass work?",
      answer:
        "Each basket is tied to one partner beauty store. When someone covers an item, 100% of the item price goes to that store and becomes your Care Credits there. Your credit is store-bound, so you spend it at the store that holds it. At walk-in stores, show your Care Pass QR code (or 6-character code) at the counter and confirm the till total with a single-use 4-digit PIN. If your till total is higher than your credit, you pay the difference at the counter.",
    },
    {
      question: "How do the restock day and monthly goal work?",
      answer:
        "You choose the restock day you want to refill—every month or every 2 months—and Gumdrup sets a gifting cutoff shortly before it. You can also set an optional monthly goal to show friends the total you are asking them to cover. Your baskets can add up to more than your goal, and you can update either one anytime.",
    },
    {
      question: "Can I collect in store, have it delivered, or both?",
      answer:
        "It depends on the store and your basket settings. Stores that accept walk-ins let you collect in store with your Care Pass, or use Personal Shopper delivery if you keep the Personal Shopper switch on for that basket. Delivery-only stores fulfil through Personal Shopper only.",
    },
    {
      question:
        "What if I don't spend all my credit, or a product is out of stock?",
      answer:
        "Nothing is lost. Your Care Credits are held in naira at that store, not locked to one item. Any unspent credit rolls over to your next restock at the same store. If a product is out of stock, you can swap it in your basket or spend your credit on anything else that store carries.",
    },
    {
      question:
        "Will friends or strangers ever see my address or phone number?",
      answer:
        "Never. Your street address, neighbourhood, and phone number stay private. Anyone with your link sees only your name, gifting cutoff date, optional monthly goal, and the items in your baskets. Your address and phone are only shared with a store concierge if a Personal Shopper delivery is booked.",
    },
    {
      question:
        "What if only part of my basket is covered — or I want to fund it myself?",
      answer:
        "You can still use every naira covered so far and pay any extra at the counter. You can also use 'Set aside for myself' anytime to pre-fund Care Credits at your store ahead of your restock day.",
    },
    {
      question: "How do fees and optional Personal Shopper delivery work?",
      answer: `Givers pay a small service fee and stores pay 0% commission, so the full item price goes to your store credit. On eligible baskets, a friend or you can add a Personal Shopper delivery so a store concierge shops your basket and sends it to your door. A concierge fee applies and is shown clearly at checkout along with the delivery cost.`,
    },
  ];
}

function DelicateBow({ tone }: { tone: "peach" | "pink" | "lavender" }) {
  const toneClass =
    tone === "peach"
      ? styles.motifPeach
      : tone === "lavender"
        ? styles.motifLavender
        : styles.motifPink;

  return (
    <svg
      width="32"
      height="22"
      viewBox="0 0 36 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${styles.bowIcon} ${toneClass}`}
    >
      <path d="M18 11 C13 4, 4 5, 5 11 C6 15, 13 14, 18 11 Z" />
      <path d="M18 11 C23 4, 32 5, 31 11 C30 15, 23 14, 18 11 Z" />
      <circle cx="18" cy="11" r="2.2" />
      <path d="M16.5 13 L12.5 21" />
      <path d="M19.5 13 L23.5 21" />
    </svg>
  );
}

function TinyHeart({ className }: { className?: string }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </svg>
  );
}

export default async function HomePage() {
  const [actor, showcase, settings] = await Promise.all([
    getAuthenticatedActor().catch(() => null),
    getLandingShowcaseData(4).catch(() => ({
      partnerCities: [] as string[],
      showcaseItems: [] as Array<{ id: string; name: string; description: string; photoUrl: string }>,
    })),
    getSettings().catch(() => DEFAULT_SETTINGS),
  ]);
  const { partnerCities } = showcase;
  const landingFaqs = buildLandingFaqs(settings);
  const waitlistMode = isWaitlistMode();

  const isAdmin = actor?.role === "root" || actor?.role === "location_admin";
  const actorEmailNorm = actor?.email.trim().toLowerCase() ?? "";
  let isPartnerStaff = Boolean(actor && actor.role === "root");
  if (actor && !isPartnerStaff && actorEmailNorm) {
    isPartnerStaff = await getDb()
      .then((db) =>
        getCollections(db).partnerStores.findOne(
          {
            active: true,
            $or: [{ staffEmails: actorEmailNorm }, { managerEmail: actorEmailNorm }],
          },
          { projection: { _id: 1 } },
        ),
      )
      .then(Boolean)
      .catch(() => false);
  }
  const showcaseItems =
    showcase.showcaseItems.length > 0
      ? showcase.showcaseItems
      : FALLBACK_PACK_ITEMS;

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <main className={styles.main}>
      {/* =================================================================
          1. FULL-BLEED BLUSH STUDIO HERO (Glamorise-inspired minimalism)
         ================================================================= */}
      <section className={styles.hero} aria-labelledby="hero-heading">
        <header className={styles.navbar}>
          <nav className={styles.navSide} aria-label="Page sections">
            <a href="#how-it-works" className={styles.navLink}>
              How it works
            </a>
            <a href="#inside-the-pack" className={styles.navLink}>
              Inside the basket
            </a>
          </nav>

          <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup"
              width={108}
              height={47}
              priority
              className={styles.brandLogo}
            />
          </Link>

          <nav
            className={`${styles.navSide} ${styles.navSideRight}`}
            aria-label="Account navigation"
          >
            {actor ? (
              <>
                {isAdmin && (
                  <a href={getControlAppUrl()} className={styles.navLink}>
                    Admin
                  </a>
                )}
                {isPartnerStaff && (
                  <a href={getStoreAppUrl()} className={styles.navLink}>
                    Partner portal
                  </a>
                )}
                <Link href="/my-list" className={styles.navLink}>
                  My list
                </Link>
                <form action={handleSignOut} className={styles.inlineForm}>
                  <button type="submit" className={styles.navLinkButton}>
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <>
                <Link href="/auth/signin" className={styles.navLink}>
                  {waitlistMode ? "Join waitlist" : "Sign in"}
                </Link>
                <Link
                  href={waitlistMode ? "/auth/signin" : "/my-list"}
                  className={styles.navLinkEmphasis}
                >
                  Build basket
                </Link>
              </>
            )}
          </nav>
        </header>

        <div className={styles.heroStage}>
          <div className={styles.heroCopy}>
            <span className={styles.heroEyebrow}>
              Social gifting for her monthly care
            </span>
            <h1 id="hero-heading" className={styles.heroTitle}>
              Her care, <em>covered</em>.
            </h1>
            <p className={styles.heroLead}>
              Build a basket of the skincare, hair care, and body care you
              actually use. Friends and family chip in online, and you collect
              in store with your Care Pass or have it delivered.
            </p>
            <div className={styles.heroActions}>
              <Link
                href={!actor && waitlistMode ? "/auth/signin" : "/my-list"}
                className={styles.heroButton}
              >
                {actor ? "Open my list" : "Build my basket"}
              </Link>
              {!actor && (
                <Link
                  href={waitlistMode ? "/partner-with-us" : "/auth/signin"}
                  className={
                    waitlistMode
                      ? styles.heroSecondaryButton
                      : styles.heroSecondaryLink
                  }
                >
                  {waitlistMode ? "I own a beauty store" : "Sign in"}
                </Link>
              )}
            </div>
          </div>

          <div className={styles.heroImageFrame}>
            <Image
              src="/images/hero-blush-editorial.webp"
              alt="Two smiling women in cream and champagne-beige outfits sitting side-by-side on a soft blush studio floor beside a blush canvas tote holding skincare essentials"
              width={1376}
              height={1028}
              priority
              sizes="100vw"
              className={styles.heroPhoto}
            />
          </div>
        </div>
      </section>

      {actor && (
        <section className={styles.sessionStrip} aria-label="Signed-in account">
          <div className={styles.sessionInfo}>
            <span className={styles.sessionBadge}>
              {actor.role.replace("_", " ")}
            </span>
            <span className={styles.sessionEmail}>{actor.email}</span>
          </div>
          {isAdmin && (
            <div className={styles.sessionLinks}>
              <a href={getControlAppUrl()} className={styles.stripLink}>
                Admin overview
              </a>
              {actor.role === "root" && (
                <a
                  href={`${getControlAppUrl()}/settings`}
                  className={styles.stripButton}
                >
                  Settings
                </a>
              )}
            </div>
          )}
        </section>
      )}

      {/* =================================================================
          2. 50/50 EDGE-TO-EDGE EDITORIAL SPLIT — INSIDE THE PACK
         ================================================================= */}
      <section
        id="inside-the-pack"
        className={styles.splitSection}
        aria-labelledby="care-pack-heading"
      >
        <div className={styles.splitMedia}>
          <Image
            src="/images/care-pack-still-life.webp"
            alt="A sunlit flat-lay of skincare, hair care, and body care essentials—including a frosted cleanser pump, serum dropper, hair mask jar, body butter tub, face towel, and blush tote—on warm travertine stone and blush linen"
            fill
            sizes="(max-width: 900px) 100vw, 50vw"
            className={styles.splitPhoto}
          />
        </div>

        {/* Scalloped editorial seal straddling the 50/50 seam */}
        <div className={styles.seamSeal} aria-hidden="true">
          <svg viewBox="0 0 120 120" className={styles.sealSvg}>
            <path
              d="M60 4 C66 4, 69 9, 75 11 C81 12, 87 9, 92 14 C97 18, 96 25, 100 30 C104 35, 111 36, 113 42 C115 48, 111 54, 113 60 C115 66, 115 72, 113 78 C111 84, 104 85, 100 90 C96 95, 97 102, 92 106 C87 111, 81 108, 75 109 C69 111, 66 116, 60 116 C54 116, 51 111, 45 109 C39 108, 33 111, 28 106 C23 102, 24 95, 20 90 C16 85, 9 84, 7 78 C5 72, 9 66, 7 60 C5 54, 5 48, 7 42 C9 36, 16 35, 20 30 C24 25, 23 18, 28 14 C33 9, 39 12, 45 11 C51 9, 54 4, 60 4 Z"
              className={styles.sealBg}
            />
          </svg>
          <span className={styles.sealText}>
            CARE
            <br />
            GIFT
            <br />
            REPEAT
          </span>
        </div>

        <div className={`${styles.splitCopyPanel} ${styles.splitCopyLavender}`}>
          <div className={styles.splitCopyInner}>
            <span className={styles.microLabel}>Picked by you</span>
            <h2 id="care-pack-heading" className={styles.editorialHeading}>
              Your monthly restock, taken off your plate.
            </h2>
            <DelicateBow tone="pink" />
            <p className={styles.editorialBody}>
              Skincare, hair care, and body care—plus optional period care where
              stocked—from partner beauty stores near you.
            </p>
            <Link href="/my-list" className={styles.editorialCta}>
              Build your basket
            </Link>
          </div>
        </div>
      </section>

      {/* Live catalogue horizontal showcase directly below the editorial split */}
      <section
        className={styles.catalogueBand}
        aria-label="Available basket items"
      >
        <div className={styles.container}>
          <div className={styles.centeredHeaderTight}>
            <span className={styles.microLabel}>What goes in a basket</span>
          </div>
          <div className={styles.catalogueRow}>
            {showcaseItems.map((item) => (
              <article key={item.id} className={styles.catalogueTile}>
                {item.photoUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={item.photoUrl}
                    alt={item.name}
                    className={styles.catalogueThumb}
                  />
                ) : (
                  <div
                    className={styles.catalogueThumbFallback}
                    aria-hidden="true"
                  >
                    <TinyHeart className={styles.motifPink} />
                  </div>
                )}
                <h3 className={styles.catalogueName}>{item.name}</h3>
                {item.description && (
                  <p className={styles.catalogueDesc}>{item.description}</p>
                )}
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================
          3. CENTERED "MADE TO UNWIND" BAND — THREE WAYS TO PAY
         ================================================================= */}
      <section className={styles.unwindBand} aria-labelledby="ways-heading">
        <div className={styles.container}>
          <div className={styles.centeredHeader}>
            <span className={styles.microLabel}>Your basket, your way</span>
            <h2 id="ways-heading" className={styles.editorialHeading}>
              Her monthly restock, <em>handled</em>.
            </h2>
            <TinyHeart className={styles.motifPink} />
          </div>

          <div className={styles.threeColumns}>
            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>
                Friends &amp; Family
              </span>
              <h3 className={styles.columnTitle}>No more guessing</h3>
              <p className={styles.columnText}>
                Share your link or a single basket link so friends pay toward
                the exact products you use.
              </p>
            </div>

            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>
                Set aside for myself
              </span>
              <h3 className={styles.columnTitle}>Pre-fund ahead of time</h3>
              <p className={styles.columnText}>
                Add Care Credits at your store ahead of your restock day
                whenever you want.
              </p>
            </div>

            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>Personal Shopper</span>
              <h3 className={styles.columnTitle}>In store or delivered</h3>
              <p className={styles.columnText}>
                Depending on the store, walk in with your Care Pass, book
                Personal Shopper delivery, or both.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =================================================================
          4. STRIPED-FRAME "BUILD YOUR BASKET" 3-STEP CANVAS (Image 2 hero motif)
         ================================================================= */}
      <section
        id="how-it-works"
        className={styles.stripedBand}
        aria-labelledby="how-it-works-heading"
      >
        {/* Crisp flat SVG vertical blush-and-cream stripes (zero CSS gradients) */}
        <svg className={styles.stripePatternBg} aria-hidden="true">
          <defs>
            <pattern
              id="gumdrup-blush-stripes"
              width="64"
              height="64"
              patternUnits="userSpaceOnUse"
            >
              <rect width="32" height="64" className={styles.stripeLight} />
              <rect
                x="32"
                width="32"
                height="64"
                className={styles.stripeBlush}
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#gumdrup-blush-stripes)" />
        </svg>

        <div className={styles.stripedInner}>
          <div className={styles.stepsCanvas}>
            <div className={styles.canvasTitleRow}>
              <TinyHeart className={styles.motifPink} />
              <h2 id="how-it-works-heading" className={styles.editorialHeading}>
                How it works
              </h2>
              <TinyHeart className={styles.motifLavender} />
            </div>

            <ol className={styles.stepsRow}>
              <li className={styles.stepCol}>
                <DelicateBow tone="peach" />
                <span className={styles.microLabel}>Step one</span>
                <p className={styles.stepText}>
                  Pick a partner beauty store, fill your basket, and choose your
                  restock day and monthly goal.
                </p>
              </li>

              <li className={styles.stepCol}>
                <DelicateBow tone="pink" />
                <span className={styles.microLabel}>Step two</span>
                <p className={styles.stepText}>
                  Share your link so friends chip in—or set aside Care Credits
                  yourself.
                </p>
              </li>

              <li className={styles.stepCol}>
                <DelicateBow tone="lavender" />
                <span className={styles.microLabel}>Step three</span>
                <p className={styles.stepText}>
                  Collect in store with your Care Pass, or book Personal Shopper
                  delivery.
                </p>
              </li>
            </ol>

            <Link href="/my-list" className={styles.editorialCta}>
              Get started
            </Link>
          </div>
        </div>
      </section>

      {/* =================================================================
          5. 50/50 EDGE-TO-EDGE EDITORIAL SPLIT — FOR PARTNERS & FRIENDS
         ================================================================= */}
      <section
        className={`${styles.splitSection} ${styles.splitReverse}`}
        aria-labelledby="givers-heading"
      >
        <div className={styles.splitMedia}>
          <Image
            src="/images/gifting-moment.webp"
            alt="A smiling woman in an off-white linen shirt carrying a blush canvas tote bag in a sunlit modern beauty store lined with skincare and hair care shelves while looking at her phone"
            fill
            sizes="(max-width: 900px) 100vw, 50vw"
            className={styles.splitPhoto}
          />
        </div>

        <div className={`${styles.splitCopyPanel} ${styles.splitCopyBlush}`}>
          <div className={styles.splitCopyInner}>
            <span className={styles.microLabel}>
              For partners, friends &amp; family
            </span>
            <h2 id="givers-heading" className={styles.editorialHeading}>
              Stop guessing what she uses.
            </h2>
            <TinyHeart className={styles.motifPink} />
            <p className={styles.editorialBody}>
              She picks the exact skincare, hair care, and body care she already
              buys. Open her Gumdrup link, cover one item or her whole basket,
              leave a note, or add Personal Shopper delivery.
            </p>

            <ul className={styles.editorialPoints}>
              <li>No account needed to gift</li>
              <li>Optional reminder before her next restock day</li>
              <li>Show up consistently to earn her Top Carer spot</li>
            </ul>
          </div>
        </div>
      </section>

      {/* =================================================================
          6. PRIVACY-FIRST STRIP & LIVE OPEN CITIES BAR
         ================================================================= */}
      <section className={styles.privacyBand} aria-labelledby="privacy-heading">
        <div className={styles.container}>
          <div className={styles.centeredHeader}>
            <span className={styles.microLabel}>Privacy first, always</span>
            <h2 id="privacy-heading" className={styles.editorialHeading}>
              Share your link freely, keep your details private.
            </h2>
          </div>

          <div className={styles.privacyRow}>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Private address</h3>
              <p className={styles.columnText}>
                Friends never see your city, neighbourhood, street address, or
                phone number—only your name, goal, and baskets.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Your schedule</h3>
              <p className={styles.columnText}>
                Pick your restock day and optional monthly goal. Once a basket
                is filled, new gifts roll smoothly to your next restock.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Who showed up</h3>
              <p className={styles.columnText}>
                Past Baskets &amp; Notes and Top Carer highlight who showed up
                for you, never ranking friends by naira spent.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Full control</h3>
              <p className={styles.columnText}>
                No cards stored on file, one-click reminder opt-out, and delete
                your data anytime.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Partner store cities bar */}
      <section className={styles.citiesBar} aria-labelledby="cities-heading">
        <div className={styles.container}>
          <span id="cities-heading" className={styles.microLabel}>
            {waitlistMode
              ? "Onboarding partner beauty stores across Nigeria"
              : "Partner beauty stores live in"}
          </span>
          <div className={styles.citiesNames}>
            {waitlistMode ? (
              ["Lagos", "Abuja", "Port Harcourt", "Nationwide"].map((cityName) => (
                <span key={cityName} className={styles.cityName}>
                  {cityName}
                </span>
              ))
            ) : partnerCities.length > 0 ? (
              partnerCities.map((cityName) => (
                <span key={cityName} className={styles.cityName}>
                  {cityName}
                </span>
              ))
            ) : (
              <span className={styles.cityName}>Abuja</span>
            )}
          </div>
          {waitlistMode && (
            <p className={styles.waitlistLine}>
              Own a beauty store or pharmacy?{" "}
              <Link href="/partner-with-us" className={styles.inlineLink}>
                Partner with us →
              </Link>
            </p>
          )}
          <p className={styles.waitlistLine}>
            Want your favourite beauty store on Gumdrup?{" "}
            <RequestStoreModalTrigger className={styles.inlineLink} />
          </p>
        </div>
      </section>

      {/* =================================================================
          7. FAQ ACCORDION
         ================================================================= */}
      <section className={styles.faqBand} aria-labelledby="faq-heading">
        <div className={styles.containerNarrow}>
          <div className={styles.centeredHeader}>
            <span className={styles.microLabel}>Questions &amp; answers</span>
            <h2 id="faq-heading" className={styles.editorialHeading}>
              Everything you might be wondering.
            </h2>
          </div>

          <LandingFaq items={landingFaqs} />
        </div>
      </section>

      {/* =================================================================
          8. EDITORIAL CLOSING CTA & FOOTER
         ================================================================= */}
      <section className={styles.closingBand} aria-labelledby="cta-heading">
        <div className={styles.containerNarrow}>
          <span className={styles.microLabel}>Ready in two minutes</span>
          <h2 id="cta-heading" className={styles.closingHeading}>
            Get your next restock <em>covered</em>.
          </h2>
          <p className={styles.editorialBodyCentered}>
            Build your basket now — no account needed until you&apos;re ready to
            publish.
          </p>
          <div className={styles.closingActions}>
            <Link href="/my-list" className={styles.editorialCta}>
              {actor ? "Open my list" : "Build my basket"}
            </Link>
          </div>
        </div>
      </section>

      <PublicFooter showHistoryLink={Boolean(actor)} showThemeToggle />
    </main>
  );
}
