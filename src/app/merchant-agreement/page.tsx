import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";
import {
  MERCHANT_AGREEMENT_EFFECTIVE_DATE,
  MERCHANT_AGREEMENT_SECTIONS,
  MERCHANT_AGREEMENT_VERSION,
} from "@/lib/legal/merchant-agreement";

export const metadata: Metadata = {
  title: "Merchant Agreement · Gumdrup",
  description:
    "Gumdrup Partner Store Merchant Agreement governing beauty stores, Care Credit settlements, counter redemptions, and deliveries.",
};

export default function MerchantAgreementPage() {
  return (
    <PublicPageShell
      eyebrow="Legal · Partner Stores"
      title={
        <>
          Merchant <em>Agreement</em>
        </>
      }
      lead="Terms governing Partner Stores that list products, receive direct split Care Credit settlements, honour Care Pass redemptions, and fulfil local or nationwide deliveries on Gumdrup."
      meta={`Effective: ${MERCHANT_AGREEMENT_EFFECTIVE_DATE} · Version ${MERCHANT_AGREEMENT_VERSION} · Heracules Design & Tech Ltd`}
    >
      <article className={styles.proseCard}>
        <div className={styles.calloutBox}>
          <p className={styles.prose}>
            <strong>For Partner Store owners &amp; managers:</strong> Every
            Partner Store must review and electronically accept this Agreement
            inside the{" "}
            <a
              href="https://store.gumdrup.com"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.inlineLink}
            >
              Gumdrup Partner Portal
            </a>{" "}
            before completing store setup and activation. Looking to join
            Gumdrup?{" "}
            <Link href="/partner-with-us" className={styles.inlineLink}>
              Apply on Partner with us
            </Link>
            .
          </p>
        </div>

        {MERCHANT_AGREEMENT_SECTIONS.map((section) => (
          <section
            key={section.id}
            id={section.id}
            className={styles.proseSection}
          >
            <h2 className={styles.sectionHeading}>{section.heading}</h2>
            {section.paragraphs.map((paragraph, idx) => (
              <p key={idx} className={styles.prose}>
                {paragraph}
              </p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className={styles.proseList}>
                {section.bullets.map((bullet, idx) => (
                  <li key={idx}>{bullet}</li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>Contact &amp; Notices</h2>
          <p className={styles.prose}>
            All formal notices under this Agreement—including 30-day exit
            notices, settlement inquiries, or compliance questions—must be sent
            to{" "}
            <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
              hello@gumdrup.com
            </a>{" "}
            or addressed to{" "}
            <strong>
              Heracules Design &amp; Tech Ltd, 10 Oba Adeyemi Street, Works and
              Housing Estate, Gwarimpa, Abuja, Nigeria
            </strong>
            . See also our{" "}
            <Link href="/terms" className={styles.inlineLink}>
              Terms of Use
            </Link>
            ,{" "}
            <Link href="/privacy" className={styles.inlineLink}>
              Privacy Policy
            </Link>
            , and{" "}
            <Link href="/refund-policy" className={styles.inlineLink}>
              Refund Policy
            </Link>
            .
          </p>
        </section>
      </article>
    </PublicPageShell>
  );
}
