/**
 * Canonical, versioned Gumdrup Partner Store Merchant Agreement.
 *
 * Served both on the public legal page (`/merchant-agreement`) and inside the
 * Store Portal (`GET /api/partner/setup`) so vendors always review and sign the
 * exact same versioned text. Bump `MERCHANT_AGREEMENT_VERSION` whenever material
 * terms change to prompt active stores to review and accept the new version.
 */

export const MERCHANT_AGREEMENT_VERSION = "2026-12-04-v1";
export const MERCHANT_AGREEMENT_EFFECTIVE_DATE = "December 4, 2026";
export const MERCHANT_AGREEMENT_TITLE =
  "Gumdrup Partner Store Merchant Agreement";

export interface MerchantAgreementSection {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export const MERCHANT_AGREEMENT_SECTIONS: readonly MerchantAgreementSection[] =
  [
    {
      id: "parties",
      heading: "1. Parties & Scope",
      paragraphs: [
        'This Partner Store Merchant Agreement ("Agreement") is entered into between Heracules Design & Tech Ltd, a company registered in the Federal Republic of Nigeria with its principal office at 10 Oba Adeyemi Street, Works and Housing Estate, Gwarimpa, Abuja, Nigeria ("Gumdrup", "we", "us"), and the retail beauty, pharmacy, wellness, or personal-care business completing onboarding on the Gumdrup Partner Portal ("Merchant", "Partner Store", "you").',
        "This Agreement governs your listing of products on Gumdrup, receipt of split-payment Care Credit settlements, in-store Care Pass redemptions, and fulfilment of local Personal Shopper and nationwide deliveries.",
      ],
    },
    {
      id: "eligibility",
      heading: "2. Eligibility, Authority & Settlement Account",
      paragraphs: [
        "By accepting this Agreement, you represent and warrant that:",
      ],
      bullets: [
        "Merchant is a duly registered, lawfully operating retail business in Nigeria, and the individual signing below is an authorised owner, director, or manager with authority to bind Merchant.",
        "All onboarding details provided—including registered business name, store or fulfilment hub address, store phone number, verified WhatsApp alert number, and settlement bank account—are accurate and kept up to date.",
        "Merchant authorises Gumdrup and its licensed payment partners (including Paystack and/or Flutterwave) to create and maintain a split-payment subaccount linked to Merchant's verified Nigerian bank account. Any subsequent bank account change requires Gumdrup review and approval before settlement routing changes.",
      ],
    },
    {
      id: "authenticity",
      heading: "3. Product Authenticity, Pricing & Catalogue Standards",
      paragraphs: [
        "Customer trust is foundational to Gumdrup. Merchant agrees to maintain strict product integrity at all times:",
      ],
      bullets: [
        "100% genuine products only: Every product listed on Gumdrup or supplied to a customer must be authentic, factory-sealed or properly packaged, undamaged, stored safely, within valid shelf life, and compliant with NAFDAC and applicable Nigerian consumer-protection regulations. Counterfeit, expired, tampered, or grey-market goods are strictly prohibited.",
        "Fair, accurate pricing: Catalogue prices on Gumdrup must reflect Merchant's genuine retail shelf prices and must not be artificially inflated for Gumdrup customers. Merchant is responsible for keeping product prices, descriptions, and availability accurate.",
        "Catalogue moderation: Gumdrup may review, edit for clarity, pause, or remove any product listing that breaches authenticity, safety, pricing, or presentation standards.",
      ],
    },
    {
      id: "settlements",
      heading: "4. Care Credits & Direct Split Settlements",
      paragraphs: [
        "When a friend, family member, or recipient funds items in a care basket tied to Merchant, Gumdrup's payment partner splits the transaction directly into Merchant's verified subaccount: 100% of the funded item subtotal, plus 100% of applicable delivery fees and Merchant's share of any local Personal Shopper concierge fee. Gumdrup retains its platform service charge and its share of local concierge fees.",
      ],
      bullets: [
        "Prepaid customer store credit: Funds settled to Merchant for funded basket items represent store-bound Gumdrup Care Credits owed to the named recipient. Merchant holds those amounts as prepaid customer store credit until redeemed by the recipient in store or via approved delivery.",
        "No monthly expiry & automatic rollover: Unused Care Credits do not expire at the end of a restock cycle and roll over automatically for future redemptions at Merchant. Merchant must honour all active Care Credits at full face value toward any stocked product.",
        "Closed-loop credit rules: Care Credits are redeemable for goods at Merchant only and must never be exchanged for cash or subjected to hidden surcharges or discriminatory pricing.",
      ],
    },
    {
      id: "redemptions",
      heading: "5. Counter Redemptions (Care Pass) & Fraud Prevention",
      paragraphs: [
        "Where Merchant accepts walk-in customers, Merchant's cashiers must process every redemption exclusively through the Gumdrup Partner Portal:",
      ],
      bullets: [
        "Verify the customer's Care Pass QR code or 6-character code, enter the exact till total, and complete verification with the customer's live 4-digit PIN.",
        "If the till total exceeds the customer's available Care Credits at Merchant, collect only the remaining shortfall directly at the counter.",
        "Never request, store, or bypass a customer's PIN outside the live Partner Portal verification flow, and never issue fraudulent or unverified till deductions.",
      ],
    },
    {
      id: "delivery",
      heading: "6. Local Personal Shopper & Nationwide Delivery",
      paragraphs: [
        "Every active Gumdrup Partner Store must support reliable delivery fulfilment using its own rider, local courier (e.g., Bolt or inDrive), or trusted inter-state logistics partner:",
      ],
      bullets: [
        "Timely fulfilment: Merchant must monitor WhatsApp and Partner Portal delivery alerts, claim incoming delivery orders promptly, pick/pack authentic items matching the funded basket, upload a clear itemized store till receipt for customer approval where required, and dispatch promptly with rider or tracking details.",
        "Local Personal Shopper: Orders within Merchant's local delivery radius use Personal Shopper & distance-based delivery.",
        "Nationwide Delivery (where enabled by Gumdrup): Only Gumdrup may enable nationwide delivery on a Partner Store account. Once enabled, Merchant may configure and maintain its own flat inter-state delivery rate in the Partner Portal. Out-of-radius nationwide orders operate on a delivery-only basis (no Personal Shopper concierge fee), and Merchant is responsible for secure protective packaging and reliable dispatch to the recipient's doorstep or agreed drop-off.",
      ],
    },
    {
      id: "refunds",
      heading: "7. Refunds, Disputes, Chargebacks & Dormancy",
      paragraphs: [
        "Merchant is solely responsible for the quality, safety, and fulfilment of products supplied to customers.",
      ],
      bullets: [
        "Defective, wrong, or missing items: Merchant must promptly replace or make good any expired, damaged, counterfeit, wrong, or missing item fulfilled by Merchant.",
        "Chargebacks & reversals: If a payment processor reverses or charges back a settled transaction due to non-fulfilment, counterfeit/defective goods, fraud, or breach of this Agreement, Merchant shall reimburse Gumdrup in full for the disputed amount plus applicable processor dispute fees. Gumdrup may suspend Merchant's listing or offset owed amounts against future settlements where permitted.",
        "Dormancy & next-of-kin resolutions: Gumdrup automatically pauses new gifting on long-dormant accounts and handles verified next-of-kin or estate requests under Nigerian law. Merchant agrees to cooperate promptly with Gumdrup to verify, honour, or settle verified next-of-kin or long-term dormancy claims.",
      ],
    },
    {
      id: "exit",
      heading: "8. Store Closure, Exit, Suspension & Unredeemed Care Credits",
      paragraphs: [
        "Because Care Credits settle directly into Merchant's bank account upon funding, protecting customers' unredeemed balances is a strict material obligation of this Agreement:",
      ],
      bullets: [
        "30 days' written notice: Merchant must provide at least thirty (30) days' prior written notice to hello@gumdrup.com before closing permanently, ceasing operations, relocating outside its service area, or exiting Gumdrup.",
        "Wind-down fulfilment: Upon receipt of exit notice, or upon suspension/termination by Gumdrup, Gumdrup will pause new gifts to Merchant's baskets immediately. During the 30-day wind-down period, Merchant must continue honouring all existing customer Care Credits in full (in store and/or by delivery).",
        "14-day remittance of unredeemed balances: For any Care Credits that remain unredeemed at the end of the 30-day wind-down period—or immediately if Merchant ceases operations, refuses fulfilment, or is terminated for breach—Merchant must remit 100% of the unredeemed Care Credit balance to Heracules Design & Tech Ltd within fourteen (14) days of Gumdrup's written reconciliation statement so Gumdrup can refund or transfer affected customers' balances.",
        "Enforceable debt: Any unpaid unredeemed Care Credit balance after 14 days constitutes a liquidated debt immediately due and recoverable from Merchant under Nigerian law.",
      ],
    },
    {
      id: "privacy",
      heading: "9. Data Protection & Confidentiality (NDPA 2023)",
      paragraphs: [
        "Customer personal data shared through Gumdrup—including recipient names, phone numbers, WhatsApp numbers, delivery addresses, and order records—is confidential and protected under the Nigeria Data Protection Act (NDPA) 2023.",
      ],
      bullets: [
        "Merchant may use customer data strictly for verifying Care Pass redemptions, coordinating deliveries, and resolving support issues for Gumdrup orders.",
        "Merchant must never sell, disclose to unauthorised third parties, harvest, or use customer phone numbers or emails for unrelated marketing or spam.",
        "Merchant must keep Partner Portal login credentials secure and immediately notify Gumdrup of any suspected account compromise or data breach.",
      ],
    },
    {
      id: "general",
      heading: "10. Independent Status, Indemnity, Amendments & Governing Law",
      paragraphs: [
        "Merchant is an independent retail business and not an employee, partner, joint venturer, franchisee, or legal agent of Heracules Design & Tech Ltd. Merchant is solely responsible for its own business licences, staff, taxes (including VAT and income tax), and statutory compliance.",
        "Merchant agrees to indemnify and hold harmless Heracules Design & Tech Ltd, its directors, and staff from any third-party claims, regulatory fines, losses, or legal costs arising from counterfeit or defective products, personal injury, tax default, data misuse, or failure to honour or remit Care Credits.",
        "Gumdrup may update this Agreement from time to time by publishing a new version and notifying Merchant in the Partner Portal. Continued active operation after notice or re-acceptance of an updated version binds Merchant to the updated Agreement.",
        "This Agreement is governed by and construed in accordance with the laws of the Federal Republic of Nigeria. The parties shall first seek to resolve any dispute amicably in good faith within fourteen (14) days of written notice, failing which the courts of the Federal Capital Territory (Abuja), Nigeria shall have exclusive jurisdiction.",
      ],
    },
  ];

export interface MerchantAgreementPayload {
  currentVersion: string;
  effectiveDate: string;
  title: string;
  publicUrl: string;
  sections: readonly MerchantAgreementSection[];
}

export function buildMerchantAgreementPayload(
  publicOrigin = "https://www.gumdrup.com",
): MerchantAgreementPayload {
  const origin = publicOrigin.replace(/\/+$/, "");
  return {
    currentVersion: MERCHANT_AGREEMENT_VERSION,
    effectiveDate: MERCHANT_AGREEMENT_EFFECTIVE_DATE,
    title: MERCHANT_AGREEMENT_TITLE,
    publicUrl: `${origin}/merchant-agreement`,
    sections: MERCHANT_AGREEMENT_SECTIONS,
  };
}
