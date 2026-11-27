# Gumdrup build plan

Nov 26, 2026 · @Sainte Justice

## How to use this plan

Build Gumdrup in seven steps, Phase 0 to Phase 6, and give a coding agent one phase at a time with the [Gumdrup PRD](https://claude.ai/artifact/WZo2fJM5sPdSPEUFFd8oiw) open beside it. Requirement IDs (R1 to R16) refer to the PRD.

| Phase | Goal                                                       | Done when                                           |
| ----- | ---------------------------------------------------------- | --------------------------------------------------- |
| 0     | Validate by hand, no code                                  | At least 3 of 10 lists get a paid gift              |
| 1     | Foundations: auth, roles, settings, deploy                 | Root signs in, edits a setting, and the app is live |
| 2     | Her side: username, city, address, list, header image      | A woman creates a list and shares her link          |
| 3     | Giver side: gift page, cart, holds, fees, bachs.io         | A stranger pays and the item locks                  |
| 4     | Fulfilment and admin: claim, vendors, payables, commission | A package goes from paid to delivered               |
| 5     | Records, reminders, Top Carer                              | Her history and the giver reminders work            |
| 6     | Hardening and launch                                       | Checks pass and Abuja soft launch starts            |

**Rules every agent follows, in every phase**

- Read the PRD sections for the phase before writing code, and build only that phase.
- Stack: Next.js (App Router) with strict TypeScript, MongoDB with the official driver and zod validation, Auth.js with Google and SMTP email codes, Cloudflare R2, deployed on Vercel. Add no other framework or service.
- Match the existing code conventions in the repo. Keep commits small and tests next to the code they cover.
- Enforce authorisation on the server for every query. Filter by assigned location on the server, never in the interface.
- Store money as integer kobo and format it only for display.
- Read tunable values from the settings collection, never from constants, and copy the values used onto each order.
- Use atomic updates for locks and unique indexes for idempotency.
- Never log or return addresses, phone numbers or bank details except where the phase says so. Secrets live only in environment variables.
- If a requirement conflicts with another, or an outside API is unknown (bachs.io especially), stop and report it. Do not guess.
- Each phase ends with tests for its acceptance criteria and a short note in the README on what was built and how to run it.

* Follow the PRD's Design section for fonts, colours and spacing. Define them once as CSS variables or theme tokens, never as scattered hex values, and put dark plum text on pink buttons, never white.

- Build every admin screen mobile first: one column, touch targets of at least 44px, no sideways scrolling, tables as stacked cards on small screens. Check them at 360px width.

## Phase 0: Validate before any code

Prove that partners and friends pay before you build anything. No app code is written in this phase.

**Do**

1. Pick 10 women in Abuja and give each a list from the prototype with 4 items (chocolate, heat patches, tea, pads).
2. Take payments through bachs.io pay links, if it offers them. Otherwise take bank transfers and record each one.
3. Fulfil every order by hand with one vendor and one rider.
4. Send the giver a WhatsApp reminder by hand 10 days before her next ship date.

**Measure**

- Lists with at least one paid gift (pass bar: 3 of 10)
- Gifts from people outside her closest circle
- Givers who pay a second time after a reminder
- On-time delivery, and margin per package

* Women who pay for their own pack when reminded

**Go or no-go:** at least 3 of 10 lists get a paid gift. Below that, change the framing before building.

**Agent instructions**

```text
Do not write application code. Build a tracking sheet with one row per list (woman, city, link sent, gifts paid, giver relationship, delivered on time, margin) and one row per gift. Draft the WhatsApp messages: the invite to each woman, the giver reminder, and the delivery confirmation. Keep every message short and in plain English.
```

## Phase 1: Foundations

A deployed app where root can sign in, edit settings, and where roles are enforced on the server.

**PRD:** Tech stack, Configurable settings, Admin roles (sign-in only).

**Build**

- Next.js and TypeScript project, lint and test setup, Vercel deployment, MongoDB Atlas connection with a helper that creates indexes on start.
- Environment variables: `MONGODB_URI`, `ROOT_ADMIN_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SMTP_URL`, `AUTH_SECRET`, `FIELD_ENCRYPTION_KEY`, `R2_*`, `BACHS_*`. Provide `.env.example` with no real values.
- Auth.js with Google sign-in and email codes over SMTP.
- Roles: root (any signed-in email listed in `ROOT_ADMIN_EMAILS`), location admin, user. One server-side helper checks the role and location on every request.
- Settings collection with the defaults from the PRD, a root-only settings page, a cache of about 60 seconds, validation per setting, and an audit log collection recording who, when, old value and new value.

**Acceptance criteria**

- A root email signs in with Google and reaches the admin area. Any other account gets a 403 from the server, not just a hidden link.
- Email code sign-in works end to end.
- Changing a setting saves it, writes an audit entry, and is used within about a minute without a redeploy.
- Invalid values (a rate over 100%, a basket size under 1) are rejected.
- Lint and tests pass in CI, and the app runs on Vercel.

**Agent instructions**

```text
Build Phase 1 of the Gumdrup build plan using the PRD sections named above. Scaffold the app, auth, roles, settings and audit log only. Do not build lists, payments or any giver features. Put role and location checks in one shared server helper and call it from every route handler and server action. Write tests for the 403 case and for settings validation. Finish with a README section listing every environment variable.
```

## Phase 2: Her side

A woman signs up, claims a username, sets her cycle and address, builds a list, adds a header image and shares her link.

**PRD:** R1 to R5, R13, R14, R16, Privacy, Records (Package record only).

**Build**

- Account with name and phone. Username claim at `gumdrup.com/username` with the format, reserved-name list, offensive-name filter, 30-day change limit and redirect from the old name. Case-insensitive unique index on the username.
- Cycle: last period date and cycle length. A pure function returns predicted start, ship date (3 days before, moved to the nearest delivery day) and the gifting cutoff. Read the lead times from settings.
- City and address step. A city continues only if it is open in the cities collection (seeded with Abuja, Lagos and Port Harcourt, never hard-coded). Any other city shows the waitlist screen (email and city) and creates no share link. Store each waitlist entry with its city.
- Address stored privately. Derive a zone and expose only the zone to public pages.
- Catalogue: root adds products with name, photo and a price per city. Seed 4 items. Her list shows only items enabled for her city.
- List builder with the items-per-list cap from settings, and one shareable link. Show no prices in the builder: she picks what she wants, not what it costs.
- Header image: JPG or PNG up to the size in settings, cropped to a wide banner with `sharp`, stored in R2, checked with OpenAI's moderation API. If moderation fails or errors, keep the image pending and do not show it. She can replace or remove it.

**Acceptance criteria**

- Usernames follow the rules, are unique ignoring case, and cannot be a reserved word.
- The cycle function has tests for normal, short, long and month-boundary cycles.
- A woman in an unsupported city gets the waitlist screen and no link.
- No public response ever contains her address, cycle dates or phone number.
- A flagged or unverified header image never appears on the public page.

**Agent instructions**

```text
Build Phase 2 of the Gumdrup build plan using the PRD requirements named above. Build her side only. Do not build the public gift page, cart or payments. Keep the cycle calculation as one pure, tested function and read all lead times from the settings collection. Add a test that scans public API responses for address and cycle fields and fails if any appear. If the OpenAI moderation API cannot be reached, leave the image pending rather than publishing it.
```

## Phase 3: Giver side and payments

A stranger opens her link, adds items to a cart, pays through bachs.io, and the items lock.

**PRD:** R6 to R10, R15, Pricing, Configurable settings.

**Build**

- Public page at `/[username]`, server-rendered, with a share preview image (her header image and name), a noindex tag, rate limiting on lookups, and only the data the PRD says is public.
- Cart and holds: adding an item takes a hold of 10 minutes, starting payment extends it to about 15. The hold is tied to a cookie token. Taking a hold is one atomic update that succeeds only if the item is free or its hold has expired. Expiry is checked on read.
- Checkout totals are calculated on the server from settings: service fee in tiers (30% on the first ₦5,000 of an item, 25% above, rounded to the nearest ₦50), summed into one line, plus delivery once per package if no earlier gift has covered it. Never trust prices from the browser.
- Giver options: name or anonymous, optional note, a required email address on every checkout (the payment provider needs it and the receipt goes there), and an optional tick box to be emailed next cycle, stored with a consent record.
- Payments behind a `PaymentProvider` interface with a bachs.io implementation and a fake provider for development. Verify the webhook signature, and use a unique index on the payment reference so a repeated webhook changes nothing.
- Late payment: if payment lands after a hold expired and someone else took the item, mark that line refund due and show it in an admin list. The giver can choose to roll it to her next package.
- Cutoff: gifts paid after the cutoff go into her next package automatically.

**Acceptance criteria**

- Two browsers racing for one item: exactly one wins.
- A duplicate webhook does not double-mark anything or double-charge.
- Fee tests: a ₦3,200 item pays ₦950, a ₦5,000 item ₦1,500, a ₦6,500 item ₦1,900 (₦1,875 rounded up to the nearest ₦50).
- Delivery is charged once per package, and a second giver sees it as covered.
- A gift after the cutoff lands in the next package.
- The public page and its API never expose her address, cycle or phone number.

**Agent instructions**

```text
Build Phase 3 of the Gumdrup build plan using the PRD requirements named above. First read the bachs.io developer documentation. Confirm that it supports server-side checkout, signed webhooks and refunds. If any of these is missing, stop and report it instead of inventing an API. Put the provider behind an interface and build and test against the fake provider. Calculate every amount on the server from the settings collection and store the fee and delivery values used on each order. Write concurrency tests for holds and idempotency tests for the webhook.
```

## Phase 4: Fulfilment and admin

A paid package moves from Open to Delivered through location admins and vendors, with commission recorded and bank details protected.

**PRD:** Admin and purchase flow, Catalogue ownership, Pricing, Configurable settings.

**Build**

- Root invites location admins by email (Google sign-in only) and assigns them one or more cities (and zones if needed) when adding them. Only root can change the assignment, and the change applies on the admin's next request. A package the admin already claimed stays visible until Delivered, even if its city is later removed from them. Root sets a default commission per admin and can override it on one package.
- Queue of Open packages, filtered on the server by the admin's assigned locations. Claiming a package is one atomic update, so two admins cannot take the same one.
- Address visibility: the admin sees the delivery address and recipient phone only after claiming, and loses access once the package is Delivered. Log every address view with admin and time. No export button.
- Vendors: an admin adds vendors with name, address, phone, bank details and a price for each catalogue item. Encrypt bank details at rest with AES-256-GCM, keyed from `FIELD_ENCRYPTION_KEY`. They are write-only for admins (last 4 digits shown) and decrypted only for root. Never log them.
- Catalogue gating: an item shows in a city only if at least one vendor there can supply it.
- Assign a vendor to a package. Build the vendor order message and open a prefilled WhatsApp link. Create a payable from the vendor's agreed prices.
- Root payables screen: group by vendor, show decrypted bank details, mark paid with a reference.
- Statuses: Open, Claimed, Vendor assigned, Vendor paid, Packed, Out for delivery, Delivered, Failed. Commission becomes earned only at Delivered.
- Earnings view for each admin: earned and pending, this week, this month, all time, with the packages behind each total. Root sees commission, vendor cost, service fee and delivery fee per package.

* New package alerts: when a package becomes Open (basket full, or the cutoff passed with at least one paid item; use the hourly schedule to catch the cutoff), email every admin assigned to that city and also root, unless the setting "Email root on new open packages" is off. The link opens the package after sign-in. The email carries no address, name or cycle data. Send once per package and recipient (unique key). Put sending behind a NotificationChannel interface so WhatsApp can be added for admins later.

- Cities screen for root: list every city with its status (open or closed) and its waitlist count, add a city, and open or close one with no redeploy. Opening a city can email its waitlist. Location admins are assigned to cities from this list.

**Acceptance criteria**

- An admin can never see, by any route, a package outside their locations.
- Two admins claiming at once: one wins.
- Admin API responses never contain full bank details. A root session sees them.
- An address is hidden again after Delivered, and each view is in the audit log.
- Commission totals match the delivered packages and change if root overrides one package.

* An alert goes only to admins of that package's city, once each. Root gets none when the setting is off.
* Every admin screen works at 360px width with no sideways scrolling, and the claim button is reachable with one thumb.

- An admin with several cities sees open packages from all of them and nothing else. Removing a city from an admin hides its unclaimed packages from them at once, and an admin cannot edit their own cities.

* Opening a city in the Cities screen lets new women there create a list immediately, and the waitlist counts per city match the stored entries.

**Agent instructions**

```text
Build Phase 4 of the Gumdrup build plan using the PRD sections named above. Authorisation first: write the location-filtering helper and its tests before any screens. Implement field-level encryption for bank details as a small module with unit tests, including a test that proves ciphertext is stored and plaintext never appears in logs. Do not add payouts to vendors through any API: payment to vendors stays manual and root marks it paid. Design every admin screen for a phone first and test at 360px width. Do not build reminders or the Top Carer feature.
```

## Phase 5: Records, reminders and Top Carer

She sees her history, givers get reminded, and her most consistent giver is recognised.

**PRD:** R10, R11, Records and Top Carer, Privacy.

**Build**

- History view for her: past packages newest first, with ship date, items inside and who gave each one (or Someone kind).
- Top Carer: the named giver with gifts in the most cycles over her last 6 cycles, ties to the most recent giver. It counts cycles, not naira. Anonymous givers are not ranked unless they opt in. Private to her by default, with a switch for a public badge on her list.
- Giver streak, for example "You have cared for Ada 3 cycles in a row", shown to the giver.
- Reminders: one hourly Vercel schedule (a static schedule in vercel.json; Schedules replace Cron Jobs) finds reminders due about 10 days before a ship date (5 days before the gifting cutoff) and sends them automatically, with no admin step. Each message has two buttons: Fill basket, which opens her page with the items the giver gave last time ready to add in one tap, and Cancel reminders, which opens a confirmation page. The confirmation page makes the change on a button press, not on opening the link, so link scanners cannot cancel by accident. Confirming deletes the giver's contact details and every pending reminder for them. Send by email through SMTP only in this version. The Fill basket link carries a signed token that holds the giver's email, so checkout opens with the email already filled in. WhatsApp is out of scope for now.
- Deletion: she can delete her list and data. Gift and payment records stay for accounting with her details removed.

* Buy it for myself (PRD section of that name): a woman can opt in, off by default, to an email about 10 days before her ship date with a payment link. The link opens checkout with her list items that nobody has paid for yet, all ticked and editable, through the same checkout, holds, fees, delivery-once rule and cutoff as a giver. Skip the email if the package is full. Mark her purchases "From you" in history and leave them out of Top Carer. No stored card and no automatic charge. Reuse the reminder schedule, signed-token links and cancel flow.

**Acceptance criteria**

- History shows the right items and givers for each package, and never shows amounts to her.
- Top Carer tests: tie handling, anonymous givers excluded, 6-cycle window.
- A reminder is sent at the right time with both buttons, and never to a giver who cancelled. Opening the cancel link without pressing confirm changes nothing. Confirming deletes the contact and all pending reminders.
- After deletion, no personal data remains for her, and past orders keep only what accounting needs.

* A woman who opted in gets one email with a payment link, and no email if the package is full or she cancelled. Her checkout lists only unpaid items, an item a friend pays for first disappears from it, and her paid items ship in the same package. Her purchases are not counted in Top Carer.

**Agent instructions**

```text
Build Phase 5 of the Gumdrup build plan using the PRD sections named above. Put the Top Carer calculation in one pure function with a table of test cases. Read https://vercel.com/docs/schedules first, because Schedules are in Beta. Use one hourly static schedule that queries the database for due reminders, not one schedule per giver, so a changed ship date needs no schedule updates. Send reminders by email first, behind a small ReminderChannel interface. Put a signed token in the Fill basket link and use it to prefill the email field at checkout. Cancel must work through a signed token and a confirm button, never through a plain GET request. Check every history and reminder query so it returns data only for the signed-in woman or the permitted admin.
```

## Phase 6: Hardening and launch

Make it safe to take real money and real addresses, then soft launch in Abuja.

**Build and check**

- Authorisation test suite across every role and location, run in CI.
- Rate limiting on username lookups, sign-in, checkout and webhooks.
- Log redaction test: addresses, phones and bank details never appear in logs or error reports.
- Secrets audit: nothing sensitive in the repo, the build output or the browser.
- MongoDB tier with backups and a restore test. Decide the Vercel plan for production.
- Error monitoring and PostHog events for the metrics in the PRD.
- NDPA consent text for reminders and phone numbers, and a working data deletion path.
- Runbook for refunds, failed deliveries, a vendor not responding, and a webhook outage.
- Load test of checkout and holds.

**Launch checklist**

- [ ] Authorisation, redaction and webhook tests all pass
- [ ] A real bachs.io test payment and a refund have both worked
- [ ] A backup has been restored successfully
- [ ] Vendor, rider and zone fees are set for Abuja
- [ ] 10 women invited, then 50
- [ ] Phase 0 numbers are being tracked in PostHog

**Agent instructions**

```text
Build Phase 6 of the Gumdrup build plan. Do not add features. Write tests and fixes only. For each item above, add an automated check where one is possible and a runbook entry where it is not. Report any finding that exposes an address, phone number or bank detail as blocking.
```
