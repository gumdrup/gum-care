import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";
import { formatKobo } from "@/lib/money";
import {
  computeConciergeFee,
  conciergeRuleFromSettings,
} from "@/lib/pricing/fees";
import { getSettings } from "@/lib/settings/service";
import { PartnerApplyForm } from "./PartnerApplyForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Partner With Us · Gumdrup for Stores & Pharmacies",
  description:
    "Join Gumdrup's Partner Store network with 0% commission. Receive the full shelf price of every gift the moment it is paid.",
};

export default async function PartnerWithUsPage() {
  const settings = await getSettings();
  const conciergeRule = conciergeRuleFromSettings(settings);
  const minStoreConcierge = computeConciergeFee(
    0,
    conciergeRule,
  ).storeShareKobo;
  const maxStoreConcierge =
    settings.personalShopperConciergeMaxKobo > 0
      ? computeConciergeFee(100_000_000, conciergeRule).storeShareKobo
      : null;

  return (
    <PublicPageShell
      eyebrow="Gumdrup for Pharmacies & Retail Stores"
      title={
        <>
          Turn monthly care into <em>guaranteed</em> foot traffic.
        </>
      }
      lead="Women around your branch curate their monthly period-care baskets from your shelves, loved ones fund them online, and she redeems in-store via Care Pass — with 0% commission taken from your store."
      wide
    >
      {/* Value Proposition Tiles */}
      <section className={styles.valueGrid} aria-label="Partner benefits">
        <article className={styles.valueTile}>
          <span className={styles.valueStat}>0%</span>
          <h2 className={styles.valueTitle}>Commission — keep 100% of sales</h2>
          <p className={styles.proseMuted}>
            You set and update your own retail shelf prices. Zero listing fees,
            zero forced discounts. The full price of every gift is paid straight
            to your bank account the moment a friend pays, before she even
            visits.
          </p>
        </article>

        <article className={styles.valueTile}>
          <span className={styles.valueStat}>&lt; 15 sec</span>
          <h2 className={styles.valueTitle}>Counter checkout, zero hardware</h2>
          <p className={styles.proseMuted}>
            Scan her Care Pass QR code in any phone or counter browser, enter
            the till total, and verify her single-use 4-digit PIN. No POS
            integration needed.
          </p>
        </article>

        <article className={styles.valueTile}>
          <span className={styles.valueStat}>
            {settings.personalShopperConciergePercent > 0
              ? Math.round(
                  (settings.personalShopperStoreSharePercent /
                    settings.personalShopperConciergePercent) *
                    100,
                )
              : 0}
            %
          </span>
          <h2 className={styles.valueTitle}>
            Extra Personal Shopper concierge earnings
          </h2>
          <p className={styles.proseMuted}>
            When a friend adds doorstep delivery, your store also receives 75%
            of the concierge fee ({formatKobo(minStoreConcierge)}
            {maxStoreConcierge ? `–${formatKobo(maxStoreConcierge)}` : "+"}) and
            100% of the delivery cost, paid with the gift.
          </p>
        </article>
      </section>

      {/* Split: Application Form + How Onboarding Works */}
      <div className={styles.splitGrid}>
        <section
          className={styles.surfaceCard}
          aria-labelledby="partner-apply-heading"
        >
          <div>
            <h2 id="partner-apply-heading" className={styles.sectionHeading}>
              Apply to join as a Partner Store
            </h2>
            <p className={styles.proseMuted}>
              Share your branch details below and our partnerships team will
              reach out within 24 hours to activate your store portal.
            </p>
          </div>
          <PartnerApplyForm />
        </section>

        <aside className={styles.panelCard} aria-label="How partnering works">
          <h2 className={styles.sectionHeading}>Go live in 24 hours</h2>
          <ol className={styles.stepList}>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>01</span>
              <div>
                <strong>Submit your store details</strong>
                <p className={styles.proseMuted}>
                  Tell us your branch location, manager email, and WhatsApp
                  number for Personal Shopper order alerts.
                </p>
              </div>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>02</span>
              <div>
                <strong>Upload your care staples</strong>
                <p className={styles.proseMuted}>
                  Add up to {settings.defaultStoreProductSlots} products across
                  Gumdrup&apos;s approved categories and update shelf prices
                  anytime.
                </p>
              </div>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>03</span>
              <div>
                <strong>Welcome pre-funded shoppers</strong>
                <p className={styles.proseMuted}>
                  Women within {settings.storeDiscoveryRadiusKm} km discover
                  your branch, add your products to their monthly baskets, and
                  redeem right at your counter.
                </p>
              </div>
            </li>
          </ol>

          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>Direct partnerships desk</span>
            <a href="mailto:partners@gumdrup.com" className={styles.infoValue}>
              partners@gumdrup.com
            </a>
            <span className={styles.proseMuted}>
              Already onboarded? Sign in at{" "}
              <Link href="/partner" className={styles.inlineLink}>
                gumdrup.com/partner
              </Link>
              .
            </span>
          </div>
        </aside>
      </div>
    </PublicPageShell>
  );
}
