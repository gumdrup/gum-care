import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";

export const metadata: Metadata = {
  title: "Privacy Policy · Gumdrup",
  description:
    "How Heracules Design & Tech Ltd protects your privacy on Gumdrup under the Nigeria Data Protection Act (NDPA) 2023.",
};

export default function PrivacyPolicyPage() {
  return (
    <PublicPageShell
      eyebrow="Legal · Privacy Policy"
      title={
        <>
          Privacy <em>Policy</em>
        </>
      }
      lead="Privacy isn't an afterthought on Gumdrup — it's how the product is built. Here is exactly what we collect, what stays strictly private, and how you stay in control."
      meta="Last updated: December 1, 2026 · Data Controller: Heracules Design & Tech Ltd (NDPA 2023)"
    >
      <article className={styles.proseCard}>
        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>1. Data controller</h2>
          <p className={styles.prose}>
            <strong>Gumdrup</strong> is a product of{" "}
            <strong>Heracules Design &amp; Tech Ltd</strong> (10 Oba Adeyemi
            Street, Works and Housing Estate, Gwarimpa, Abuja, Nigeria). We act
            as the Data Controller for personal data processed through{" "}
            <Link href="/" className={styles.inlineLink}>
              www.gumdrup.com
            </Link>{" "}
            in compliance with the{" "}
            <strong>Nigeria Data Protection Act (NDPA) 2023</strong>.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            2. What stays strictly private (never shown publicly)
          </h2>
          <div className={styles.calloutBox}>
            <p className={styles.prose}>
              <strong>Your public Gumdrup link</strong> (
              <code>gumdrup.com/yourname</code> or a single-basket link)
              displays <strong>only</strong> your display name, your optional
              approved header image, your gifting cutoff date, your optional
              monthly goal progress, and the items in your open baskets.
            </p>
            <p className={styles.proseMuted}>
              We <strong>never</strong> display your street address, delivery
              area or neighbourhood, phone number, email address, or private
              restock day on any public page, gift receipt, or search index
              (public pages carry <code>noindex, nofollow</code> headers). For
              delivery-only Partner Stores, the store&apos;s street address is
              also kept hidden.
            </p>
          </div>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>3. Information we collect</h2>
          <ul className={styles.proseList}>
            <li>
              <strong>Recipients (account holders):</strong> Name, email address
              (via Google sign-in or 6-digit email code), phone number, verified
              WhatsApp number (or email-only preference), private
              location/address (used to discover nearby Partner Stores and, only
              if Personal Shopper &amp; Delivery is booked and sent to the
              store, shared with the claiming store concierge), restock
              preferences (chosen restock day, restock interval, and optional
              monthly goal), basket selections and quantities, and optional
              profile header image.
            </li>
            <li>
              <strong>Givers (friends &amp; family):</strong> Email address (for
              payment receipts and, only if you opt in, next-restock reminders),
              optional display name (or anonymous gifting), optional digital
              note for the recipient, and optional WhatsApp number (collected
              only if you explicitly opt into next-restock reminders).
            </li>
            <li>
              <strong>Browser convenience storage:</strong> To save returning
              givers time, we store your entered email (and optional reminder
              WhatsApp number) locally inside your own browser&apos;s{" "}
              <code>localStorage</code> so it autofills on your next visit. You
              can clear this anytime in your browser settings.
            </li>
            <li>
              <strong>Partner Stores:</strong> Store name, branch address and
              coordinates, manager and authorized cashier emails, store phone
              and WhatsApp alert number, and payout bank account details (stored
              with <strong>AES-256-GCM encryption</strong> at rest).
            </li>
            <li>
              <strong>Contact &amp; Partnership forms:</strong> Information you
              voluntarily submit through our{" "}
              <Link href="/contact" className={styles.inlineLink}>
                Contact Us
              </Link>{" "}
              or{" "}
              <Link href="/partner-with-us" className={styles.inlineLink}>
                Partner With Us
              </Link>{" "}
              forms.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>4. How we use your data</h2>
          <ul className={styles.proseList}>
            <li>
              To show approved Partner Stores around your location and calculate
              your private gifting cutoff date.
            </li>
            <li>
              To process Care Credits contributions, issue your Care Pass QR
              code and single-use 4-digit counter PINs, handle in-app delivery
              till approvals, and route store settlements through our payment
              partner.
            </li>
            <li>
              To coordinate Personal Shopper &amp; Delivery orders with the
              assigned Partner Store when that delivery option is used.
            </li>
            <li>
              To send transactional receipts and — strictly by opt-in — Email or
              WhatsApp restock reminders that you can cancel in one click.
            </li>
            <li>
              To prevent fraud, duplicate charges, and unauthorized access. We{" "}
              <strong>never sell</strong> your personal data to advertisers or
              data brokers.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            5. Trusted service providers
          </h2>
          <p className={styles.prose}>
            We share only the minimum data necessary with carefully vetted
            infrastructure providers to operate Gumdrup:
          </p>
          <ul className={styles.proseList}>
            <li>
              <strong>Flutterwave:</strong> Secure payment processing, store
              settlements, and refunds (Gumdrup never sees or stores your
              debit/credit card numbers).
            </li>
            <li>
              <strong>Meta WhatsApp Cloud API &amp; SMTP Email:</strong>{" "}
              Delivery of opted-in restock reminders, login codes, till receipt
              approval alerts, and store Personal Shopper alerts.
            </li>
            <li>
              <strong>Google Places:</strong> Address autocomplete and distance
              matching for nearby Partner Stores.
            </li>
            <li>
              <strong>MongoDB Atlas, Cloudflare R2 &amp; Vercel:</strong>{" "}
              Encrypted cloud database, image storage, and application hosting.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            6. Your privacy rights &amp; deletion
          </h2>
          <p className={styles.prose}>
            Under the Nigeria Data Protection Act (NDPA) 2023, you have the
            right to access, correct, withdraw consent for, or request deletion
            of your personal data:
          </p>
          <ul className={styles.proseList}>
            <li>
              <strong>Cancel reminders anytime:</strong> Every reminder email
              contains a dedicated cancellation link that permanently deletes a
              giver&apos;s reminder contact details upon confirmation.
            </li>
            <li>
              <strong>Control visibility:</strong> Recipients can switch their
              basket to private (&ldquo;Me only&rdquo;) at any time inside{" "}
              <Link href="/my-list" className={styles.inlineLink}>
                My Basket
              </Link>{" "}
              and manage Top Carer badge visibility in Care History.
            </li>
            <li>
              <strong>Account &amp; data requests:</strong> Email{" "}
              <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
                hello@gumdrup.com
              </a>{" "}
              from your account email to request data export or full account
              deletion (we retain only legally required financial audit records
              for completed payments).
            </li>
          </ul>
        </section>
      </article>
    </PublicPageShell>
  );
}
