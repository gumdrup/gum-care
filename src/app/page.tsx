import Image from "next/image";
import Link from "next/link";

import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { formatKobo } from "@/lib/money";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import { getSettings } from "@/lib/settings/service";
import { listPartnerStores } from "@/lib/stores/service";
import { listApprovedProductsForStores } from "@/lib/stores/products";
import { LandingFaq, type FaqItem } from "./LandingFaq";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const FALLBACK_PACK_ITEMS = [
  {
    id: "fallback-pads",
    name: "Soft cotton pads",
    description:
      "Gentle day & overnight comfort from trusted partner stores near you.",
    photoUrl: "",
  },
  {
    id: "fallback-heat",
    name: "Soothing heat patches",
    description: "Quiet cramp relief you can tuck under clothes all day.",
    photoUrl: "",
  },
  {
    id: "fallback-tea",
    name: "Ginger herbal tea",
    description: "Warming caffeine-free blends made to calm and unwind.",
    photoUrl: "",
  },
  {
    id: "fallback-choco",
    name: "Rich dark chocolate",
    description: "A sweet treat waiting for you on your monthly care run.",
    photoUrl: "",
  },
];

function buildLandingFaqs(settings: AppSettings): FaqItem[] {
  const feePercentLabel = `${settings.serviceFeePercent}%`;
  const feeFloorLabel = formatKobo(settings.serviceFeeMinKobo);

  return [
    {
      question: "How do Gumdrup Care Credits and the Care Pass work?",
      answer:
        "Every item someone gifts from your basket converts 100% into your Gumdrup Care Credits. Whenever you're ready, walk into any participating partner store, show your Care Pass QR code (or 6-character code), confirm the till total with a single-use 4-digit PIN, and walk out with your essentials — ready whenever you need them.",
    },
    {
      question:
        "Will friends or strangers ever see my home address or phone number?",
      answer:
        "Never. Your location, delivery area, home address, and phone number stay strictly private. Anyone with your link sees only your name, your gifting cutoff date, and the items you picked. Your address and phone are only ever unlocked for a store concierge if Personal Shopper & Delivery is booked.",
    },
    {
      question: "Are my period dates shown on my public link?",
      answer: `No. Gumdrup uses your private cycle dates solely to time your gifting window. Givers never see your cycle dates or length.`,
    },
    {
      question:
        "What if I don't spend all my Care Credits this cycle, or an item is out of stock?",
      answer:
        "Nothing is ever trapped or wasted. Any unspent Care Credits automatically roll into your next cycle and mark matching items as Covered from last cycle. And if a specific brand or item isn't on the shelf in-store, you're free to pick another brand or self-care item you love with your Care Credits.",
    },
    {
      question:
        "What if only part of my basket gets funded — or I want to set aside funds myself?",
      answer:
        "You can still redeem every naira funded so far and simply top up any remaining balance at the counter. You can also use 'Set aside for myself' anytime (when you have some extra cash) to pre-fund items into your Care Credits ahead of your cycle — with no stored card and zero auto-charges.",
    },
    {
      question: "How do fees and optional Personal Shopper & Delivery work?",
      answer: `Givers pay only a simple ${feePercentLabel} service charge (${feeFloorLabel} minimum floor) with ₦0 packaging fees, ₦0 delivery fees, and 0% commission taken from partner stores. If your basket is curated from a single partner store, a loved one — or you — can optionally add Personal Shopper & Delivery (Fee varies depending on location) so a store concierge shops your basket and delivers it straight to your door.`,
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
  const [actor, allPartnerStores, settings] = await Promise.all([
    getAuthenticatedActor().catch(() => null),
    listPartnerStores().catch(() => []),
    getSettings().catch(() => DEFAULT_SETTINGS),
  ]);
  const partnerStores = allPartnerStores.filter((s) => s.active);
  const landingFaqs = buildLandingFaqs(settings);

  const approvedStoreProducts =
    partnerStores.length > 0
      ? await listApprovedProductsForStores(
          partnerStores.map((s) => s.id),
        ).catch(() => [])
      : [];

  const partnerCities = Array.from(
    new Set(partnerStores.map((s) => s.city.trim()).filter(Boolean)),
  );

  const isAdmin = actor?.role === "root" || actor?.role === "location_admin";
  const showcaseItems =
    approvedStoreProducts.length > 0
      ? approvedStoreProducts.slice(0, 6).map((item) => ({
          id: item.id,
          name: item.brandName ? `${item.name} (${item.brandName})` : item.name,
          description: item.description,
          photoUrl: item.photoUrl,
        }))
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
              Inside the pack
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
                  <Link href="/admin" className={styles.navLink}>
                    Admin
                  </Link>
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
                  Sign in
                </Link>
                <Link href="/my-list" className={styles.navLinkEmphasis}>
                  Create list
                </Link>
              </>
            )}
          </nav>
        </header>

        <div className={styles.heroStage}>
          <div className={styles.heroCopy}>
            <span className={styles.heroEyebrow}>
              Social period care, reimagined
            </span>
            <h1 id="hero-heading" className={styles.heroTitle}>
              Care baskets made to feel <em>soft</em> &amp; supported.
            </h1>
            <p className={styles.heroLead}>
              Curate your essentials from partner stores near you, share one
              link with the people who love you, and redeem in seconds with your
              Gumdrup Care Pass — or book a Personal Shopper to your door.
            </p>
            <div className={styles.heroActions}>
              <Link href="/my-list" className={styles.heroButton}>
                {actor ? "Open my list" : "Create my list"}
              </Link>
              {!actor && (
                <Link href="/auth/signin" className={styles.heroSecondaryLink}>
                  Sign in
                </Link>
              )}
            </div>
          </div>

          <div className={styles.heroImageFrame}>
            <Image
              src="/images/hero-blush-editorial.webp"
              alt="Two smiling women in cozy cream and champagne-peach loungewear pajamas sitting warmly back-to-back on a seamless soft blush studio floor"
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
              <Link href="/admin" className={styles.stripLink}>
                Admin overview
              </Link>
              {actor.role === "root" && (
                <Link href="/admin/settings" className={styles.stripButton}>
                  Settings
                </Link>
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
            alt="A sunlit vanity flat-lay on travertine and blush linen featuring cotton period care wrapped in blush tissue, herbal tea, a knit hot-water bottle, dark chocolate, and a minimal canvas tote bag"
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
            <span className={styles.microLabel}>Curated by you</span>
            <h2 id="care-pack-heading" className={styles.editorialHeading}>
              Care runs made for slow mornings &amp; softer cycles.
            </h2>
            <DelicateBow tone="pink" />
            <p className={styles.editorialBody}>
              Everyday period essentials, soothing warmth, and sweet treats from
              verified partner stores near you—picked by you, redeemable at any
              participating store with your Care Pass.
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
        aria-label="Available care pack items"
      >
        <div className={styles.container}>
          <div className={styles.centeredHeaderTight}>
            <span className={styles.microLabel}>What goes inside</span>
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
              Effortless <em>&ldquo;care-time&rdquo;</em> in-store or at your
              door.
            </h2>
            <TinyHeart className={styles.motifPink} />
          </div>

          <div className={styles.threeColumns}>
            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>
                Friends &amp; Family
              </span>
              <h3 className={styles.columnTitle}>Gifted with love</h3>
              <p className={styles.columnText}>
                Share one personal link so loved ones can fund items and leave a
                kind digital note.
              </p>
            </div>

            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>
                Set aside for myself
              </span>
              <h3 className={styles.columnTitle}>Pre-fund ahead of time</h3>
              <p className={styles.columnText}>
                Got a stipend or extra cash? Earmark items into your Care
                Credits early so everything is safely waiting when your cycle
                arrives.
              </p>
            </div>

            <div className={styles.columnBlock}>
              <span className={styles.microLabelAccent}>Personal Shopper</span>
              <h3 className={styles.columnTitle}>Optional doorstep delivery</h3>
              <p className={styles.columnText}>
                Rather stay in? You or a loved one can add Personal Shopper
                &amp; Delivery on any single-store basket and have a store
                concierge deliver to your door.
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
                Build your basket
              </h2>
              <TinyHeart className={styles.motifLavender} />
            </div>

            <ol className={styles.stepsRow}>
              <li className={styles.stepCol}>
                <DelicateBow tone="peach" />
                <span className={styles.microLabel}>Step one</span>
                <p className={styles.stepText}>
                  Enter your location to browse partner stores near you and
                  curate your care basket.
                </p>
              </li>

              <li className={styles.stepCol}>
                <DelicateBow tone="pink" />
                <span className={styles.microLabel}>Step two</span>
                <p className={styles.stepText}>
                  Share your link with loved ones—or set aside Care Credits for
                  yourself anytime before your cycle window closes.
                </p>
              </li>

              <li className={styles.stepCol}>
                <DelicateBow tone="lavender" />
                <span className={styles.microLabel}>Step three</span>
                <p className={styles.stepText}>
                  Redeem in 15 seconds with your Care Pass QR &amp; 4-digit PIN
                  at any partner store—or let a Personal Shopper deliver.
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
            alt="A smiling woman carrying a blush canvas tote bag in a sunlit boutique wellness store while looking at her phone"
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
              Show up effortlessly, every single cycle.
            </h2>
            <TinyHeart className={styles.motifPink} />
            <p className={styles.editorialBody}>
              No guessing brands or forgetting dates. Ask for her Gumdrup link,
              fund one item or her entire basket, leave a digital note, or
              surprise her with a Personal Shopper &amp; Delivery.
            </p>

            <ul className={styles.editorialPoints}>
              <li>No account required to gift</li>
              <li>Optional next-cycle reminder with one-tap refill</li>
              <li>Consistency across cycles earns her Top Carer spot</li>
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
              Share your link freely, keep your life private.
            </h2>
          </div>

          <div className={styles.privacyRow}>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Private location</h3>
              <p className={styles.columnText}>
                Givers never see your city, neighbourhood area, street address,
                or phone number—only your name and basket.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Private cycle</h3>
              <p className={styles.columnText}>
                Period dates stay completely private. Once a cycle is covered,
                any new gift rolls smoothly into your next cycle.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>No price tags</h3>
              <p className={styles.columnText}>
                Your list builder and care history show who showed up for
                you—never naira amounts.
              </p>
            </div>
            <div className={styles.privacyCol}>
              <h3 className={styles.privacyHeading}>Full control</h3>
              <p className={styles.columnText}>
                No cards stored on file, one-click reminder opt-out, and instant
                data deletion anytime.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Partner store cities bar */}
      <section className={styles.citiesBar} aria-labelledby="cities-heading">
        <div className={styles.container}>
          <span id="cities-heading" className={styles.microLabel}>
            Partner stores live in
          </span>
          <div className={styles.citiesNames}>
            {partnerCities.length > 0 ? (
              partnerCities.map((cityName) => (
                <span key={cityName} className={styles.cityName}>
                  {cityName}
                </span>
              ))
            ) : (
              <span className={styles.cityName}>Abuja</span>
            )}
          </div>
          <p className={styles.waitlistLine}>
            Prefer another pharmacy or wellness store nearby?{" "}
            <Link href="/my-list" className={styles.inlineLink}>
              Request your favourite store →
            </Link>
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
            Your next cycle deserves to feel <em>softer</em>.
          </h2>
          <p className={styles.editorialBodyCentered}>
            Build your basket now — no account needed until you&apos;re ready to
            publish.
          </p>
          <div className={styles.closingActions}>
            <Link href="/my-list" className={styles.editorialCta}>
              {actor ? "Open my list" : "Create my list"}
            </Link>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrandCol}>
            <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={94}
                height={41}
                className={styles.brandLogo}
              />
            </Link>
            <p className={styles.footerTagline}>
              Period care, gifted by the people who love you.
            </p>
          </div>

          <nav className={styles.footerNav} aria-label="Footer navigation">
            <Link href="/my-list" className={styles.footerLink}>
              Create my list
            </Link>
            <Link href="/partner-with-us" className={styles.footerLink}>
              Partner with us
            </Link>
            <Link href="/contact" className={styles.footerLink}>
              Contact us
            </Link>
            <Link href="/terms" className={styles.footerLink}>
              Terms of use
            </Link>
            <Link href="/privacy" className={styles.footerLink}>
              Privacy policy
            </Link>
            <Link href="/refund-policy" className={styles.footerLink}>
              Refund policy
            </Link>
            <Link href="/auth/signin" className={styles.footerLink}>
              Sign in
            </Link>
            {actor && (
              <Link href="/my-list/history" className={styles.footerLink}>
                Care history &amp; privacy
              </Link>
            )}
            <a
              href="https://instagram.com/gumdrupcare"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.footerLink}
            >
              Instagram
            </a>
            <a
              href="https://tiktok.com/@gumdrupcare"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.footerLink}
            >
              TikTok
            </a>
            <ThemeToggle variant="surface" />
          </nav>
        </div>

        <div className={styles.footerBottom}>
          <p className={styles.footerCopy}>
            © {new Date().getFullYear()} Heracules Design &amp; Tech Ltd.
            Gumdrup is a product of Heracules Design &amp; Tech Ltd · Built with
            care and privacy first.
          </p>
        </div>
      </footer>
    </main>
  );
}
