import Image from "next/image";
import Link from "next/link";

import { ThemeToggle } from "@/components/ThemeToggle";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listCatalogueProducts } from "@/lib/catalogue/service";
import { listOpenCities } from "@/lib/location/cities";
import { LandingFaq, type FaqItem } from "./LandingFaq";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const FALLBACK_PACK_ITEMS = [
  {
    id: "fallback-pads",
    name: "Soft cotton sanitary pads",
    description: "Gentle, breathable day and overnight protection in the brand you actually use.",
    photoUrl: "",
  },
  {
    id: "fallback-heat",
    name: "Soothing heat patches",
    description: "Long-lasting cramp relief you can tuck under clothes on busy days.",
    photoUrl: "",
  },
  {
    id: "fallback-tea",
    name: "Ginger & hibiscus herbal tea",
    description: "Warming caffeine-free blends to calm bloating and unwind.",
    photoUrl: "",
  },
  {
    id: "fallback-choco",
    name: "Rich dark chocolate",
    description: "A little comfort treat tucked right into your monthly pack.",
    photoUrl: "",
  },
];

const LANDING_FAQS: FaqItem[] = [
  {
    question: "Will friends or strangers ever see my home address or phone number?",
    answer:
      "Never. Your street address, landmark, delivery note, and phone number stay strictly private. Anyone with your link sees only your name, your city neighbourhood zone (like Wuse II or Lekki), your target ship date, and the items you picked. Your phone and street address are shared solely with your assigned local dispatcher for delivery.",
  },
  {
    question: "Are my period dates shown on my public link?",
    answer:
      "No. Gumdrup uses your private cycle dates solely to calculate a target ship date a few days before your period begins. Givers only ever see that ship date—never your cycle dates or cycle length.",
  },
  {
    question: "What if I want to pay for my basket myself—or split it with friends?",
    answer:
      "You're in full control. On My Basket, you can choose Friends / Family, Both, or Me. Picking Me keeps your public link completely private and pauses friend reminders. Picking Me or Both also lets you opt into one gentle email about 10 days before your ship date to pay for any unpaid items yourself—with no stored card and zero automatic charges.",
  },
  {
    question: "What happens if only part of my basket gets gifted?",
    answer:
      "We still pack and deliver every item that was paid for before your gifting cutoff. If you'd like to top up any remaining items yourself before dispatch, you can tick exactly what you want on Buy it for myself—or skip them completely.",
  },
  {
    question: "How do delivery fees work if multiple people gift me items?",
    answer:
      "Delivery is only charged once per care package. As soon as the first giver covers delivery for that cycle's pack, every other friend who adds an item to the same package pays zero delivery fee.",
  },
  {
    question: "What if someone gifts after the cutoff date, or I want to delete my data?",
    answer:
      "Any gift paid after this cycle's gifting cutoff rolls seamlessly into your next care package so nothing is wasted. And you can delete your list, address, phone number, and cycle dates anytime in one step from your History page.",
  },
];

