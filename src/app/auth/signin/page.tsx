import Image from "next/image";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { SignInForm } from "./SignInForm";
import styles from "./signin.module.css";
import Link from "next/link";

export const dynamic = "force-dynamic";

function sanitizeCallbackUrl(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return "/";
  }
  return value;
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
      callbackUrl === "/" && actor.role !== "user" ? "/admin" : callbackUrl,
    );
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="signin-heading">
        <header className={styles.header}>
          <div className={styles.brandRow}>
            <div className={styles.brandLockup}>
              <Link href="/">
                <Image
                  src="/brand/logo-mark-md.png"
                  alt="Gumdrup"
                  width={148 / 2}
                  height={64 / 2}
                  priority
                  className={styles.brandLogo}
                />
              </Link>
            </div>
            <ThemeToggle variant="bg" />
          </div>
          <h1 id="signin-heading" className={styles.title}>
            Sign in
          </h1>
          <p className={styles.subtitle}>
            Continue with Google, or get a 6-digit code sent to your email.
          </p>
        </header>

        <SignInForm callbackUrl={callbackUrl} initialError={errorParam} />
      </section>
    </main>
  );
}
