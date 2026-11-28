# Gumdrup — Care Credits, Partner Stores & Personal Shopper Pivot Plan

> **Core Premise:** Gumdrup is a **social care & gifting platform** — creating effortless opportunities for the people who love a woman to show up for her wellbeing every cycle. Partner stores handle inventory, shelf availability, and packaging; Gumdrup handles the social wishlist, cycle reminders, Care Credits ledger, Care Pass checkout, store payouts, and optional Personal Shopper coordination.

---

## Locked-In Architecture & Business Decisions

| Area | Decision |
|---|---|
| **Revenue & Fees** | **5% configurable service charge** (plus configurable minimum floor, e.g. ₦250, so gateway fees never go negative on tiny gifts). **0% commission** taken from partner stores (stores receive 100% of redeemed retail spend). No packaging fee or mandatory delivery fee on item gifts. |
| **Gifting Window** | Reworked to close **2 days before her predicted period start** (configurable in `/admin/settings`), replacing the old 8-day physical-logistics cutoff. |
| **Location & Address** | Separate Country/City/Zone/Address forms are replaced by a **single Places Autocomplete input** (*"Enter your location to see partner stores near you"*) capturing structured city, area, full address, and `lat/lng`. Partner stores onboard with the same autocomplete. Public `/[username]` still shows area/city only (never street address or coordinates). |
| **Store Discovery** | Shows active partner stores sorted by distance up to a **configurable discovery radius** (`storeDiscoveryRadiusKm`, default **30 km**, editable in `/admin/settings`). **Always displays a "Request a store" form** — even when nearby stores already exist — so women who prefer another store in the same area can submit it and Gumdrup can collate demand for future partnerships. |
| **Categories & Products** | **Gumdrup owns the Categories** (keeping the brand strictly curated). **Partner Stores submit products** into those categories for **Root Admin approval**. Once approved, stores can freely update prices. Stores have a configurable **product slot cap** (10 default globally in `/admin/settings` + optional per-store override); when full, stores can deactivate/replace an item to add a new one. |
| **Multi-Store Basket & Item Locking** | She can pick items from **one or multiple nearby partner stores**. If she adds from more than one store, Gumdrup clearly notifies her that she'll need to visit each store to pick them up and **automatically disables Personal Shopper & Delivery** for that basket (keeping single-store baskets eligible for Personal Shopper with zero operational confusion). Once an item is **paid for in the current cycle**, it is **locked** and cannot be removed until the next cycle (unpaid items can be swapped/added up to the cap). Items covered by **rollover are NOT locked**. |
| **Care Credits & Rollover** | 100% of item subtotal converts into **Gumdrup Care Credits** for that cycle. Any unspent credit automatically rolls into the next cycle and marks matching basket items as *"Covered from last cycle"* (preventing a "trapped wallet" UX). |
| **Self-Funding ("Set aside for myself")** | Re-introduced with warmer framing so a woman who receives random cash/stipends can pre-fund items into her Care Credits right away (ensuring her care is secured before her cycle run) or use Gumdrup as a personal care shopper. |
| **Universal Care Pass & 4-Digit Rotating PIN** | Redeemable at **any participating partner store**. Cashier scans QR (or enters 6-char code) and enters till total → her Care Pass shows store name + exact amount + single-use **4-digit rotating PIN** if covered, or a **gentle private split-payment message** if short. If shopping at a different store than where her basket was curated, shows: *"Your care basket wasn't curated at {Store Name} — you can still shop here, though prices may vary."* |
| **Personal Shopper & Delivery** | Optional upgrade seeded at **₦20,000** (configurable; e.g. ₦5k store concierge fee + distance-tiered/flat ₦5k delivery allowance + ₦10k Gumdrup margin). Available on **single-store baskets** — always open on `/[username]` until one contributor claims it, **plus** an optional **"Book Personal Shopper myself"** button on her Care Pass. Handled via the partner store's shared `/partner` queue (resignation-proof) with address confirmation, swap calls, PIN-verified till spend, and 3-layer audible/visual alerts. |
| **Digital Giver Notes & Past Baskets** | **Re-enabled digitally (no printing):** Givers can leave an optional kind note at checkout, which she reads right inside her **paid basket & Care History** (`/my-list/history`, linked prominently from `/my-list`), showing all past & current cycles, who showed up, their notes, and rollover/redemption summaries. |
| **Navigation UX** | Global top brand-pink navigation progress bar + Next.js App Router `loading.tsx` skeletons on dynamic routes so page transitions feel immediate instead of stuck. |

