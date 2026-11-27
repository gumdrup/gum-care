# Gumdrup PRD

Nov 25, 2026 · @Sainte Justice

## Overview

Gumdrup lets a woman list the care items she wants before her next period, and lets the people close to her buy them from one shareable link. It is web only and holds no balance: givers pay for specific items, and one package ships to her before her cycle starts.

The single job is to turn "I should do something for her" into a paid, delivered gift in under two minutes.

- **Platform:** web only
- **Market:** Abuja, Lagos and Port Harcourt
- **Payments:** bachs.io, as order payments (no wallet, no stored value)
- **Name: Gumdrup**

## Kill test

The idea passes as a gifting product, on the condition that the first test shows partners and friends actually pay.

| Check        | Result               | Note                                                                                                                                                         |
| ------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Blocker      | Pass with conditions | No wallet or stored balance: givers pay per item as orders. Web only avoids app store rules. Wine is out of the first test (age checks, delivery licensing). |
| Wedge        | Open                 | The likely first payer is a partner, not her. The share link is the product. Confirm in the test.                                                            |
| 48-hour test | Ready                | 10 women, 4 items, bachs.io pay links, orders fulfilled by hand in Abuja.                                                                                    |

**Pass bar:** at least 3 of 10 lists receive a paid gift, and at least some gifts come from outside her closest circle. Fewer than 3 means the framing is wrong, not the build.

## Users and flows

There are two users: the woman who owns the list, and the giver who pays for items on it.

**Her setup**

1. She signs up with her name and phone number.
2. She enters her last period start date and usual cycle length.
3. She adds a delivery address. The address stays private; the zone sets the delivery price.
4. She picks items from the catalogue, optionally adds a header image to give her page personality, and gets one share link.
5. The ship date is set automatically, three days before her predicted period, on the nearest delivery day.

**Giver checkout**

1. The giver opens her link and sees her ship date, the zone, her items and what is already gifted.
2. They tap Gift this, add a name or choose anonymous, and optionally leave a note.
3. They pay through bachs.io. The first gift of the cycle includes the delivery fee; later givers see "Delivery already covered".
4. Every giver enters an email address, because the payment provider requires it and the receipt goes there. They can also tick a box to be emailed before her next package.
5. The item locks as Gifted so nobody else buys it.

**Repeat loop**

1. About 10 days before her next ship date (5 days before the gifting cutoff), the giver gets a reminder with a link straight to her list.
2. She does not need to repost anything. Her list carries over to the next cycle.
3. After she logs her real period start, the next cycle's dates update.

## Requirements

