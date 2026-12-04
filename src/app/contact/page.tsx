import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";
import { ContactForm } from "./ContactForm";

export const metadata: Metadata = {
  title: "Contact Us · Gumdrup",
  description:
    "Reach the Gumdrup team at Heracules Design & Tech Ltd for basket support, Care Pass help, refunds, or store partnerships.",
};

export default function ContactPage() {
  return (
    <PublicPageShell
      eyebrow="We're here to help"
      title={
        <>
          Contact <em>Gumdrup</em>
        </>
      }
      lead="Questions about your care basket, Care Pass redemption, a refund, or your privacy? Send us a note and our team will get right back to you."
      wide
    >
      <div className={styles.splitGrid}>
        <section
          className={styles.surfaceCard}
          aria-labelledby="contact-form-heading"
        >
          <div>
            <h2 id="contact-form-heading" className={styles.sectionHeading}>
              Send us a message
            </h2>
            <p className={styles.proseMuted}>
              Include your order reference if you&apos;re writing about a
              specific gift or Personal Shopper order.
            </p>
          </div>
          <ContactForm />
        </section>

        <aside className={styles.panelCard} aria-label="Direct contact details">
          <h2 className={styles.sectionHeading}>Direct channels</h2>

          <div className={styles.infoList}>
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>General &amp; Support</span>
              <a href="mailto:hello@gumdrup.com" className={styles.infoValue}>
                hello@gumdrup.com
              </a>
            </div>

            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>Store Partnerships</span>
              <a
                href="mailto:partners@gumdrup.com"
                className={styles.infoValue}
              >
                partners@gumdrup.com
              </a>
              <span className={styles.proseMuted}>
                Own a beauty store?{" "}
                <Link href="/partner-with-us" className={styles.inlineLink}>
                  Apply to partner with us →
                </Link>
              </span>
            </div>

            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>Registered Office</span>
              <span className={styles.infoValue}>
                Heracules Design &amp; Tech Ltd
              </span>
              <span className={styles.proseMuted}>
                10 Oba Adeyemi Street, Works and Housing Estate, Gwarimpa,
                Abuja, Nigeria
              </span>
            </div>

            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>Follow Gumdrup</span>
              <div className={styles.socialRow}>
                <a
                  href="https://instagram.com/gumdrupcare"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.socialPill}
                >
                  Instagram · @gumdrupcare
                </a>
                <a
                  href="https://tiktok.com/@gumdrupcare"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.socialPill}
                >
                  TikTok · @gumdrupcare
                </a>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </PublicPageShell>
  );
}