---

## Phased Implementation Breakdown

### Phase 1 — Global Navigation Loader, Pricing Engine & 2-Day Cycle Window
**Goal:** Immediately fix perceived navigation lag across the app, simplify the fee/cycle rules to the new model, and establish clean configurable settings before building the store/credit layers.

1. **Instant Navigation Feedback (UX Loader):**
   - Build a lightweight global top progress bar (`src/components/NavigationProgress.tsx`) mounted in `src/app/layout.tsx` using Gumdrup brand pink (`var(--color-primary)`) that triggers immediately on internal `<Link>` clicks and completes when `usePathname()` / `useSearchParams()` update.
   - Add tonal, flat `loading.tsx` skeletons (matching `AGENTS.md` flat surfaces, zero shadows/gradients) for dynamic routes:
     - `src/app/my-list/loading.tsx`
     - `src/app/[username]/loading.tsx`
     - `src/app/admin/loading.tsx`
     - `src/app/order/[reference]/loading.tsx`
     - `src/app/partner/loading.tsx` (added with Phase 4)
2. **Simplified Configurable Settings (`src/lib/settings/schema.ts` & `/admin/settings`):**
   - Replace tiered 30%/25% + fixed delivery fee with:
     - `serviceFeePercent` (default `5`, min `0`, max `30`)
     - `serviceFeeMinKobo` (default `25_000` = ₦250, min `0`)
     - `personalShopperFeeKobo` (default `2_000_000` = ₦20,000)
     - `storeConciergeFeeKobo` (default `500_000` = ₦5,000)
     - `deliveryAllowanceTiers` (distance-tiered flat store delivery allowances, e.g. `0–8 km: ₦4,000`, `8–18 km: ₦5,500`, `18–30 km: ₦7,000`, or flat `₦5,000`)
     - `defaultStoreProductSlots` (default `10`, min `1`, max `100`)
     - `storeDiscoveryRadiusKm` (default `30`, min `1`, max `200`)
     - `giftingCutoffDaysBeforePeriod` (default **`2`**)
3. **Updated Pricing & Cycle Calculators:**
   - Update `src/lib/pricing/fees.ts`:
     - Item checkout: `itemsSubtotalKobo + max(round(subtotal * serviceFeePercent / 100), serviceFeeMinKobo)` (0 delivery, 0 packaging).
     - Optional Personal Shopper line: `personalShopperFeeKobo` (exempt from extra item service charge or included cleanly as configured).
   - Update `src/lib/cycle/calculator.ts` so gifting remains open until **2 days before predicted period start** (with automatic rollover to next cycle after cutoff).
4. **Tests:** Unit tests for new percentage + floor fee math, Personal Shopper pricing, and 2-day cycle cutoff calculations.

---

### Phase 2 — Places Autocomplete, Partner Stores & Category-Governed Store Products
**Goal:** Replace manual Country/City/Zone/Address forms with a single Places Autocomplete location picker, onboard Partner Stores with geospatial discovery (up to 30 km), and shift product creation to Partner Stores inside Gumdrup-owned Categories.

1. **Single Location Autocomplete Component (`src/components/LocationAutocomplete.tsx`):**
   - Powered by Google Places Autocomplete (with a clean structured manual fallback when `GOOGLE_MAPS_API_KEY` is unset in dev/tests).
   - Returns `{ formattedAddress, city, citySlug, area, countryCode, lat, lng }`.
   - Replaces separate Country, City, Zone, and Street Address inputs across both **User Onboarding** (`GuestOnboardingFlow.tsx` / `/my-list`) and **Partner Store Onboarding**.