| ID  | Requirement        | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Account            | Name and phone number. No password in the test; sign in by one-time code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R2  | Cycle              | Last period date and cycle length. Predicted start = last date + cycle length. Ship date = predicted start minus 3 days, moved to the nearest delivery day.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| R3  | Address and zone   | Full address collected once and stored privately. Zone derived from it and shown on the gift page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R4  | Catalogue          | Four items for the test: chocolate, heat patches, ginger and lemon tea, pads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| R5  | List and link      | One list and one share link per woman. The list carries over each cycle until she edits it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| R6  | Gifting            | Giver chooses name or anonymous, adds an optional note, pays through bachs.io. Item locks on payment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| R7  | Cutoff             | Gifting for a package closes 5 days before the ship date. The page states this. A gift paid after the cutoff goes into her next package automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R8  | Delivery fee       | Set by zone. Charged once per package. Added at checkout only if no earlier gift for this package has covered it. Later givers see "Delivery already covered".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| R9  | Partial packages   | The package ships with whatever has been paid for. Nothing waits on a full list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R10 | Reminders          | Optional and giver-only. Sent automatically about 10 days before her next ship date, so there are 5 days left before the cutoff, with two buttons: Fill basket (opens her page with last time's items ready to add) and Cancel reminders (opens a confirmation page; pressing confirm deletes the giver's contact details and all pending reminders). Email only in this version. The Fill basket link carries a signed token, so her page opens with the giver's email already filled in at checkout. WhatsApp is out of scope for now.                                                                                                                                                  |
| R11 | History            | Every package, delivery and gift is recorded and shown to her. See Records and Top Carer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R12 | Refunds            | Handled by hand to the giver, through bachs.io, only when an item cannot be delivered. No self-serve flow yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| R13 | Header image       | She can upload one header image (JPG or PNG, up to 2 MB, cropped to a wide banner) shown at the top of her gift page. Without one, the page shows a plain colour banner. She can change or remove it at any time. Images pass an automated moderation check (OpenAI's moderation API) before they go live.                                                                                                                                                                                                                                                                                                                                                                                |
| R14 | Unsupported cities | Sign-up is open to anyone. At the address step, a city not on root's open-cities list (Abuja, Lagos and Port Harcourt to start) gets a waitlist screen (email and city) and no share link. Root has a Cities screen showing each city's status and waitlist count, and can open or close a city there with no redeploy. She is notified when her city opens. Givers can be in any location; only her delivery zone is checked.                                                                                                                                                                                                                                                            |
| R15 | Cart and holds     | A giver can add several items to a cart and pay once. Adding an item holds it for 10 minutes; starting payment extends the hold to about 15. Others see it as Being gifted right now. A hold ends on removal, expiry or failed payment. Taking a hold is one atomic update that succeeds only if the item is free or its hold has expired. The hold is tied to a cookie, so no account is needed. Checkout shows one payment, a service fee line summing each item, and delivery once if not yet covered. If a payment lands after its hold expired and someone else took the item, that item is refunded automatically to the giver, or rolled to her next package if the giver chooses. |
| R16 | Username link      | She claims a username and her page lives at gumdrup.com/username. Format: 3 to 20 characters, lowercase letters, numbers, dots and underscores, unique case-insensitively. A reserved list (admin, login, api, settings, checkout, help and others) cannot be claimed, and claims pass a basic offensive-name filter. She can change it once every 30 days, and the old link redirects. Pages carry a noindex tag, lookups are rate-limited against bulk scanning, and signup tells her that anyone who guesses her link can see her page.                                                                                                                                                |

## Pricing

Item cards show the item price. Checkout adds a service fee and, when needed, a delivery fee, each on its own line, before the giver pays.

| Part                      | Rule                                                                                                                                                                                                                                                                                                            | Visible to                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Item price                | The vendor's price, shown on the item card.                                                                                                                                                                                                                                                                     | Givers; her while she builds the list |
| Delivery fee              | Set by zone at cost plus a small flat buffer, no percentage markup. Charged once per package.                                                                                                                                                                                                                   | Givers                                |
| Payment fees              | bachs.io fees come out of the margin. Confirm current rates and whether they are returned on refunds.                                                                                                                                                                                                           | Internal                              |
| Gift amount after payment | She sees the item and the giver (or "Someone kind"), not the amount.                                                                                                                                                                                                                                            | Giver only                            |
| Service fee               | Tiered and set by root: 30% on the first ₦5,000 of each item's price and 25% on the part above ₦5,000, rounded to the nearest ₦50. Calculated per item and shown as one line at checkout. A Why? control (tap to open) explains: it covers packaging and the running of Gumdrup so her package arrives on time. | Givers                                |

Compare item prices against Instagram hamper shops in each city before fixing the markup. Givers will.

## Records and Top Carer

Every package, gift and delivery is stored permanently so she can see her history and the product can recognise her most consistent giver.

| Record   | Fields                                                                         |
| -------- | ------------------------------------------------------------------------------ |
| Package  | Cycle, ship date, zone, status (open, locked, shipped, delivered), total value |
| Gift     | Item, price paid, giver, anonymous flag, note, paid at, package                |
| Delivery | Package, vendor, delivered at, status, delivery fee                            |
| Giver    | Name, contact, reminder consent, anonymous or named                            |

**Her history view.** A list of past packages, newest first. Each shows the ship date, the items inside, and who gave each one.

**Top Carer.** The named giver with the most cycles in which they gave at least one item, over her last 6 cycles. Ties go to the more recent giver.

- It counts cycles, not naira, so it rewards showing up and not spending the most.
- Anonymous givers are not ranked. Naming one would break the anonymity they chose, so they only appear in the Top Carer count if they opt in.
- It is shown to her privately by default. She can switch on a public badge on her list.
- The giver sees their own streak, for example "You have cared for Ada 3 cycles in a row".

## Privacy

Cycle data is health-adjacent and tied to a named woman, so the default is that nobody but her sees it.

- **Her address** is never shown to givers. Givers see the zone only. The vendor and rider see the address, name, phone and items for that delivery, and nothing about who gave or her cycle.
- **Her cycle** is private to her. The gift page shows a ship date only, never the word period and never her dates.
- **Givers'** email addresses are required for payment. They are used for the receipt and, only if the giver ticked the box, for reminders, and are kept out of shared sheets. This falls under Nigeria's NDPA, so keep a consent record.
- **Reminders** go only to the giver who asked for them.
- **Deletion:** she can delete her list and her data. Gift and payment records are kept as required for accounting, with her details removed.

**Header image.** Anyone with her link can see it, so the upload screen says so. Uploads pass an automated moderation check before they go live, and she can remove the image at any time.

## Fulfilment

Purchase and delivery are the bottleneck, so the first version keeps them as small as possible.

- **One vendor** sources, packs and delivers, or works with one dispatch rider. You pay the vendor per order and keep the margin. No stock held.
- **Four items** in the catalogue, so sourcing stays simple.
- **Two fixed delivery days a week**, so one rider route covers many packages. Her ship date moves to the nearest delivery day.
- **Cutoff 5 days before the ship date** gives the vendor lead time. Later gifts roll into her next package, as the page says.
- **Delivery zones** each carry a fixed fee. The list of zones in each city and their fees is still to be set.
- **Failed items** are refunded by hand to the giver through bachs.io, one case at a time.

## Metrics, scope and open questions

**Success metrics for the first test**

- Lists created and the share of lists that receive at least one paid gift (target: 3 of 10)
- Share of gifts from people outside her closest circle
- Share of givers who pay a second time after a reminder
- On-time delivery rate
- Margin per package after item cost, delivery and payment fees

**Out of scope for now**

- Wallets, balances, auto-funding and subscriptions
- Alcohol and age-checked items
- A mobile app
- Cities other than Abuja, Lagos and Port Harcourt

**Open questions**

- [ ] Which vendor in each city, and can they meet a 5-day lead time?
- [ ] Which two delivery days, and what is the zone list with fees?
- [ ] What are bachs.io's current fees, are they returned on refunds, and does it offer pay links for the 48-hour test?
- [ ] Is the Top Carer badge private by default, or should it be public?
- [ ] Does the tiered service fee (about 29% on a typical list) survive comparison with Instagram hamper shops in each city?

## Tech stack

| Layer        | Choice                                   | Note                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App          | Next.js with TypeScript                  | Server-rendered gift page with a generated share preview image (her header image and name) for Instagram and WhatsApp links.                                                                                                                       |
| Auth         | Google sign-in and email codes over SMTP | Send through a transactional SMTP provider, not a personal mailbox, so codes reach inboxes.                                                                                                                                                        |
| Database     | MongoDB Atlas                            | A package stores its gifts together. Unique index on the payment reference makes the bachs.io webhook idempotent.                                                                                                                                  |
| Item locking | Atomic conditional update                | Mark an item gifted only if it is not already, so two givers cannot buy the same item.                                                                                                                                                             |
| Storage      | Cloudflare R2                            | Header images resized and compressed with sharp, moderated, then stored.                                                                                                                                                                           |
| Moderation   | OpenAI moderation API                    | Automated check on every header image before it goes live.                                                                                                                                                                                         |
| Payments     | bachs.io                                 | Server-side checkout plus webhook. Confirm webhook and refund support.                                                                                                                                                                             |
| Reminders    | Scheduled job                            | One hourly Vercel schedule finds reminders due about 10 days before a ship date and sends them by email. Her ship date can move when she logs her real period, so the job reads the database on each run and does not create a schedule per giver. |
| Admin        | One private page                         | Paid items grouped by vendor and delivery day, with CSV export.                                                                                                                                                                                    |

## Admin and purchase flow

Three roles run fulfilment. Each sees only what its job needs.

| Role           | How they get in                                                                   | What they see                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | What they can do                                                                                            |
| -------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Root admin     | Email set in the server environment file (ROOT_ADMIN_EMAILS), Google sign-in only | Everything, including vendor bank details, all payables and margins                                                                                                                                                                                                                                                                                                                                                                                                                            | Add and remove admins, assign locations, set commissions, pay vendors, handle refunds                       |
| Location admin | Invited by root by email, Google sign-in only                                     | Open packages in the cities or zones root has assigned to them (one or several) only. Admins cannot pick or change their own cities; root assigns them when adding the admin and can change them at any time. A package an admin has already claimed stays visible to them until it is Delivered, even if the city is later removed from them. Items, note text, delivery address and the recipient's phone, after they claim a package. Never givers' names, her cycle or any other location. | Claim a package, assign it to a vendor, update its status, manage their own vendors, see their own earnings |
| Vendor         | Not a user. Added by a location admin as a record                                 | Nothing in the app. Receives an order message.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Packs and delivers                                                                                          |

**Purchase flow**

1. A package passes its gifting cutoff and moves to Open in its city's queue.
2. A location admin claims it. The claim is an atomic update, so two admins in the same city cannot take the same package.
3. The admin assigns the package to one of their vendors. The app builds the vendor order (items, quantities, delivery address, deliver-by date) and opens a prefilled WhatsApp message to send.
4. The app creates a vendor payable from the vendor's agreed price for each item.
5. Root sees the payable, decrypts that vendor's bank details, pays them, and marks it paid with a reference. The admin sees "Vendor paid" and tells the vendor to go ahead.
6. The admin moves the package through Packed, Out for delivery and Delivered. On Delivered, the commission is recorded as earned.
7. If delivery fails, the admin marks it Failed with a reason. Root decides on a redelivery or a refund to the giver.

**Statuses:** Open, Claimed, Vendor assigned, Vendor paid, Packed, Out for delivery, Delivered, Failed.

**Commission**

- Root sets a default flat commission per delivered package for each admin, and can override it on any single package.
- Commission counts as earned only when a package reaches Delivered. Packages still in progress show as pending.
- Each admin sees earned and pending totals for this week, this month and all time, with a list of the packages behind them.
- Root sees commission, vendor cost, service fee and delivery fee per package, so margin is clear.

**Vendors and bank details**

- A location admin adds their own vendors with name, address, phone, bank details, and a price for each catalogue item.
- Bank details are encrypted at rest with field-level encryption, using a key held in the server environment. Only root's session can decrypt them.
- After saving, bank details are write-only for the admin. They see the last 4 digits and nothing more, and root sees the full details to pay.
- Bank details are never written to logs, exports or error reports.

**Safeguards on addresses.** An admin sees a delivery address only after claiming that package, and loses access once it is Delivered. Address views are logged with admin and time. There is no export button. Every admin query is filtered by assigned location on the server, not only in the interface.

**New package alerts.** When a package becomes Open (its basket is full, or the gifting cutoff passes with at least one paid item), every location admin assigned to that city gets an email with the city, the item count and a link to claim it. The email holds no address, name or cycle information. Root gets the same email unless root switches it off in settings. Sending sits behind a NotificationChannel interface: email now, and WhatsApp for admins only once Meta approves a template. The first admin to claim wins; the claim is atomic, so a second admin sees that it is already taken.

**Mobile first.** Admins will mostly use phones, so every admin screen is designed for a phone first: one column, touch targets of at least 44px, no sideways scrolling, tables shown as stacked cards on small screens, and the email link opens the package straight after sign-in. Root's screens (payables, earnings, settings) must work on a phone too.

**Catalogue ownership**

- Root owns the master catalogue. Root adds each product once with name, photo, spec and the price givers see.
- Root sets the item price per city.
- Each location admin's vendors mark which catalogue items they can supply and their cost for each. Admins cannot add or edit products.
- An item shows on a woman's list only in cities where at least one vendor can supply it.
- Later: admins can send a product suggestion to root, who decides whether it joins the catalogue.

## Configurable settings

Root edits these from the admin screen. Nothing here needs a redeploy.

| Setting                               | Starting value                                                      | Applies to                       |
| ------------------------------------- | ------------------------------------------------------------------- | -------------------------------- |
| Service fee tiers                     | 30% on the first ₦5,000 of an item, 25% above                       | New checkouts                    |
| Delivery fee per zone                 | ₦2,500                                                              | New checkouts                    |
| Items per basket                      | 6                                                                   | New lists and checkouts          |
| Baskets per cycle                     | 1                                                                   | New checkouts                    |
| Items per list                        | 8                                                                   | New list edits                   |
| Hold length, and extension at payment | 10 min, 15 min                                                      | New holds                        |
| Gifting cutoff before ship date       | 5 days                                                              | Next cycle calculation           |
| Ship date before predicted period     | 3 days                                                              | Next cycle calculation           |
| Reminder lead time                    | 10 days before ship date                                            | New reminders                    |
| Default admin commission              | Flat ₦800 per delivered package, or a percentage of the service fee | Newly delivered packages         |
| Header image limit                    | 2 MB                                                                | New uploads                      |
| Username change limit                 | Once every 30 days                                                  | New changes                      |
| Email root on new open packages       | On                                                                  | New alerts                       |
| Open cities                           | Abuja, Lagos, Port Harcourt                                         | New sign-ups at the address step |

**How it works**

- Settings are stored in the database in one settings collection and read through a cache of about a minute.
- Only root can edit them. Every change is logged with who, when, old value and new value.
- Each value is validated before saving, for example a tier rate between 0 and 100% and a basket size of at least 1.
- Each order stores the service fee, delivery fee and basket cap it was charged under, so a later setting change never alters a past order.
- Baskets per cycle stays at 1 until the test shows lists filling up. If it does, several boxes would ship in one delivery, with about 6 items per box.

## Buy it for myself (opt-in)

A woman can opt in to be reminded to buy her own pack. It is off by default. It is not a subscription charge: nothing is taken automatically and no card is stored. Each cycle she gets an email with a payment link, and she decides whether to pay.

- **When:** she gets the email on the same schedule as giver reminders, about 10 days before her ship date. It is skipped if the package is already full.
- **What the link opens:** a checkout with the items from her list that nobody has paid for yet, all ticked. She can untick any. Prices show anywhere she can pay: this checkout, and her own public page when she views it as a buyer. They are hidden only while she builds her list, and in her history.
- **Same rules as any gift:** item holds, service fee, delivery charged once per package (skipped if a giver already covered it), the cutoff, and the package ships with whatever has been paid. If a friend pays for an item first, it drops out of her checkout.
- **Her history:** her own purchases show as "From you". They do not count towards Top Carer.
- **Opt-out:** every email has a Cancel reminders button with the same confirmation-page rule as giver reminders. Her opt-in is stored with a consent record.
- **Tone:** the email says her pack is waiting and offers to fill the gaps herself. It never says "treat yourself".

## Design

Gumdrup should feel warm and soft, like a gift from someone who cares, not like a pharmacy. The prototype is the visual reference.

- **Fonts:** Fredoka for headings, the brand and big numbers; Manrope for everything else (admin screens use Manrope only). Self-host both with next/font, Latin subset, only the weights used. Check that the ₦ sign renders in both and set a fallback if not. The wordmark is always the logo image, never typed text, and never gets a drop shadow.
- **Backgrounds:** blush-white #FFF7F8 for pages, white cards, soft blush #F9DAE0 (the logo's own background) for sections and panels, lines #F2C9D3.
- **Primary:** brand pink #FF77B3 (the logo colour) for buttons, progress and selected borders, always with dark plum text #3B1230 on top, never white (white on this pink is only 2.5:1).
- **Text:** plum #3B1230 for headings and body, muted #7A5A68 for secondary text, berry #B8205F for small accent text and links (the brand pink is too light for text).
- **Accents:** peach #FFC9A3 and lavender #D9CCE8 as soft secondary colours in gradients and illustrations; sage #2F6B4F on #E3F0E3 for Gifted; honey #8A5A00 on #FBECCB for held.
- **Never use red.** No state or error should suggest blood.
- **Dark mode:** background #1F0F18, cards #2D1823, text #FBEAF0, the brand pink stays as the accent.
- **Shape:** large rounded corners, generous spacing, one column on phones, touch targets of at least 44px.
