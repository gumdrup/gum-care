# Gumdrup

Warm period care wishlists built with Next.js (App Router), strict TypeScript, MongoDB (official driver + Zod), Auth.js (Google + SMTP email codes), and Vercel.

## Phase 1: Foundations (Completed)

What was built in Phase 1:

- **App scaffold & tooling:** Next.js App Router with strict TypeScript, ESLint, Vitest, GitHub Actions CI (`.github/workflows/ci.yml`), and Vercel configuration (`vercel.json`).
- **Design tokens:** PRD palette, spacing, dark mode, Bodoni Moda + Onest self-hosted via `next/font` (with Naira `₦` fallback and Onest-only admin screens), dark forest text on peach buttons, flat borderless tonal surfaces, and no red anywhere (`src/app/tokens.css`).
- **MongoDB Atlas connection & startup indexes:** Singleton connection helper (`src/lib/db/client.ts`) with idempotent `ensureIndexes` (`src/lib/db/indexes.ts`) executed once on first DB use.
- **Auth.js (Google + SMTP 6-digit email codes):**
  - Google OAuth sign-in (required for root and location admins).
  - 6-digit one-time email codes sent via transactional SMTP (`nodemailer`), stored as HMAC-SHA256 hashes with 10-minute TTL, 5-attempt cap, and atomic single-use consumption (`src/lib/auth/email-code.ts`).
- **Roles & shared server guard:** `src/lib/auth/guard.ts` resolves live roles (`root`, `location_admin`, `user`) and assigned locations on every request, enforces server-side 401/403 checks across pages, route handlers, and server actions, and builds MongoDB location query filters.
- **Configurable settings & audit log:** All 14 PRD tunable settings stored in MongoDB (`src/lib/settings/schema.ts`, `src/lib/settings/service.ts`) with strict Zod validation, integer kobo money storage, ~60-second in-memory cache, root-only mobile-first & desktop-responsive Settings UI (`/admin/settings`), and audit logging (who, when, old value, new value).

## Phase 2: Her Side (Completed)

What was built in Phase 2:

- **Her setup & list workspace (`/my-list`):** Authenticated setup for name, private phone number, username claim (`gumdrup.com/<username>`), private cycle dates, city/address, optional header image, list builder, and one shareable link.
- **Username rules & redirects (`src/lib/username/rules.ts`):** Enforces 3–20 char format, reserved-name blocklist, offensive-name filter, case-insensitive unique index, configurable 30-day change cooldown (from `settings`), and `username_redirects` from old names.
- **Pure cycle calculator (`src/lib/cycle/calculator.ts`):** Pure, tested UTC date function computing predicted start, ship date (snapped to nearest delivery day), and gifting cutoff using lead times read from `settings`. Syncs her `packages` record automatically.
- **Cities, private address & waitlist (`src/lib/location/cities.ts`):** Seeds `cities` from `openCities` setting (Abuja, Lagos, Port Harcourt). Unsupported cities join `city_waitlist` with no share link; open cities store her address privately and derive only her public delivery zone.
- **Master catalogue (`/admin/catalogue`, `src/lib/catalogue/service.ts`):** Root admin manages products with per-city integer kobo pricing (seeded with 4 starter items). Her list shows only active items enabled for her city and enforces `itemsPerList` from `settings`.
- **Header image & moderation (`/api/me/header-image`, `src/lib/media/header-image.ts`):** Crops JPG/PNG uploads (up to `headerImageMaxSizeBytes` from `settings`) to a `1200×400` banner with `sharp`, stores in Cloudflare R2, and checks via OpenAI's moderation API (`omni-moderation-latest`). Flagged images are rejected; unreachable/errored moderation leaves images `pending` and hidden from public responses.
- **Public list privacy serializer (`/api/public/lists/[username]`):** Strict allow-list serializer returning only public fields (never address, phone, cycle dates, or unapproved header images), verified by automated response-scanning tests.

## Phase 3: Giver Side and Payments (Completed)

What was built in Phase 3:

