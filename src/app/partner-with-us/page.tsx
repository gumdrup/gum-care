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
  title: "Partner With Us · Gumdrup for Beauty Stores",
  description:
    "Partner with Gumdrup at 0% commission. Your regulars' friends pay for their refills, settled straight to your bank account by our payment partner.",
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
  const storeConciergeSharePct =
    settings.personalShopperConciergePercent > 0
      ? Math.round(
          (settings.personalShopperStoreSharePercent /
            settings.personalShopperConciergePercent) *
            100,
        )
      : 0;

  return (
    <PublicPageShell
      eyebrow="Gumdrup for Beauty Stores"
      title={
        <>
          Your regulars&apos; friends pay for their <em>refills</em>.
        </>
      }
      lead="Your customers build monthly baskets of the skincare, hair care, and body care they buy from you. Friends and family chip in online, Gumdrup takes 0% commission from your store, and payment is settled to your bank account by our payment partner."
      wide
    >
      {/* Value Proposition Tiles */}
      <section className={styles.valueGrid} aria-label="Partner benefits">
        <article className={styles.valueTile}>
          <span className={styles.valueStat}>0%</span>
          <h2 className={styles.valueTitle}>Commission — keep 100% of sales</h2>
          <p className={styles.proseMuted}>
            You set and update your own retail shelf prices. Zero listing fees,
            zero forced discounts. The full shelf price of every gift is settled
            to your bank account by our payment partner.
          </p>
        </article>

        <article className={styles.valueTile}>
          <span className={styles.valueStat}>QR + PIN</span>
          <h2 className={styles.valueTitle}>
            Walk-in counter or delivery only
          </h2>
          <p className={styles.proseMuted}>
            For walk-in stores, scan her Care Pass QR code in any phone or
            counter browser, enter the till total, and verify her 4-digit PIN.
            No POS integration needed. Delivery-only stores run through Personal
            Shopper.
          </p>
        </article>

        <article className={styles.valueTile}>
          <span className={styles.valueStat}>{storeConciergeSharePct}%</span>
          <h2 className={styles.valueTitle}>
            Extra Personal Shopper concierge earnings
          </h2>
          <p className={styles.proseMuted}>
            When a friend or customer adds Personal Shopper delivery, your store
            also receives {storeConciergeSharePct}% of the concierge fee (
            {formatKobo(minStoreConcierge)}
            {maxStoreConcierge ? `–${formatKobo(maxStoreConcierge)}` : "+"}) and
            100% of the delivery cost, settled to your bank account by our
            payment partner.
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
              Share your beauty store details below and our partnerships team
              will review your application and get in touch to activate your
              store portal.
            </p>
          </div>
          <PartnerApplyForm />
        </section>

        <aside className={styles.panelCard} aria-label="How partnering works">
          <h2 className={styles.sectionHeading}>Get set up in three steps</h2>
          <ol className={styles.stepList}>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>01</span>
              <div>
                <strong>Submit your store details</strong>
                <p className={styles.proseMuted}>
                  Share your beauty store location, manager email, and WhatsApp
                  number for Personal Shopper order alerts.
                </p>
              </div>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>02</span>
              <div>
                <strong>Upload your shelf staples</strong>
                <p className={styles.proseMuted}>
                  Import your catalogue from a spreadsheet, or add skincare, hair
                  care and body care products one by one, and update shelf prices
                  anytime.
                </p>
              </div>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum}>03</span>
              <div>
                <strong>Serve pre-funded regulars</strong>
                <p className={styles.proseMuted}>
                  Women within {settings.storeDiscoveryRadiusKm} km find your
                  store, build their monthly baskets, and redeem in store with
                  Care Pass or via Personal Shopper.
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
              <Link
                href="https://store.gumdrup.com"
                className={styles.inlineLink}
              >
                store.gumdrup.com
              </Link>
              . Review our{" "}
              <Link href="/merchant-agreement" className={styles.inlineLink}>
                Merchant Agreement
              </Link>
              .
            </span>
          </div>
        </aside>
      </div>
    </PublicPageShell>
  );
}