2. **Database Collections & Geospatial Indexes (`src/lib/db/collections.ts`, `indexes.ts`):**
   - `care_categories`: Gumdrup-owned categories (`slug`, `name`, `description`, `sortOrder`, `active`).
   - `partner_stores`: `name`, `branchName`, `city`, `citySlug`, `area`, `formattedAddress`, `location: { type: "Point", coordinates: [lng, lat] }` (`2dsphere` index), `phone`, `whatsappPhone`, `managerEmail`, `staffEmails[]`, `bankDetailsEncrypted` (AES-256-GCM), `bankName`, `bankLast4`, `maxProductSlotsOverride?: number | null`, `active`.
   - `store_products`: `storeId`, `categoryId`, `name`, `description`, `brandName?`, `photoUrl`, `priceKobo`, `approvalStatus: "pending" | "approved" | "rejected"`, `rejectionReason?`, `active`, `createdAt`, `updatedAt`.
   - `store_requests`: *"Request a store in your area"* submissions (`storeName`, `area`, `city`, `lat`, `lng`, `userId`, `status`).
3. **Admin Management Screens:**
   - `/admin/categories`: Root Admin creates, edits, orders, and toggles Gumdrup-owned categories.
   - `/admin/stores`: Root Admin onboards/edits Partner Stores using Location Autocomplete, sets optional per-store slot overrides, manages authorized staff emails, and views collated **Store Requests** (grouped by store/area to prioritize next partnerships, even in cities/areas that already have partner stores).
   - `/admin/products-review`: Root Admin reviews `pending` store product submissions (1-click Approve / Reject with reason).
4. **Store Discovery & Multi-Store Basket Selection:**
   - `GET /api/stores/nearby?lat=...&lng=...`: Returns active partner stores sorted by distance within the configured `storeDiscoveryRadiusKm` (default 30 km, e.g. `2.4 km away`), plus `"Request a store"` endpoint.
   - Onboarding & `/my-list` prompt: *"Enter your location to see partner stores near you"* → browse nearby partner stores' approved products grouped by Gumdrup's categories (with store filter tabs).
   - **Multi-store clarity banner:** If she picks items from 2+ stores in the same cycle, clearly display a gentle heads-up explaining that she'll need to visit each store in person and that **Personal Shopper & Delivery** is disabled unless all items are from a single store.
   - **Always-visible "Request a store" prompt:** Shown beneath the store list regardless of whether stores already exist nearby (*"Have another favourite store you'd rather shop at? Request it here"*), feeding directly into Admin's collated demand queue.
5. **Tests:** Geospatial configurable-radius sorting/filtering, global vs per-store slot cap enforcement, approval workflow, multi-store Personal Shopper gating, and free price updates on approved products.

---

### Phase 3 — Care Credits Ledger, Automatic Cycle Rollover, Item Locking & Self-Funding
**Goal:** Convert funded gifts into Care Credits, automatically roll unused credits into next cycle's basket without locking rollover items, enforce paid-item locking, and bring back self-funding cleanly.

1. **Care Credits Ledger (`care_credit_entries` + Cycle Balance Calculation):**
   - Every settled `payment.succeeded` webhook for item lines credits `100%` of `itemsSubtotalKobo` into the recipient's active cycle ledger (`type: "contribution"`).
   - Tracks `fundedKobo`, `rolledInKobo`, `redeemedKobo`, and `availableKobo = fundedKobo + rolledInKobo - redeemedKobo`.
2. **Automatic Cycle Rollover Service (`src/lib/credits/rollover.ts`):**
   - When a new cycle opens (or on first read after the previous cycle ends), any remaining `availableKobo > 0` from the previous cycle automatically creates a `rollover_out` / `rollover_in` ledger entry into the new cycle.
   - Allocates `rolledInKobo` across the recipient's new-cycle basket items to mark covered items as **`covered_by_rollover`** (displayed as *"Covered from last cycle"* on both her basket and her public `/[username]` link).
