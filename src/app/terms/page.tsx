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
      lead="Plain-language terms for using Gumdrup to build monthly baskets, gift Care Credits, redeem with Care Pass, or use Personal Shopper delivery."
      meta="Last updated: December 3, 2026 · Operated by Heracules Design & Tech Ltd"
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
              10 Oba Adeyemi Street, Works and Housing Estate, Gwarimpa, Abuja,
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
          <h2 className={styles.sectionHeading}>
            2. Eligibility &amp; accounts
          </h2>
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
            3. How Baskets &amp; Care Credits work
          </h2>
          <ul className={styles.proseList}>
            <li>
              <strong>Store-bound Care Credits:</strong> Each basket on a
              recipient&apos;s list is tied to one Partner Store. When a friend
              or family member—or the recipient herself via{" "}
              <em>Set aside for myself</em>—covers items on a basket, 100% of
              the item subtotal becomes <strong>Gumdrup Care Credits</strong>{" "}
              held at that Partner Store, and payment is settled to that
              store&apos;s bank account by our payment partner.
            </li>
            <li>
              <strong>Not a bank account or cash wallet:</strong> Care Credits
              are store-bound, closed-loop credits usable only at the Partner
              Store that holds them. They cannot be moved between stores,
              withdrawn as cash, transferred to third-party accounts, or
              exchanged for money.
            </li>
            <li>
              <strong>Automatic rollover &amp; dormancy protection:</strong>{" "}
              Unused Care Credits do not expire at the end of a restock
              window—they roll over automatically into the recipient&apos;s next
              restock at the same Partner Store. To protect friends from
              contributing to an inactive basket, if a recipient has unredeemed
              Care Credits across two or more consecutive funded cycles and has
              been inactive for at least 60 days, Gumdrup sends advance notice
              and then automatically pauses her public gifting link and friend
              reminders. Her credits remain intact, and she can resume her
              basket in one tap whenever she returns.
            </li>
            <li>
              <strong>
                Account recovery, next-of-kin &amp; long-term dormancy:
              </strong>{" "}
              If a recipient loses access to her login email, she can sign in
              using her verified WhatsApp number or contact Gumdrup support at{" "}
              <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
                hello@gumdrup.com
              </a>{" "}
              to transfer her account email after identity verification. In the
              event of a recipient&apos;s passing or permanent incapacity, a
              verified next-of-kin or estate representative may contact{" "}
              <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
                hello@gumdrup.com
              </a>{" "}
              to immediately close the account (stopping all reminders and new
              gifts) and arrange for remaining store-bound Care Credits to be
              claimed or transferred. If a paused account remains completely
              unreachable for 24 consecutive months after multiple outreach
              attempts, Gumdrup and the holding Partner Store reserve the right
              to resolve unclaimed balances in accordance with applicable
              Nigerian law and Partner Store settlement terms.
            </li>
            <li>
              <strong>In-store redemption &amp; Personal Shopper:</strong> At
              walk-in Partner Stores, the recipient may redeem Care Credits at
              the counter using her Care Pass QR code and single-use 4-digit
              PIN, or use Personal Shopper delivery where enabled on that
              basket. At delivery-only Partner Stores, Care Credits are redeemed
              through Personal Shopper delivery, and the recipient reviews and
              approves the store&apos;s till total and receipt in the Gumdrup
              app.
            </li>
            <li>
              <strong>Shelf flexibility:</strong> If a chosen product is out of
              stock or cannot be sourced, the recipient may swap it in her
              basket or spend her Care Credits on anything else that Partner
              Store carries. If her till total exceeds her available Care
              Credits, she pays any remaining balance directly to the store.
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
            4. Service fees &amp; Personal Shopper delivery
          </h2>
          <p className={styles.prose}>
            To keep Partner Store commission at 0% so 100% of the item price
            goes toward Care Credits, payers pay a transparent{" "}
            <strong>
              {settings.serviceFeePercent}% service charge (minimum{" "}
              {formatKobo(settings.serviceFeeMinKobo)}
              {settings.serviceFeeMaxKobo > 0
                ? `, maximum ${formatKobo(settings.serviceFeeMaxKobo)} before VAT`
                : ""}
              )
            </strong>{" "}
            displayed clearly before payment.
          </p>
          <p className={styles.prose}>
            On eligible baskets (and required for delivery-only stores), a giver
            or recipient may add{" "}
            <strong>
              Personal Shopper &amp; Delivery (currently{" "}
              {settings.personalShopperConciergePercent}% concierge fee,{" "}
              {formatKobo(settings.personalShopperConciergeMinKobo)}
              {settings.personalShopperConciergeMaxKobo > 0
                ? `–${formatKobo(settings.personalShopperConciergeMaxKobo)}`
                : "+"}
              , plus distance-based delivery)
            </strong>{" "}
            so an authorized concierge at that store shops the basket and
            delivers it to her door. All amounts are displayed clearly at
            checkout before payment.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            5. Partner Stores &amp; third-party products
          </h2>
          <p className={styles.prose}>
            Partner beauty stores and retail merchants on Gumdrup are
            independent businesses responsible for product authenticity,
            regulatory compliance (including NAFDAC approvals where applicable),
            stock availability, shelf pricing, and fulfilment. Gumdrup acts as a
            technology platform facilitating Care Credits gifting and payment
            routing through our payment partner, and is not the manufacturer or
            retail seller of store goods.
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