export default async function HomePage() {
  const [actor, openCities, rawCatalogue] = await Promise.all([
    getAuthenticatedActor().catch(() => null),
    listOpenCities().catch(() => []),
    listCatalogueProducts().catch(() => []),
  ]);

  const isAdmin = actor?.role === "root" || actor?.role === "location_admin";
  const activeCatalogue = rawCatalogue.filter((item) => item.active).slice(0, 6);
  const showcaseItems =
    activeCatalogue.length > 0
      ? activeCatalogue.map((item) => ({
          id: item.id,
          name: item.name,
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
      <section className={styles.hero} aria-labelledby="hero-heading">
        <header className={styles.navbar}>
          <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup"
              width={110}
              height={48}
              priority
              className={styles.brandLogo}
            />
          </Link>

          <nav className={styles.navActions} aria-label="Primary navigation">
            {actor ? (
              <>
                {isAdmin && (
                  <Link href="/admin" className={styles.ghostButton}>
                    Admin
                  </Link>
                )}
                <form action={handleSignOut} className={styles.inlineForm}>
                  <button type="submit" className={styles.ghostButton}>
                    Sign out
                  </button>
                </form>
                <Link href="/my-list" className={styles.primaryButton}>
                  My list
                </Link>
              </>
            ) : (
              <>
                <Link href="/auth/signin" className={styles.ghostButton}>
                  Sign in
                </Link>
                <Link href="/my-list" className={styles.primaryButton}>
                  Create my list
                </Link>
              </>
            )}
          </nav>
        </header>

        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <h1 id="hero-heading" className={styles.heroTitle}>
              Period care, <span className={styles.highlight}>gifted</span> by
              the people who love you.
            </h1>

            <p className={styles.heroLead}>
              Pick the little things that make your cycle easier, share one
              link, and the people close to you pay for them. It all arrives at
              your door before your period starts.
            </p>

            <div className={styles.heroActions}>
              <Link href="/my-list" className={styles.heroCta}>
                {actor ? "Go to my list" : "Create my list"}
              </Link>
              {actor ? (
                <form action={handleSignOut} className={styles.inlineForm}>
                  <button type="submit" className={styles.heroSecondaryCta}>
                    Sign out
                  </button>
                </form>
              ) : (
                <Link href="/auth/signin" className={styles.heroSecondaryCta}>
                  Sign in
                </Link>
              )}
            </div>
          </div>

          <div className={styles.heroVisual}>
            <div className={styles.arch}>
              <Image
                src="/images/hero-morning-care.webp"
                alt="A smiling woman in bed looking at her phone beside a kraft gift bag, peach hot water bottle, pads, ginger tea, and dark chocolate"
                fill
                priority
                sizes="(max-width: 900px) 90vw, 460px"
                className={styles.archImage}
              />
            </div>

            <svg
              className={styles.leaves}
              viewBox="0 0 220 240"
              aria-hidden="true"
            >
              <path
                d="M110 236 C60 200 40 130 70 70 C130 90 160 160 110 236 Z"
                fill="#2F6B4F"
              />
              <path
                d="M110 236 C100 190 92 140 74 76"
                stroke="#8DB38A"
                strokeWidth="3"
                fill="none"
                strokeLinecap="round"
              />
              <path
                d="M118 236 C140 190 190 160 214 110 C150 100 110 150 118 236 Z"
                fill="#8DB38A"
              />
              <path
                d="M120 232 C140 190 170 150 208 116"
                stroke="#2F6B4F"
                strokeWidth="3"
                fill="none"
                strokeLinecap="round"
                opacity="0.6"
              />
              <path
                d="M104 236 C70 214 30 210 4 180 C50 168 100 190 104 236 Z"
                fill="#B7D0B0"
              />
            </svg>

            <span className={styles.dotTerra} aria-hidden="true" />
            <span className={styles.dotPeach} aria-hidden="true" />

            <div className={`${styles.card} ${styles.cardGift}`}>
              <div className={styles.cardIcon}>
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="9" width="18" height="12" rx="2" />
                  <path d="M12 9v12M3 13h18M12 9C9 9 7 7.5 8 6s4 0 4 3c0-3 3-4.5 4-3s-1 3-4 3" />
                </svg>
              </div>
              <div>
                <div className={styles.cardMuted}>Tunde just gifted</div>
                <div className={styles.cardStrong}>Heat patches</div>
              </div>
            </div>

            <div className={`${styles.card} ${styles.cardProgress}`}>
              <div className={styles.progressTop}>
                <span>Ada&apos;s care list</span>
                <span className={styles.progressCount}>4 of 6</span>
              </div>
              <div className={styles.progressTrack}>
                <div className={styles.progressFill} />
              </div>
              <div className={styles.cardStrong}>Gifted, with love</div>
            </div>

            <div className={styles.pill}>
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 8l-9-5-9 5v8l9 5 9-5z" />
                <path d="M3 8l9 5 9-5M12 13v8" />
              </svg>
              Ships in 6 days
            </div>
          </div>
        </div>

        <svg
          className={styles.wave}
          viewBox="0 0 1440 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 46 C240 100 480 6 720 36 C960 66 1200 100 1440 34 L1440 100 L0 100 Z"
            className={styles.waveBack}
          />
          <path
            d="M0 70 C260 104 520 40 760 62 C1000 84 1220 104 1440 62 L1440 100 L0 100 Z"
            className={styles.waveFront}
          />
        </svg>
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
              <Link href="/admin" className={styles.ghostButton}>
                Admin overview
              </Link>
              {actor.role === "root" && (
                <Link href="/admin/settings" className={styles.primaryButton}>
                  Configurable settings
                </Link>
              )}
            </div>
          )}
        </section>
      )}

      {/* 1. HOW IT WORKS */}
      <section
        className={styles.section}
        aria-labelledby="how-it-works-heading"
      >
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <span className={styles.sectionTag}>How Gumdrup works</span>
            <h2 id="how-it-works-heading" className={styles.sectionTitle}>
              Thoughtful care, timed to your cycle in three easy steps.
            </h2>
            <p className={styles.sectionLead}>
              No awkward hints, no wrong brands, and no rushing to the pharmacy
              when cramps hit.
            </p>
          </div>

          <ol className={styles.stepsGrid}>
            <li className={styles.stepCard}>
              <span className={`${styles.stepNumber} ${styles.stepTonePink}`}>
                01
              </span>
              <h3 className={styles.cardHeading}>Build your care basket</h3>
              <p className={styles.cardText}>
                Pick up to 6 essentials and comforts you actually love—from your
                preferred pads and heat patches to ginger tea and dark
                chocolate—and add your private cycle dates.
              </p>
            </li>

            <li className={styles.stepCard}>
              <span className={`${styles.stepNumber} ${styles.stepTonePeach}`}>
                02
              </span>
              <h3 className={styles.cardHeading}>Choose who pays</h3>
              <p className={styles.cardText}>
                Share one personal link (<code>gumdrup.com/yourname</code>) with
                your partner, friends, or family—or keep it private to pay for
                yourself, or mix both.
              </p>
            </li>

            <li className={styles.stepCard}>
              <span
                className={`${styles.stepNumber} ${styles.stepToneLavender}`}
              >
                03
              </span>
              <h3 className={styles.cardHeading}>Delivered before day one</h3>
              <p className={styles.cardText}>
                We source your items from vetted local vendors in your city,
                pack them with care, and deliver straight to your door a few
                days before your period starts.
              </p>
            </li>
          </ol>
        </div>
      </section>

      {/* 2. LIVE CARE PACK SHOWCASE */}
      <section
        className={styles.bandPanel}
        aria-labelledby="care-pack-heading"
      >
        <div className={styles.container}>
          <div className={styles.editorialSplit}>
            <div className={styles.editorialMedia}>
              <Image
                src="/images/care-pack-still-life.webp"
                alt="An open kraft Gumdrup care package on a sunlit linen table with cotton pads, a peach knit hot water bottle, dark chocolate, herbal tea, heating patches, and a handwritten care note"
                width={1200}
                height={896}
                sizes="(max-width: 900px) 100vw, 540px"
                className={styles.editorialImage}
              />
            </div>

            <div className={styles.editorialBody}>
              <span className={styles.sectionTagLight}>
                Inside a Gumdrup basket
              </span>
              <h2 id="care-pack-heading" className={styles.sectionTitle}>
                Curated comforts, picked by you—never a random box.
              </h2>
              <p className={styles.sectionLead}>
                Every woman&apos;s cycle feels different. Build your basket from
                everyday period essentials and soothing treats stocked locally
                in your city, and swap items whenever you like.
              </p>
              <Link href="/my-list" className={styles.sectionCta}>
                Build your basket
              </Link>
            </div>
          </div>

          <div className={styles.catalogueGrid}>
            {showcaseItems.map((item) => (
              <article key={item.id} className={styles.catalogueCard}>
                {item.photoUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={item.photoUrl}
                    alt={item.name}
                    className={styles.catalogueThumb}
                  />
                ) : (
                  <div className={styles.catalogueThumbFallback} aria-hidden="true">
                    <svg
                      width="26"
                      height="26"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                    </svg>
                  </div>
                )}
                <div className={styles.catalogueMeta}>
                  <h3 className={styles.catalogueName}>{item.name}</h3>
                  {item.description && (
                    <p className={styles.catalogueDesc}>{item.description}</p>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 3. THREE WAYS TO USE GUMDRUP */}
      <section className={styles.section} aria-labelledby="ways-heading">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <span className={styles.sectionTag}>Flexible by design</span>
            <h2 id="ways-heading" className={styles.sectionTitle}>
              Three ways to fill your basket.
            </h2>
            <p className={styles.sectionLead}>
              Switch anytime in one tap—whether your partner loves spoiling you
              or you prefer handling your own cycle quietly.
            </p>
          </div>

          <div className={styles.modesGrid}>
            <article className={styles.modeCard}>
              <span className={styles.modePill}>Friends &amp; Family</span>
              <h3 className={styles.cardHeading}>Gifted by the people who care</h3>
              <p className={styles.cardText}>
                Share your Gumdrup link and let your partner, best friend, or
                family pick one item—or cover your whole care pack. Delivery is
                only charged once per pack.
              </p>
            </article>

            <article className={`${styles.modeCard} ${styles.modeCardFeatured}`}>
              <span className={styles.modePillFeatured}>Both</span>
              <h3 className={styles.cardHeading}>Shared love, zero gaps</h3>
              <p className={styles.cardText}>
                Friends and family gift what they&apos;d like, and if anything
                is still left unpaid 10 days before ship date, you can opt into
                one gentle email to fill the gaps yourself.
              </p>
            </article>

            <article className={styles.modeCard}>
              <span className={styles.modePill}>Just Me</span>
              <h3 className={styles.cardHeading}>
                Self-care without a subscription
              </h3>
              <p className={styles.cardText}>
                Keep your link completely private and pause friend reminders.
                Get an optional monthly reminder before your period and pay only
                for the items you want—never auto-charged.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 4. PRIVACY-FIRST PROMISE */}
      <section
        className={styles.bandPanel}
        aria-labelledby="privacy-heading"
      >
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <span className={styles.sectionTagLight}>Privacy-first promise</span>
            <h2 id="privacy-heading" className={styles.sectionTitle}>
              Share your wish list without sharing your personal details.
            </h2>
            <p className={styles.sectionLead}>
              We built Gumdrup so you can share your link freely—even on social
              media—knowing your private details never leave your hands.
            </p>
          </div>

          <div className={styles.privacyGrid}>
            <article className={styles.privacyCard}>
              <div className={styles.privacyIcon} aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
              </div>
              <h3 className={styles.cardHeading}>Zone only, never your street</h3>
              <p className={styles.cardText}>
                Givers only see your city and neighbourhood zone (like Wuse II
                or Lekki). Your street address and phone stay strictly private.
              </p>
            </article>

            <article className={styles.privacyCard}>
              <div className={styles.privacyIcon} aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <path d="M16 2v4M8 2v4M3 10h18" />
                </svg>
              </div>
              <h3 className={styles.cardHeading}>Ship date, not period dates</h3>
              <p className={styles.cardText}>
                Your cycle dates are only used privately to schedule dispatch.
                Your public page displays a friendly target ship date instead.
              </p>
            </article>

            <article className={styles.privacyCard}>
              <div className={styles.privacyIcon} aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                </svg>
              </div>
              <h3 className={styles.cardHeading}>Thoughtfulness, never price tags</h3>
              <p className={styles.cardText}>
                Your list builder and care history show who showed up and their
                sweet notes—never naira amounts.
              </p>
            </article>

            <article className={styles.privacyCard}>
              <div className={styles.privacyIcon} aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 12l2 2 4-4" />
                  <circle cx="12" cy="12" r="10" />
                </svg>
              </div>
              <h3 className={styles.cardHeading}>Zero auto-charges, full control</h3>
              <p className={styles.cardText}>
                No cards are stored on file, reminders are opt-in and one-click
                cancellable, and you can delete your account data anytime.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 5. FOR PARTNERS, FRIENDS & FAMILY */}
      <section className={styles.section} aria-labelledby="givers-heading">
        <div className={styles.container}>
          <div className={`${styles.editorialSplit} ${styles.editorialReverse}`}>
            <div className={styles.editorialMedia}>
              <Image
                src="/images/gifting-moment.webp"
                alt="A smiling young woman in cream knit loungewear on a sunlit sofa opening her Gumdrup kraft care package and reading a handwritten blush-pink gift note"
                width={1200}
                height={896}
                sizes="(max-width: 900px) 100vw, 540px"
                className={styles.editorialImage}
              />
            </div>

            <div className={styles.editorialBody}>
              <span className={styles.sectionTag}>
                For partners, friends &amp; family
              </span>
              <h2 id="givers-heading" className={styles.sectionTitle}>
                Show up effortlessly—no guessing brands or forgetting dates.
              </h2>
              <p className={styles.sectionLead}>
                Want to care for someone you love without asking awkward
                questions? Ask for her Gumdrup link and make her month softer in
                under a minute.
              </p>

              <ul className={styles.giverHighlights}>
                <li className={styles.giverHighlightItem}>
                  <span className={styles.checkDot} aria-hidden="true" />
                  <div>
                    <strong>Gift one item or fill the whole pack</strong>
                    <p>
                      No account needed to gift. Pick what fits your budget and
                      add a personal note—or stay anonymous.
                    </p>
                  </div>
                </li>
                <li className={styles.giverHighlightItem}>
                  <span className={styles.checkDot} aria-hidden="true" />
                  <div>
                    <strong>Gentle next-cycle reminders</strong>
                    <p>
                      Tick one box at checkout to get a quiet reminder email
                      before her next ship date with a one-tap refill link.
                    </p>
                  </div>
                </li>
                <li className={styles.giverHighlightItem}>
                  <span className={styles.checkDot} aria-hidden="true" />
                  <div>
                    <strong>Streaks &amp; Top Carer recognition</strong>
                    <p>
                      Consistency counts—not how much you spend. Show up across
                      cycles to earn her Top Carer spot.
                    </p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 6. WHERE WE DELIVER (LIVE OPEN CITIES) */}
      <section className={styles.sectionTight} aria-labelledby="cities-heading">
        <div className={styles.container}>
          <div className={styles.citiesBox}>
            <div className={styles.citiesCopy}>
              <span className={styles.sectionTag}>Where we deliver</span>
              <h2 id="cities-heading" className={styles.sectionTitle}>
                Currently delivering in{" "}
                {openCities.length > 0
                  ? `${openCities.length} ${openCities.length === 1 ? "city" : "cities"}`
                  : "select Nigerian cities"}
                .
              </h2>
              <p className={styles.sectionLead}>
                Every Gumdrup care pack is fulfilled locally so items arrive
                fresh and right on time before your cycle begins.
              </p>
            </div>

            <div className={styles.citiesRight}>
              <div className={styles.cityPills}>
                {openCities.length > 0 ? (
                  openCities.map((city) => (
                    <span key={city.slug} className={styles.cityPill}>
                      <span className={styles.cityDot} aria-hidden="true" />
                      {city.name}
                    </span>
                  ))
                ) : (
                  <span className={styles.cityPill}>
                    <span className={styles.cityDot} aria-hidden="true" />
                    Abuja
                  </span>
                )}
              </div>
              <p className={styles.waitlistHint}>
                Not in your city yet?{" "}
                <Link href="/my-list" className={styles.textLink}>
                  Join the city waitlist →
                </Link>
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 7. FAQ ACCORDION */}
      <section className={styles.section} aria-labelledby="faq-heading">
        <div className={styles.containerNarrow}>
          <div className={styles.sectionIntroCentered}>
            <span className={styles.sectionTag}>Questions &amp; answers</span>
            <h2 id="faq-heading" className={styles.sectionTitle}>
              Everything you might be wondering.
            </h2>
          </div>

          <LandingFaq items={LANDING_FAQS} />
        </div>
      </section>

      {/* 8. CLOSING CTA BANNER */}
      <section className={styles.sectionTight} aria-labelledby="cta-heading">
        <div className={styles.container}>
          <div className={styles.closingCtaBox}>
            <h2 id="cta-heading" className={styles.closingTitle}>
              Your next cycle deserves to feel softer.
            </h2>
            <p className={styles.closingLead}>
              Build your care basket in two minutes—no account needed until
              you&apos;re ready to publish.
            </p>
            <div className={styles.closingActions}>
              <Link href="/my-list" className={styles.sectionCta}>
                {actor ? "Open my list" : "Create my list"}
              </Link>
              {!actor && (
                <Link href="/auth/signin" className={styles.closingSecondaryBtn}>
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrandCol}>
            <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={96}
                height={42}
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
            <Link href="/auth/signin" className={styles.footerLink}>
              Sign in
            </Link>
            {actor && (
              <Link href="/my-list/history" className={styles.footerLink}>
                Care history &amp; privacy
              </Link>
            )}
            <ThemeToggle variant="surface" />
          </nav>
        </div>

        <div className={styles.footerBottom}>
          <p className={styles.footerCopy}>
            © {new Date().getFullYear()} Gumdrup. Built with care and privacy
            first.
          </p>
        </div>
      </footer>
    </main>
  );
}