3. **Strict Paid-Item Locking (vs. Unlocked Rollover Items):**
   - Items with status **`paid`** (funded by a real payment in the current cycle) are **locked** — the wishlist save API (`PUT /api/me/wishlist`) and UI prevent removing or replacing them until the next cycle, while allowing adding/swapping unpaid items up to the cap.
   - Items marked **`covered_by_rollover`** remain **editable/removable** — if she swaps or removes one, her rollover credit dynamically re-allocates across her updated basket!
4. **Digital Giver Notes & Enhanced Past Baskets View (`/my-list/history`):**
   - Restore optional digital giver note input on `/[username]` checkout (persisted on `OrderDocument.giver.note`, never printed physically).
   - Display giver notes cleanly on her **Paid Basket & Past Baskets** view (`/my-list/history`, linked prominently from the `/my-list` sidebar), alongside cycle status, who showed up, and rollover/redemption summaries.
5. **Re-Labelled Self-Funding ("Set aside for myself"):**
   - Accessible directly inside `/my-list` (e.g. *"Set aside for myself"* action on unpaid basket items, plus optional *"Book Personal Shopper myself"* on her Care Pass).
   - Framed around setting aside care funds ahead of time so the money is safely earmarked for her store run (or personal shopper) when her cycle arrives.
   - Uses the exact same checkout, Bachs payment, 5% service charge, and Care Credits ledger flow as friend contributions (`payerType: "owner"`).
5. **Tests:** Credit accrual, rollover allocation, dynamic re-allocation when swapping rollover items, strict 409 lock rejection when attempting to remove a paid item, and owner self-funding settlement.

---

### Phase 4 — Universal Care Pass, 4-Digit Rotating PIN & Partner Store Portal (`/partner`)
**Goal:** Ship the 15-second in-store QR + 4-digit rotating PIN redemption experience, cross-store flexibility with price-variance notice, and 100%-payout reconciliation for partner stores.

1. **Recipient Care Pass (`/my-list` → Care Pass Tab / `/my-pass`):**
   - Displays scannable **QR code** (encodes signed non-PII pass token) + **6-character backup code** + her available Care Credits for this cycle + list of nearby participating stores.
   - Polls `/api/me/care-pass/active-request` every 2 seconds while open.
   - **When a cashier submits a till amount:**
     - **If shopping at a different store than where her basket was curated:** Shows clear heads-up banner:
       > *"Your care basket wasn't curated at {Store Name} — you can still shop here, though prices may vary."*
     - **If credits cover the amount:** Displays `{Store Name} is requesting ₦X,XXX`, a fresh **single-use 4-digit rotating PIN** (2-minute expiry, bound strictly to store + amount, max 3 tries), countdown timer, and a **Cancel** button.
     - **If credits are short:** Displays a gentle, private split-payment message:
       > *"This total (₦X,XXX) is a little above your available Care Credits (₦Y,YYY). Ask the cashier to apply ₦Y,YYY on Gumdrup and cover the remaining ₦Z,ZZZ at the counter."*
2. **Partner Store Portal (`/partner`):**
   - Role-gated to `store_staff` (authorized via `partner_stores.staffEmails`) and `root`.
   - **Cashier Redemption Tab (`/partner/redeem`):**
     - Camera QR scanner + 6-character code input.
     - Displays **recipient first name only** (never her balance, phone, or basket history).
     - Cashier enters till amount → taps **Request approval**:
       - If covered: prompts cashier to enter the **4-digit PIN** the customer reads aloud → atomic verification + Care Credit deduction + instant **green Verified Receipt** on both screens!
       - If short: displays a neutral, discreet message (*"Please check with customer to adjust or split the amount"*) with a 1-tap **Enter new amount** button.
   - **Store Products Tab (`/partner/products`):**
     - Shows slot usage (e.g. `7 / 10 slots used`), lets store submit new products into Gumdrup's categories (with R2 image upload), edit shelf prices on approved items freely, or deactivate/replace an item when slots are full.
   - **Store Payouts Tab (`/partner/payouts`) & Root Admin Settlement (`/admin/payouts`):**
     - 100% of every completed redemption queues automatically for bank transfer to the store's encrypted bank account (grouped by store, marked paid with bank transfer reference by Root Admin).
