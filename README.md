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
| `R2_ACCOUNT_ID` | Phase 2 | Cloudflare R2 account ID for header image storage. |
| `R2_ACCESS_KEY_ID` | Phase 2 | Cloudflare R2 access key ID. |
| `R2_SECRET_ACCESS_KEY` | Phase 2 | Cloudflare R2 secret access key. |
| `R2_BUCKET_NAME` | Phase 2 | Cloudflare R2 bucket name. |
| `R2_PUBLIC_URL` | Phase 2 | Public CDN base URL for approved header images. |
| `OPENAI_API_KEY` | Phase 2 | OpenAI API key for automated header image moderation (if unset or unreachable, images stay pending). |
| `BACHS_API_KEY` | Phase 3 | bachs.io API key for checkout and refunds. |
| `BACHS_WEBHOOK_SECRET` | Phase 3 | bachs.io webhook signing secret. |
| `BACHS_BASE_URL` | Phase 3 | bachs.io API base URL. |
