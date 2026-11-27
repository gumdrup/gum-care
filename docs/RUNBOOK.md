# Gumdrup Production Runbook & Launch Checklist

This runbook covers incident handling, infrastructure choices, backup/restore drills, NDPA compliance, and the Abuja soft-launch checklist.

---

## 1. Incident Runbooks

### 1.1 Refunds (late payments, duplicate delivery, amount mismatch)
1. Open `/admin/refunds` signed in as a **Root admin** (Google sign-in).
2. Inspect open `Refund due` entries:
   - **`item_unavailable`**: Giver paid after hold expired and another giver took the item. Check whether the giver already chose **Roll to her next package** on `/order/[reference]` (status automatically flips to `Rolled to next box`).
   - **`delivery_not_needed`**: Two givers checked out concurrently before delivery was covered, or nothing from the order could ship.
   - **`amount_mismatch`**: Webhook amount differed from `order.totalKobo`; verify the real settlement amount in the bachs.io dashboard before refunding.
3. Issue the refund manually in the **bachs.io** dashboard (using `reference` and the giver's payment record) for the exact naira amount shown.
4. Return to `/admin/refunds`, paste the bachs.io refund ID into the note field, and click **Mark refunded**.
5. Never paste bank details, addresses, or phone numbers into Slack, email threads, or issue trackers.

### 1.2 Failed Deliveries
1. The location admin marks the package **Failed** on `/admin/packages/[id]` with a concise reason (e.g., *"Recipient unreachable after 3 attempts"*).
2. Root reviews the package detail and decides:
   - **Redelivery:** Coordinate with the location admin and vendor for the next fixed delivery day (Tuesday or Friday). Confirm the recipient's availability via the location admin before dispatching.
   - **Refund:** If delivery cannot be completed, issue a manual refund via bachs.io to the giver(s) on that package's paid orders and document the refund reference.

### 1.3 Vendor Not Responding
- **Before `Vendor paid`:** The location admin opens `/admin/packages/[id]`, picks an alternate active vendor in the same city from the dropdown, and clicks **Reassign vendor & update payable**. The unpaid payable updates automatically to the new vendor's prices, and a fresh WhatsApp order link is generated.
- **After `Vendor paid`:** Escalate immediately to Root. Root contacts the vendor directly by phone to recover the payment or confirm dispatch; if the vendor defaults, Root pauses the vendor (`active: false` in `/admin/vendors`), funds an alternate vendor manually, and tracks the vendor recovery separately.

### 1.4 Webhook Outage or Delayed Webhooks
- **Symptom:** A giver paid in bachs.io, returned to `/order/[reference]`, and sees **"We're confirming your payment"** (`status: pending`) for more than 2 minutes.
- **Checks:**
  1. Confirm `/api/health` returns `200 OK` and Vercel function logs show no `500`s on `/api/webhooks/payments`.
  2. Check bachs.io webhook delivery logs for HTTP `401` (verify `BACHS_WEBHOOK_SECRET`), `429` (rate limit), or `5xx`.
  3. Confirm whether the event ID already appears in `payment_events`.
- **Recovery:**
  - Trigger **Redeliver webhook** from the bachs.io dashboard. Settlement is fully idempotent (`orders.reference` + `payment_events.eventId` unique indexes), so replaying any webhook is safe and will never double-mark an item or double-charge.
  - Verify the order transitions to `paid` and items transition to `gifted` (or `refund_due` if a hold expired in the meantime).

---

## 2. Production Infrastructure & Backup / Restore Drill

### 2.1 MongoDB Atlas Tier & Backups
- **Recommended production tier:** **MongoDB Atlas M10** (or higher) in a region closest to your Vercel deployment (`eu-west-1` or `eu-west-2` for Nigeria latency).
- **Backups:** Enable **Continuous Cloud Backups** (Point-in-Time Restore) with daily snapshots retained for at least 30 days.
- **Restore drill (required before launch and quarterly thereafter):**
  1. Create a temporary staging cluster in MongoDB Atlas.
  2. Restore the latest snapshot (or a point-in-time timestamp from 1 hour ago) into the staging cluster.
  3. Point a local or preview `.env` to the restored `MONGODB_URI` and verify:
     - `settings`, `cities`, `catalogue_products`, `recipient_profiles`, `packages`, `orders`, and `vendor_payables` counts match production.
     - `decryptBankDetails` succeeds on a sample vendor using the same `FIELD_ENCRYPTION_KEY`.
     - Unique indexes exist (`ensureIndexes` succeeds cleanly).
  4. Record the drill date, restore duration, and sign-off in your ops log, then terminate the temporary staging cluster.

### 2.2 Vercel Production Plan
- **Recommended plan:** **Vercel Pro** (required for reliable hourly **Vercel Static Schedules** in `vercel.json`, extended serverless function duration for SMTP/media uploads, team access control, and production SLA).
- Ensure `CRON_SECRET` is set in Vercel Production Environment Variables so `/api/cron/open-packages` and `/api/cron/reminders` reject unauthenticated calls.

---

## 3. Error Monitoring & PostHog Metrics

- **PostHog:** Set `POSTHOG_API_KEY` and `POSTHOG_HOST` (default `https://eu.i.posthog.com`) in Vercel Production Environment Variables.
  - Emitted non-PII events (tracked via `src/lib/observability/telemetry.ts`):
    - `list_created`
    - `gift_paid` (`payerType`, `anonymous`, `itemCount`, `deliveryIncluded`)
    - `package_delivered` (`citySlug`, `onTime`)
    - `reminder_sent`
    - `account_deleted`
- **Error Monitoring:** Set `ERROR_MONITOR_WEBHOOK_URL` (or connect Sentry/Datadog ingest via `reportMonitoredError`).
- **Redaction Guarantee:** Every log record, error report, and PostHog payload passes through `sanitizeForTelemetry` (`src/lib/observability/telemetry.ts`) which strips addresses, Nigerian/international phone numbers, 10-digit NUBAN account numbers, `v1:` AES-256-GCM ciphertexts, emails, tokens, and secrets. Verified automatically in CI by `src/lib/security/redaction.test.ts`.

---

## 4. NDPA Compliance & Data Deletion

- **Consent text & versions (`src/lib/privacy/ndpa.ts`):**
  - **Phone numbers:** Disclosed directly below phone inputs during onboarding and list management (used strictly to coordinate discreet delivery until `Delivered`, never shown to givers).
  - **Giver email reminders:** Explicit opt-in checkbox at checkout (`2026-11-v1`) stored in `reminder_consents`; link-scanner-safe confirmation cancel page (`/reminders/cancel`) deletes reminder contact records on explicit `POST`.
  - **Owner "Buy it for myself" reminders:** Off by default (`2026-11-self-buy-v1`), opt-in stored on `recipient_profiles.selfBuyReminderConsent`, cancellable via `/my-list/history` or `/reminders/cancel`.
- **Working data deletion path:** Signed-in women can permanently delete their list and personal data at `/my-list/history` (`DELETE /api/me/account` with `confirm: "DELETE"`). Deletes `recipient_profiles`, `wishlists`, `username_redirects`, `city_waitlist`, and `reminder_consents`, scrubs personal email/name on `users`, and keeps only anonymised accounting payment records.

---

## 5. Launch Checklist (Abuja Soft Launch)

- [ ] Authorisation matrix, redaction, secrets audit, webhook, and load tests all pass in CI (`npm run typecheck && npm run lint && npm test && npm run build`)
- [ ] `bachs.io` contract details confirmed in `src/lib/payments/bachs.ts`, `PAYMENT_PROVIDER=bachs` set in production, and both a real test payment and a real refund have succeeded
- [ ] MongoDB Atlas M10+ backup enabled and a restore drill has succeeded
- [ ] `FIELD_ENCRYPTION_KEY`, `AUTH_SECRET`, `CRON_SECRET`, `SMTP_URL`, `R2_*`, `OPENAI_API_KEY`, and `POSTHOG_API_KEY` set in Vercel Production Environment Variables
- [ ] Abuja vendors onboarded in `/admin/vendors` with encrypted bank details and agreed prices for all 4 starter items
- [ ] Abuja delivery zone fee and location admin invited in `/admin/team`
- [ ] 10 women invited in Abuja, then 50
- [ ] PRD success metrics flowing into PostHog