3. **Tests:** PIN expiry, max 3 wrong PIN attempts, amount/store binding, atomic double-spend prevention, cross-store heads-up flag, split-payment insufficient-credit response (zero balance leak to cashier), and 100% store payout aggregation.

---

### Phase 5 — Personal Shopper Upgrade, Store Concierge Queue & 3-Layer Store Alerts
**Goal:** Add the high-margin, optional Personal Shopper & Delivery upgrade (open until claimed or self-booked), backed by a resignation-proof store concierge queue and unmistakable Vercel-native alerts.

1. **Personal Shopper Upgrade Purchase Flow (Single-Store Baskets Only):**
   - Automatically enabled only when all items in her basket come from **1 partner store** (hidden/disabled with a gentle explanation when a basket spans multiple stores, avoiding awkward partial-store shopping & stock-swap conflicts).
   - Displayed as a featured optional card on `/[username]` (always open until one giver pays for it — atomically claimed on settlement so it can never be bought twice) AND available as **"Book Personal Shopper myself"** on her Care Pass.
   - Priced from `settings.personalShopperFeeKobo` (seeded at **₦20,000**).
   - Creates a `personal_shopper_orders` record tied to her basket's chosen partner store (`status: "open"`).
2. **Store Concierge Queue (`/partner/deliveries`):**
   - Shared across all authorized staff at that store (if an attendant resigns, store simply updates staff access).
   - Atomic **Claim order** button → unlocks:
     - Her funded basket items + available Care Credit spend limit.
     - One-tap **Call / WhatsApp customer** button to confirm delivery address (saved autocomplete address vs. updated drop-off) and agree on any out-of-stock brand/item swaps.
     - **Finalize till total** using the same **4-digit rotating PIN** flow (plus optional till-receipt photo upload) so product spend is verified and deducted cleanly from her Care Credits.
     - Status progression: `open → claimed → shopping → out_for_delivery → delivered`.
   - On `delivered`: automatically queues the store's **₦5,000 concierge fee + distance-tiered flat delivery allowance** alongside the 100% product spend in `/admin/payouts`.
3. **3-Layer Vercel-Native Store Alert System (No WebSockets Required):**
   - **Layer 1 (Closed-browser guaranteed alert):** Instant **WhatsApp** (Meta WhatsApp Cloud API or Termii) + **Email** alert sent to the store's designated phone/manager the second a Personal Shopper payment webhook settles.
   - **Layer 2 (In-dashboard audible + visual alert):** `/partner` polls `/api/partner/alerts` every 12 seconds; new unclaimed deliveries trigger a **repeating Web Audio chime** (unlocked via a 1-tap *"Sound alerts on"* toggle), a bold top alert banner, tab title indicator (`(1) New Delivery!`), and optional **Web Push notification** (VAPID).
   - **Layer 3 (Escalation):** Scheduled check / cron alerts the store manager + Root Admin if a paid delivery stays unclaimed beyond 20 minutes.
4. **Tests:** Atomic Personal Shopper claim (preventing duplicate purchase), concierge status transitions, distance-tiered delivery allowance math, and alert dispatch/deduplication.

---

### Phase 6 — Editorial Checkout Redesign, Transparency Notes, Copy Refresh & Cleanup
**Goal:** Bring the checkout & order pages visually in line with the editorial design system across the rest of Gumdrup, add clear customer-facing flexibility notes, refresh landing copy, and retire obsolete fulfilment/packaging code.

