import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { originPolicyFromEnv, safeCallbackUrl } from "@/lib/security/origins";
import { SignInForm } from "./SignInForm";
import { WaitlistForm } from "./WaitlistForm";
import styles from "./signin.module.css";
import { getControlAppUrl, isWaitlistMode } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Same-site paths, or absolute URLs on the store/control apps (*.gumdrup.com). */
function sanitizeCallbackUrl(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return safeCallbackUrl(value, originPolicyFromEnv());
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const callbackUrl = sanitizeCallbackUrl(params.callbackUrl);
  const errorParam = Array.isArray(params.error)
    ? params.error[0]
    : params.error;

  const actor = await getAuthenticatedActor().catch(() => null);
  if (actor) {
    redirect(
      callbackUrl === "/" && actor.role !== "user" ? getControlAppUrl() : callbackUrl,
    );
  }

  const waitlistMode = isWaitlistMode();

  return (
    <main className={styles.splitPage}>
      {/* Left half (desktop): full-bleed cozy editorial photography */}
      <div className={styles.mediaPanel} aria-hidden="true">
        <Image
          src="/images/gifting-moment.webp"
          alt=""
          fill
          priority
          sizes="(max-width: 900px) 0vw, 50vw"
          className={styles.mediaPhoto}
        />
      </div>

      {/* Scalloped editorial seal straddling the 50/50 split on desktop */}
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

      {/* Right half: airy editorial sign-in canvas */}
      <section className={styles.formPanel} aria-labelledby="signin-heading">
        {/* Subtle blush vertical-stripe top accent bar on mobile */}
        <div className={styles.mobileStripeAccent} aria-hidden="true">
          <svg className={styles.stripeSvg}>
            <defs>
              <pattern
                id="signin-mobile-stripes"
                width="48"
                height="48"
                patternUnits="userSpaceOnUse"
              >
                <rect width="24" height="48" className={styles.stripeLight} />
                <rect x="24" width="24" height="48" className={styles.stripeBlush} />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#signin-mobile-stripes)" />
          </svg>
        </div>

        <div className={styles.formWrap}>
          <header className={styles.header}>
            <div className={styles.brandRow}>
              <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
                <Image
                  src="/brand/logo-mark-sm.png"
                  alt="Gumdrup"
                  width={98}
                  height={43}
                  priority
                  className={styles.brandLogo}
                />
              </Link>
              <ThemeToggle variant="surface" />
            </div>

            <div className={styles.headingBlock}>
              <span className={styles.microLabel}>
                {waitlistMode ? "Early access" : "Welcome back"}
              </span>
              <h1 id="signin-heading" className={styles.title}>
                {waitlistMode ? (
                  <>
                    Join the <em>Gumdrup</em> waitlist
                  </>
                ) : (
                  <>
                    Sign in to <em>Gumdrup</em>
                  </>
                )}
              </h1>
              <p className={styles.subtitle}>
                {waitlistMode
                  ? "We're onboarding partner beauty stores right now. Leave your details and we'll let you in first."
                  : "Continue with Google, or get a 6-digit code sent to your email."}
              </p>
            </div>
          </header>

          {waitlistMode ? (
            <WaitlistForm />
          ) : (
            <SignInForm callbackUrl={callbackUrl} initialError={errorParam} />
          )}

          <footer className={styles.footerPrompt}>
            {waitlistMode ? (
              <>
                <span>Own a beauty store?</span>{" "}
                <Link href="/partner-with-us" className={styles.inlineLink}>
                  Partner with us →
                </Link>
              </>
            ) : (
              <>
                <span>New to Gumdrup?</span>{" "}
                <Link href="/my-list" className={styles.inlineLink}>
                  Create my list →
                </Link>
              </>
            )}
          </footer>
        </div>
      </section>
    </main>
  );
}
