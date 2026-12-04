import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./public-pages.module.css";

interface PublicPageShellProps {
  eyebrow: ReactNode;
  title: ReactNode;
  lead: string;
  meta?: string;
  wide?: boolean;
  children: ReactNode;
}

export function PublicFooter({
  showHistoryLink = false,
  showThemeToggle = false,
}: {
  showHistoryLink?: boolean;
  showThemeToggle?: boolean;
}) {
  return (
    <footer className={styles.footer}>
      <div className={styles.footerGrid}>
        <div className={styles.footerCol}>
          <Link href="/" className={styles.brandLink} aria-label="Gumdrup">
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup"
              width={90}
              height={39}
            />
          </Link>
          <p className={styles.proseMuted}>
            Her care, covered. Social gifting for her monthly restock. A product
            of <strong>Heracules Design &amp; Tech Ltd</strong>.
          </p>
        </div>

        <div className={styles.footerCol}>
          <h2 className={styles.footerColHeading}>Product</h2>
          <Link href="/my-list" className={styles.footerLink}>
            Build my basket
          </Link>
          <Link href="/partner-with-us" className={styles.footerLink}>
            Partner with us
          </Link>
          <Link href="/auth/signin" className={styles.footerLink}>
            Sign in
          </Link>
          {showHistoryLink && (
            <Link href="/my-list/history" className={styles.footerLink}>
              Care history &amp; privacy
            </Link>
          )}
        </div>

        <div className={styles.footerCol}>
          <h2 className={styles.footerColHeading}>Legal</h2>
          <Link href="/terms" className={styles.footerLink}>
            Terms of use
          </Link>
          <Link href="/privacy" className={styles.footerLink}>
            Privacy policy
          </Link>
          <Link href="/refund-policy" className={styles.footerLink}>
            Refund policy
          </Link>
          <Link href="/merchant-agreement" className={styles.footerLink}>
            Merchant agreement
          </Link>
        </div>

        <div className={styles.footerCol}>
          <h2 className={styles.footerColHeading}>Connect</h2>
          <Link href="/contact" className={styles.footerLink}>
            Contact us
          </Link>
          <a
            href="https://instagram.com/gumdrupcare"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.footerLink}
          >
            Instagram (@gumdrupcare)
          </a>
          <a
            href="https://tiktok.com/@gumdrupcare"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.footerLink}
          >
            TikTok (@gumdrup)
          </a>
          {showThemeToggle && (
            <div style={{ marginTop: "6px" }}>
              <ThemeToggle variant="surface" />
            </div>
          )}
        </div>
      </div>

      <div className={styles.footerBottom}>
        <p className={styles.footerCopy}>
          © {new Date().getFullYear()} Heracules Design &amp; Tech Ltd. Gumdrup
          is a product of Heracules Design &amp; Tech Ltd.
        </p>
      </div>
    </footer>
  );
}

export function PublicPageShell({
  eyebrow,
  title,
  lead,
  meta,
  wide = false,
  children,
}: PublicPageShellProps) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brandLink} aria-label="Gumdrup Home">
            <Image
              src="/brand/logo-mark-sm.png"
              alt="Gumdrup"
              width={92}
              height={40}
              priority
            />
          </Link>

          <nav className={styles.headerNav} aria-label="Primary navigation">
            <Link href="/my-list" className={styles.navLink}>
              Build my basket
            </Link>
            <Link href="/partner-with-us" className={styles.navLink}>
              Partner with us
            </Link>
            <Link href="/contact" className={styles.navLink}>
              Contact
            </Link>
            <ThemeToggle variant="surface" />
          </nav>
        </div>
      </header>

      <section className={styles.heroBand}>
        <div className={styles.heroInner}>
          <span className={styles.microLabel}>{eyebrow}</span>
          <h1 className={styles.heroTitle}>{title}</h1>
          <p className={styles.heroLead}>{lead}</p>
          {meta && <p className={styles.heroMeta}>{meta}</p>}
        </div>
      </section>

      <main className={`${styles.main} ${wide ? styles.mainWide : ""}`}>
        {children}
      </main>

      <PublicFooter />
    </div>
  );
}