1. **Editorial Checkout & Order Status Redesign (`/[username]`, `/order/[reference]`, self-funding):**
   - Upgrade [GiftPageClient.tsx](file:///Users/mac/Documents/gumdrup-care/src/app/%5Busername%5D/GiftPageClient.tsx), [gift-page.module.css](file:///Users/mac/Documents/gumdrup-care/src/app/%5Busername%5D/gift-page.module.css), and [OrderStatusClient.tsx](file:///Users/mac/Documents/gumdrup-care/src/app/order/%5Breference%5D/OrderStatusClient.tsx) to match the editorial aesthetic of the landing page, sign-in, onboarding, and `/my-list`:
     - **Bodoni Moda** display headings & editorial rhythm; **Onest** body copy.
     - **Soft `4px` corner roundness** on all buttons, inputs, and cards (replacing mixed pill buttons).
     - Flat tonal blush-white (`#FFF7F8`), white (`#FFFFFF`), blush (`#F9DAE0`), and whisper-lavender (`#F4EFF9`) panels with zero shadows or CSS gradients.
     - Clean mobile-first (`360px`) + structured desktop sticky summary layout.
2. **Required Checkout & Care Pass Transparency Notes:**
   - Display two clear, warm, reassuring notes directly on the gifting/checkout view (and mirrored on her Care Pass / basket):
     - **Brand & Item Flexibility:** *"If her chosen brand or item isn't available in-store, she's free to pick another brand or self-care item she loves with her Care Credits."*
     - **Partial Basket / Counter Top-Up:** *"If her full basket isn't covered before her cycle starts, she can still redeem everything funded so far and simply cover any remaining balance at the counter."*
3. **Landing Page Photography, Copy & FAQ Refresh (`src/app/page.tsx`):**
   - **Keep the hero image** (`public/images/hero-blush-editorial.webp`) unchanged.
   - **Replace boxed-delivery editorial images** (`care-pack-still-life.webp`, `gifting-moment.webp` — anything showing cardboard shipping boxes) with fresh, matching blush/warm-neutral editorial photography showing curated period/self-care essentials (flat-lay/vanity/tote-bag care haul) and a warm in-store / self-care moment without shipping cartons.
   - Update steps, value props, and FAQs to reflect **Partner Stores**, **Care Credits + Automatic Cycle Rollover**, **5% service charge (0% delivery/packaging)**, **2-day cycle window**, **Set aside for myself**, and **Optional Personal Shopper & Delivery**.
4. **Legacy Code Cleanup & Full Verification:**
   - Remove deprecated physical-packaging and legacy vendor-per-item fulfilment files (`src/lib/packaging/`, `src/app/admin/packaging/`, `src/components/PackagingSelector.tsx`, old `/self-buy` route if superseded by inline `/my-list` flow, legacy delivery-coverage refund code).
   - Run full test suite (`npm test`), TypeScript check (`npm run typecheck`), ESLint (`npm run lint`), and end-to-end manual walkthrough with Bachs Sandbox.

---

### Phase Delta — WhatsApp Cycle Reminders (Self + Family & Friends) ✅ COMPLETED
**Goal:** Extend the existing email-only cycle reminder engine (`src/lib/reminders/`) with Meta WhatsApp Cloud API templates (registered in `WHATSAPP_TEMPLATES` in `src/lib/notifications/whatsapp.ts`) so both recipients and opted-in family/friends get timely WhatsApp nudges to fill her basket ahead of her cycle.

1. **Template Registry (`src/lib/notifications/whatsapp.ts`):**
   - Add dedicated approved Meta template names in code alongside `newDelivery`:
     - `ownerCycleReminder` — gentle heads-up to the recipient on her saved WhatsApp phone to review/fund her upcoming care basket (or share her link).
     - `giverCycleReminder` — friendly reminder to opted-in family/friends with a one-tap link back to `/[username]` to refill her basket.
2. **Optional Giver WhatsApp Opt-In & Preferences:**
   - Add optional WhatsApp phone capture alongside the reminder opt-in checkbox on `/[username]` checkout (stored privately on `reminder_consents` with clear opt-out/unsubscribe support).
   - Allow recipients to toggle Email vs. WhatsApp (or both) inside the **"Set aside for myself"** reminder settings on `/my-list`.
3. **Multi-Channel Reminder Cron (`/api/cron/reminders`):**
   - Dispatch both Email and Meta WhatsApp Cloud API reminders idempotently (deduplicated per `(packageId, kind, channel, recipient)` in `reminder_deliveries`).
4. **Tests:** Consent capture, channel opt-out, idempotent WhatsApp + email reminder dispatch, and template payload verification.
