import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./not-found.module.css";

export default function NotFound() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={102}
            height={44}
            priority
            className={styles.brandLogo}
          />
        </Link>
        <ThemeToggle variant="surface" />
      </header>

      <main className={styles.main}>
        <section className={styles.card} aria-labelledby="not-found-heading">
          <div className={styles.illustrationWrap}>
            <Image
              src="/images/not-found-box.webp"
              alt="An illustration of a torn Gumdrup care box with a loose pink ribbon and cozy care items peeking out"
              width={880}
              height={660}
              priority
              sizes="(max-width: 600px) 90vw, 440px"
              className={styles.illustration}
            />
          </div>

          <span className={styles.eyebrow}>404 · Page not found</span>

          <h1 id="not-found-heading" className={styles.title}>
            Oops — this care box got lost on the way.
          </h1>

          <p className={styles.copy}>
            The page or Gumdrup link you&apos;re looking for doesn&apos;t exist,
            may have moved, or is currently set to private.
          </p>

          <div className={styles.actions}>
            <Link href="/" className={styles.primaryButton}>
              Back to home
            </Link>
            <Link href="/my-list" className={styles.secondaryButton}>
              Create my list
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