- **Public gift page & share preview (`/[username]`, `/[username]/opengraph-image`):** Server-rendered public care list with `noindex, nofollow` metadata (`X-Robots-Tag` on APIs), per-IP lookup rate limiting (`src/lib/rate-limit.ts`), old-username redirects, and dynamic OpenGraph share card showing only her name and approved header image (never address, phone, cycle dates, or unapproved images).
- **Cookie-backed cart & atomic holds (`src/lib/gifting/store.ts`, `src/lib/gifting/service.ts`):** No giver account needed (`gumdrup_cart` HttpOnly cookie). Adding an item takes an atomic conditional hold (`settings.holdDurations.initialMinutes`); starting payment extends it (`paymentExtensionMinutes`). Expiry is checked on read.
- **Server-side fees & delivery once (`src/lib/pricing/fees.ts`):** Calculates tiered service fees from `settings.serviceFeeTiers` (default 30% up to ₦5,000, 25% above, rounded to nearest ₦50), sums them into one line with a tap-to-open `Why?` explanation, charges delivery once per package (second giver sees "Delivery already covered"), and snapshots all fee/delivery/cap rules onto every order.
- **Giver options & consent:** Name or anonymous toggle, optional note, required receipt email, and optional next-cycle email reminder stored with consent metadata in `reminder_consents`.
- **Payment provider abstraction & signed webhooks (`src/lib/payments/`):**
  - `fake` dev/test provider (`src/lib/payments/fake.ts`, `/checkout/fake/[reference]`) using HMAC-SHA256 webhook verification (`x-fake-signature`) so local development exercises the exact signed webhook flow. Blocked in production.
  - `bachs.io` adapter (`src/lib/payments/bachs.ts`) currently fail-closed until the remaining API contract details (checkout session endpoint/response shape, `X-Bachs-Signature` format, webhook payload amount units, and `charge_id` mapping) are confirmed from full bachs.io developer docs.
  - Idempotent webhook settlement backed by unique indexes on `orders.reference` and `payment_events.eventId`.
- **Cutoff rollover, late payments & refunds (`/order/[reference]`, `/admin/refunds`):** Gifts paid after the gifting cutoff automatically land in her next package. If a late payment lands after a hold expires and someone else took the item, the line is marked `refund_due`, recorded in `refund_dues` (visible to root admin at `/admin/refunds`), and the giver can choose to roll it to her next package on `/order/[reference]`.

## Phase 4: Fulfilment and Admin (Completed)

What was built in Phase 4:

- **Server-side location authorisation (`src/lib/fulfilment/authz.ts`):** Every fulfilment query filters by assigned cities/zones on the server. Removing a city hides unclaimed packages immediately while keeping already-claimed packages visible until `Delivered`. Location admins cannot edit their own cities.
- **AES-256-GCM field-level encryption (`src/lib/crypto/field-encryption.ts`):** Vendor bank details are encrypted at rest with a fresh 12-byte IV keyed from `FIELD_ENCRYPTION_KEY`, write-only for location admins (last 4 digits shown), decrypted only on root's payables screen, and redacted from logs.
- **Location admins, cities & waitlist (`/admin/team`, `/admin/cities`):** Root invites location admins by Google email, assigns multiple cities/zones, sets default flat commission per admin, and opens or closes cities with live waitlist counts and optional waitlist email notifications — zero redeploy required.
- **Vendors & catalogue gating (`/admin/vendors`, `src/lib/catalogue/service.ts`):** Location admins add their own city vendors with encrypted bank details and agreed item supply prices. Catalogue items appear in a city only when at least one active vendor there supplies them.
- **Fulfilment queue, atomic claiming & address safeguards (`/admin/packages`, `/admin/packages/[id]`):** Atomic conditional claim so two admins racing have one winner. Delivery address and phone unlock only after claiming, are logged in `address_access_logs` on every view (no export button), and hide again once `Delivered`. Assigning a vendor builds a prefilled `wa.me` WhatsApp order and creates a `vendor_payables` record.
- **Manual root payables & earnings (`/admin/payables`, `/admin/earnings`):** Payables grouped by vendor with decrypted bank details and manual transfer reference recording (advancing the package to `Vendor paid`, with no automated payout API). Commission counts as earned only at `Delivered`, with week/month/all-time totals, root per-package commission overrides, and root margin breakdown.
- **Open-package alerts & hourly schedule (`src/lib/notifications/channel.ts`, `src/lib/fulfilment/alerts.ts`, `/api/cron/open-packages`):** Opens packages when the basket fills or after cutoff (hourly schedule in `vercel.json`), alerting assigned city admins (and root unless switched off in settings) once per recipient via `NotificationChannel` with no address, recipient name, or cycle data.

## Phase 5: Records, Reminders, Top Carer & Buy It For Myself (Completed)

What was built in Phase 5:

