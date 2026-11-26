import Image from "next/image";
import Link from "next/link";

import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  const isAdmin = actor?.role === "root" || actor?.role === "location_admin";

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <main className={styles.main}>
      <section className={styles.hero} aria-labelledby="hero-heading">
        <header className={styles.navbar}>
          <Link href="/" className={styles.brandLockup}>
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup logo"
              width={44}
              height={26}
              priority
              className={styles.brandLogo}
            />
            <span className={styles.brand}>Gumdrup</span>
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
                  Create my list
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
                Create my list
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
          {actor.role === "root" && (
            <div className={styles.sessionLinks}>
              <Link href="/admin" className={styles.ghostButton}>
                Admin overview
              </Link>
              <Link href="/admin/settings" className={styles.primaryButton}>
                Configurable settings
              </Link>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
