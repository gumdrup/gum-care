import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";
import { formatKobo } from "@/lib/money";
import { getSettings } from "@/lib/settings/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Terms of Use · Gumdrup",
  description:
    "Terms of Use governing Gumdrup, a product of Heracules Design & Tech Ltd.",
};

export default async function TermsPage() {
  const settings = await getSettings();

  return (
    <PublicPageShell
      eyebrow="Legal · Terms of Use"
      title={
        <>
          Terms of <em>Use</em>
        </>
      }
      lead="Plain-language terms for using Gumdrup to curate care baskets, gift Care Credits, redeem with Care Pass, or book optional Personal Shopper & Delivery."
      meta="Last updated: November 28, 2026 · Operated by Heracules Design & Tech Ltd"
    >
      <article className={styles.proseCard}>
        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>1. Who we are</h2>
          <p className={styles.prose}>
            <strong>Gumdrup</strong> (accessible at{" "}
            <Link href="/" className={styles.inlineLink}>
              www.gumdrup.com
            </Link>
            ) is a digital care-gifting and Care Credits platform owned and
            operated by <strong>Heracules Design &amp; Tech Ltd</strong>,
            registered in the Federal Republic of Nigeria with its office at{" "}
            <strong>
              8 Oba Adeyemi Street, Works and Housing Estate, Gwarimpa, Abuja,
              Nigeria
            </strong>{" "}
            (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;Gumdrup&rdquo;).
          </p>
          <p className={styles.prose}>
            By creating a Gumdrup account, sharing a care basket link, gifting
            items, redeeming Care Credits, or operating as a Partner Store, you
            agree to these Terms of Use and our{" "}
            <Link href="/privacy" className={styles.inlineLink}>
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link href="/refund-policy" className={styles.inlineLink}>
              Refund Policy
            </Link>
            .
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>2. Eligibility &amp; accounts</h2>
          <ul className={styles.proseList}>
            <li>
              You must be at least 18 years old (or have legal guardian consent
              under Nigerian law) to register an account or complete a payment
              on Gumdrup.
            </li>
            <li>
              Account holders are responsible for keeping their sign-in email,
              Care Pass QR code, and rotating 4-digit redemption PIN private.
            </li>
            <li>
              Usernames are subject to our fair-use and reserved-name rules and
              may only be updated once every {settings.usernameChangeLimitDays}{" "}
              days. We may suspend or reclaim usernames that impersonate others
              or violate applicable law.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            3. How Care Baskets &amp; Care Credits work
          </h2>
          <ul className={styles.proseList}>
            <li>
              <strong>100% Care Credits conversion:</strong> When a loved one—or
              the recipient herself via <em>Set aside for myself</em>—funds
              items on a Gumdrup care basket, 100% of the item subtotal converts
              into the recipient&apos;s <strong>Gumdrup Care Credits</strong>.
            </li>
            <li>
              <strong>Not a bank account or cash wallet:</strong> Care Credits
              are closed-loop store-redemption credits usable exclusively at
              participating Gumdrup Partner Stores. They cannot be withdrawn as
              cash, transferred to third-party accounts, or exchanged for money.
            </li>
            <li>
              <strong>Automatic cycle rollover:</strong> Unused Care Credits
              never vanish at the end of a cycle—they roll over automatically
              into the recipient&apos;s next cycle so she can redeem them
              whenever she is ready.
            </li>
            <li>
              <strong>Brand &amp; counter flexibility:</strong> If a chosen
              brand or product is temporarily out of stock at a Partner Store,
              the recipient may freely use her Care Credits toward an available
              brand or self-care product in-store. If her basket is only
              partially funded, she may redeem her available credits and pay any
              remaining till balance directly to the store.
            </li>
            <li>
              <strong>No subscriptions or auto-billing:</strong> Gumdrup never
              stores payment cards or automatically bills givers or recipients.
              Every contribution is one-time and explicitly initiated by the
              payer.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            4. Service fees &amp; optional Personal Shopper
          </h2>
          <p className={styles.prose}>
            To keep partner store commission at 0% and charge ₦0 for packaging
            or standard in-store pickup, payers currently pay a transparent{" "}
            <strong>
              {settings.serviceFeePercent}% service charge (minimum{" "}
              {formatKobo(settings.serviceFeeMinKobo)})
            </strong>{" "}
            displayed clearly before payment.
          </p>
          <p className={styles.prose}>
            For baskets curated from a single Partner Store, a giver or
            recipient may optionally add{" "}
            <strong>
              Personal Shopper &amp; Delivery (currently{" "}
              {settings.personalShopperConciergePercent}% concierge fee,{" "}
              {formatKobo(settings.personalShopperConciergeMinKobo)}
              {settings.personalShopperConciergeMaxKobo > 0
                ? `–${formatKobo(settings.personalShopperConciergeMaxKobo)}`
                : "+"}
              , plus distance-based doorstep delivery)
            </strong>{" "}
            so an authorized concierge at that store shops the basket and
            delivers it to her door. Both lines are always displayed
            transparently at checkout and locked for that order once paid.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            5. Partner Stores &amp; third-party products
          </h2>
          <p className={styles.prose}>
            Partner pharmacies and retail stores on Gumdrup are independent
            merchants responsible for product authenticity, regulatory
            compliance (including NAFDAC approvals where applicable), stock
            availability, shelf pricing, and in-store fulfilment. Gumdrup acts
            as a technology platform facilitating Care Credits gifting and
            settlement and is not the manufacturer or retail seller of store
            goods.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            6. Acceptable use &amp; safety
          </h2>
          <ul className={styles.proseList}>
            <li>
              Never attempt to bypass cart holds, manipulate Care Pass PINs,
              scrape user profiles, or upload unlawful or explicit header
              images.
            </li>
            <li>
              Digital gift notes must remain respectful and free from
              harassment, spam, or abusive language. We reserve the right to
              remove offending notes or restrict abusive accounts.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            7. Limitation of liability &amp; governing law
          </h2>
          <p className={styles.prose}>
            To the fullest extent permitted under the laws of the Federal
            Republic of Nigeria, Heracules Design &amp; Tech Ltd shall not be
            liable for indirect, incidental, or consequential damages arising
            from third-party store stockouts, payment network delays, or
            unauthorized sharing of your Care Pass PIN. Our total liability for
            any claim relating to a specific order shall not exceed the amount
            paid for that order.
          </p>
          <p className={styles.prose}>
            These Terms are governed by the laws of the Federal Republic of
            Nigeria, and any disputes shall be resolved in the courts of the
            Federal Capital Territory, Abuja, Nigeria.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>8. Contact us</h2>
          <p className={styles.prose}>
            Questions about these Terms? Email{" "}
            <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
              hello@gumdrup.com
            </a>{" "}
            or visit our{" "}
            <Link href="/contact" className={styles.inlineLink}>
              Contact Us
            </Link>{" "}
            page.
          </p>
        </section>
      </article>
    </PublicPageShell>
  );
}
