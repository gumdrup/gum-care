import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/PublicPageShell";
import styles from "@/components/public-pages.module.css";

import { getSettings } from "@/lib/settings/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Refund Policy · Gumdrup",
  description:
    "Clear refund rules for Gumdrup Care Credits, duplicate charges, item race conditions, and Personal Shopper & Delivery.",
};

export default async function RefundPolicyPage() {
  const settings = await getSettings();

  return (
    <PublicPageShell
      eyebrow="Legal · Refund Policy"
      title={
        <>
          Refund <em>Policy</em>
        </>
      }
      lead="Clear, fair rules on Care Credits, automatic rollover, and when refunds are issued back to your payment method."
      meta="Last updated: December 3, 2026 · Heracules Design & Tech Ltd"
    >
      <article className={styles.proseCard}>
        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            1. Completed Care Credits contributions
          </h2>
          <div className={styles.calloutBox}>
            <p className={styles.prose}>
              <strong>Care Credits are non-refundable once credited</strong>,
              because 100% of every funded item subtotal becomes store-bound
              Care Credits at her chosen Partner Store with{" "}
              <strong>no monthly expiry</strong> — any unused balance
              automatically rolls over into her next restock at that store while
              her account is active.
            </p>
            <p className={styles.proseMuted}>
              If a particular product is out of stock or cannot be sourced at
              her Partner Store, she can swap it in her basket or spend those
              same Care Credits on anything else that store carries.
            </p>
            <p className={styles.proseMuted}>
              <strong>Dormancy protection &amp; next-of-kin claims:</strong> If
              a recipient has unredeemed credits across two or more consecutive
              funded cycles and is inactive for 60+ days, we notify her and
              automatically pause new gifting and friend reminders until she
              returns. In the event of a recipient&apos;s passing or permanent
              incapacity, a verified next-of-kin or estate representative can
              email{" "}
              <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
                hello@gumdrup.com
              </a>{" "}
              to close the account immediately and claim or transfer remaining
              store-bound Care Credits. Accounts that remain paused and
              unreachable for 24 consecutive months after multiple outreach
              attempts are resolved under applicable Nigerian law and Partner
              Store settlement terms.
            </p>
          </div>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            2. When refunds ARE issued (100% covered)
          </h2>
          <p className={styles.prose}>
            We issue prompt refunds in the following situations:
          </p>
          <ul className={styles.proseList}>
            <li>
              <strong>Duplicate, failed, or mismatched charges:</strong> If a
              payment gateway glitch results in a double charge or an amount
              mismatch flagged by our payment checks, the erroneous charge is
              automatically queued for a full refund.
            </li>
            <li>
              <strong>Item-taken race conditions:</strong> Items are held for{" "}
              {settings.holdDurations.initialMinutes} minutes while you check
              out. In the rare event a payment confirms after a hold expires and
              someone else has already covered that exact item, your gift is not
              lost: its full item amount is added as store-bound Care Credits at
              that store so she can spend it on anything there. If you prefer a
              refund instead, contact us with your order reference.
            </li>
            <li>
              <strong>Undelivered Personal Shopper &amp; Delivery:</strong> If
              you paid for Personal Shopper &amp; Delivery and the Partner Store
              is unable to claim or complete the delivery—or if two contributors
              accidentally paid for Personal Shopper on the same basket in the
              same restock—we refund the Personal Shopper fee in full.
            </li>
          </ul>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            3. Refund timeline &amp; method
          </h2>
          <p className={styles.prose}>
            Approved refunds are processed back to your original payment method
            through our payment partner (Paystack) within{" "}
            <strong>5–7 business days</strong>. Bank processing times may vary
            slightly depending on your card issuer or Nigerian bank.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            4. In-store &amp; delivery product exchanges
          </h2>
          <p className={styles.prose}>
            Once Care Credits have been redeemed at a Partner Store counter via
            Care Pass PIN verification—or approved in the Gumdrup app for a
            Personal Shopper delivery—any product defect or exchange request is
            handled directly under that Partner Store&apos;s standard retail
            return policy using your store till receipt.
          </p>
        </section>

        <section className={styles.proseSection}>
          <h2 className={styles.sectionHeading}>
            5. How to request help with a refund
          </h2>
          <p className={styles.prose}>
            Need help with a duplicate charge, an item race condition, or an
            undelivered Personal Shopper order? Send us your{" "}
            <strong>order reference</strong> and receipt email via our{" "}
            <Link href="/contact" className={styles.inlineLink}>
              Contact Us
            </Link>{" "}
            form (select <em>Refund enquiry</em>) or email{" "}
            <a href="mailto:hello@gumdrup.com" className={styles.inlineLink}>
              hello@gumdrup.com
            </a>{" "}
            directly.
          </p>
        </section>
      </article>
    </PublicPageShell>
  );
}