- **Her history view (`/my-list/history`, `/api/me/history`):** Newest-first list of past and current packages showing ship date, status, items, and giver label (giver's name, `"Someone kind"` for anonymous, or `"From you"` for self-purchases) — never displaying any naira/kobo amounts.
- **Pure Top Carer & giver streak (`src/lib/records/top-carer.ts`):** Counts distinct cycles (not naira) over her last 6 cycles, breaks ties in favour of the most recent giver, excludes owner self-purchases, and excludes anonymous givers unless they opt in. Private to her by default with a toggle to show a public badge on `/[username]`. Givers arriving via reminder links see their streak (e.g. *"You have cared for Ada 3 cycles in a row"*).
- **Hourly Vercel Static Schedule & `ReminderChannel` (`vercel.json`, `src/lib/reminders/`, `/api/cron/reminders`):** One hourly static schedule (`schedules` in `vercel.json`) queries the database for due giver and opted-in owner reminders (~10 days before ship date via `settings.reminderLeadTimeDays`), skips full packages, and sends at most once per package/recipient via SMTP behind `ReminderChannel`.
- **Signed Fill-basket & link-scanner-safe Cancel flows (`src/lib/reminders/tokens.ts`, `/reminders/cancel`, `/api/reminders/cancel`):** `Fill basket` links carry a signed token prefilling the giver's email and offering one-tap addition of their previous items on `/[username]`. `Cancel reminders` links open a confirmation page where `GET` mutates nothing and explicit `POST` deletes reminder contact details and pending reminders.
- **Buy it for myself (`/self-buy`, `/api/me/self-buy`):** Opt-in (off by default, stored with consent record; no card stored and no automatic charge). Shows only unpaid items on her list with prices visible, all ticked and editable, running through the shared `createCheckoutForItems` (`payerType: "owner"`) flow with holds, service fees, delivery-once rule, and cutoff.
- **Account & data deletion (`/api/me/account`):** Authenticated deletion removes her profile, list, address, phone, cycle dates, redirects, waitlist, and reminder consents while retaining anonymised payment records for accounting.

## Phase 6: Hardening and Launch (Completed)

What was hardened and added in Phase 6:

- **Role & location authorisation matrix (`src/lib/security/authorization-matrix.test.ts`):** Automated CI suite testing every role (`unauthenticated`, `user`, `location_admin` across multiple cities, `root`) against every admin and account API endpoint.
- **Rate limiting everywhere (`src/lib/rate-limit.ts`):** Fixed-window rate limiters with `429` + `Retry-After` on username lookups (`/[username]`, `/api/gifts/[username]`, `/api/public/lists/[username]`, `/api/public/username/check`), sign-in email codes (`/api/auth/email-code/request`), checkout (`/api/gifts/[username]/checkout`, `/api/me/self-buy`), and payment webhooks (`/api/webhooks/payments`).
- **Redacted logging, error monitoring & PostHog metrics (`src/lib/observability/telemetry.ts`, `src/lib/security/redaction.test.ts`):** Deep redaction of addresses, Nigerian/international phones, 10-digit NUBAN account numbers, AES-256-GCM ciphertexts, emails, and tokens across logs, error reports, and PostHog events.
- **Secrets & client-boundary audit (`src/lib/security/secrets-audit.test.ts`, `.github/workflows/ci.yml`):** Automated checks across `src/`, `.env.example`, and `.next/static/` ensuring zero hardcoded secrets, zero secret `NEXT_PUBLIC_` vars, zero unredacted `console.*` calls, and zero server-only secret imports in client components.
- **Checkout & holds load test (`src/lib/security/load-holds.test.ts`):** Stress tests 50 concurrent givers racing for 4 items plus 20 concurrent webhook replays.
- **NDPA consent copy & operations runbook (`src/lib/privacy/ndpa.ts`, `docs/RUNBOOK.md`):** NDPA notices for phone numbers and reminders, plus runbooks for refunds, failed deliveries, unresponsive vendors, webhook outages, MongoDB backup/restore drills, Vercel Pro setup, and the Abuja soft-launch checklist.

## Local development

1. Copy `.env.example` to `.env.local` and fill in your credentials:
   ```bash
   cp .env.example .env.local
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the development server:
   ```bash
   npm run dev
   ```
4. Run checks (typecheck, lint, tests, production build):
   ```bash
   npm run typecheck && npm run lint && npm test && npm run build
   ```

## Deploying to Vercel

1. Connect the repository to a Vercel project (`framework: nextjs`).
2. Add the environment variables listed below in **Project Settings → Environment Variables**.
3. Configure your Google OAuth authorized redirect URI as `https://<your-domain>/api/auth/callback/google`.
4. Deploy. Verify `/api/health` returns `200 OK`, sign in as a `ROOT_ADMIN_EMAILS` account via Google, and confirm `/admin/settings` loads and saves changes while non-root accounts receive `403`.

## Environment variables

Every variable is templated in [`.env.example`](./.env.example). Never commit real values.

| Variable | Required in Phase 1 | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB Atlas connection string. |
| `MONGODB_DB_NAME` | Optional | Database name (falls back to URI path or `gumdrup`). |
| `AUTH_SECRET` | Yes | 32-byte random secret used by Auth.js and email-code HMAC hashing (`openssl rand -base64 32`). |
| `AUTH_URL` | Yes (prod) | Canonical app URL (e.g. `https://gumdrup.com` or `http://localhost:3000`). |
| `ROOT_ADMIN_EMAILS` | Yes | Comma-separated list of emails granted Root Admin access (Google sign-in only). |
| `GOOGLE_CLIENT_ID` | Yes | Google OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | Yes | Google OAuth client secret. |
| `SMTP_URL` | Yes | Transactional SMTP URL for one-time email sign-in codes (e.g. `smtps://user:pass@smtp.provider.com:465`). |
| `SMTP_FROM` | Optional | Sender header for outgoing emails (defaults to `Gumdrup <noreply@gumdrup.com>`). |
| `FIELD_ENCRYPTION_KEY` | Phase 4 | 32-byte base64 AES-256-GCM key for vendor bank details. |
| `CRON_SECRET` | Phase 4 | Bearer secret authenticating scheduled calls to `/api/cron/open-packages`. |
| `R2_ACCOUNT_ID` | Phase 2 | Cloudflare R2 account ID for header image storage. |
| `R2_ACCESS_KEY_ID` | Phase 2 | Cloudflare R2 access key ID. |
| `R2_SECRET_ACCESS_KEY` | Phase 2 | Cloudflare R2 secret access key. |
| `R2_BUCKET_NAME` | Phase 2 | Cloudflare R2 bucket name. |
| `R2_PUBLIC_URL` | Phase 2 | Public CDN base URL for approved header images. |
| `OPENAI_API_KEY` | Phase 2 | OpenAI API key for automated header image moderation (if unset or unreachable, images stay pending). |
| `PAYMENT_PROVIDER` | Payments | `"paystack"` (production default), `"flutterwave"`, or `"fake"` for local development/testing (blocked in production). |
| `FAKE_PAYMENT_WEBHOOK_SECRET` | Payments (dev) | HMAC secret used by the local fake payment provider. |
| `PAYSTACK_SECRET_KEY` | Payments | Paystack secret key (`sk_test_…` / `sk_live_…`). Also verifies the `x-paystack-signature` webhook header. |
| `PAYSTACK_BASE_URL` | Payments (opt) | Paystack API base URL (defaults to `https://api.paystack.co`). |
| `FLUTTERWAVE_SECRET_KEY` | Payments (fallback) | Flutterwave secret key, only when `PAYMENT_PROVIDER=flutterwave`. |
| `FLUTTERWAVE_WEBHOOK_HASH` | Payments (fallback) | Flutterwave dashboard webhook hash (`verif-hash` header). |
| `WORKER_URL` | Worker | Worker base URL (e.g. `https://worker.gumdrup.com`). Unset: jobs wait in the `worker_outbox` collection. See [`worker/README.md`](./worker/README.md). |
| `REALTIME_URL` | Worker | Socket service base URL (e.g. `https://rt.gumdrup.com`). Unset: realtime events are skipped. |
| `WORKER_SHARED_SECRET` | Worker | Signs Next → worker/socket requests and realtime tokens. Same value on Vercel and the VPS (`openssl rand -hex 32`). |
| `POSTHOG_API_KEY` | Phase 6 (opt) | PostHog project API key for non-PII PRD metrics. |
| `POSTHOG_HOST` | Phase 6 (opt) | PostHog ingest host (defaults to `https://eu.i.posthog.com`). |
| `ERROR_MONITOR_WEBHOOK_URL` | Phase 6 (opt) | Optional webhook endpoint receiving redacted error reports. |
