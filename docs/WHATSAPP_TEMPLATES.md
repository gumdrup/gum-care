# Gumdrup Meta WhatsApp Cloud API Templates

All template names below match `WHATSAPP_TEMPLATES` in `src/lib/notifications/whatsapp.ts` and use language **`en`** (`English`). The variables sent by the code are listed for each template; the body you submit to Meta must use exactly that many `{{n}}` placeholders, in the same order.

## Required Environment Variables

```bash
META_WHATSAPP_ACCESS_TOKEN=...
META_WHATSAPP_PHONE_NUMBER_ID=...
META_WHATSAPP_API_VERSION=v21.0
```

> **Meta approval tips:**
> - Submit templates under **Utility** (or **Authentication** for the code) for faster approval and lower per-message rates.
> - **Keeping Utility:** Meta treats a message as Utility only when it is about something the person already has or asked for, worded as a plain update. Avoid sales language ("anytime", "never charged", "don't miss", "cover her basket"), streaks or other engagement hooks, and anything that reads as asking for a purchase. The two reminders below are written to that rule; keep any edits to it.
> - Do not start or end a body with a bare `{{variable}}` (Meta rejects leading/trailing variables without surrounding text).
> - Copy the exact **Template Name**, **Body** and **Button** below into **Meta WhatsApp Manager → Message Templates**, then paste the **Sample Values** when prompted.
> - **Already submitted a template?** If its body or buttons changed below, edit it in WhatsApp Manager (it goes back for review). Until the new version is approved, Meta rejects messages sent with the new variables or buttons.

## Opting out

Every reminder (the messages people did not directly ask for) carries a **Stop reminders** button. It opens `/reminders/cancel?token=…`, the same signed page the email reminders link to. Confirming there cancels that person's reminders on email and WhatsApp. Opening the link alone changes nothing, so link scanners cannot cancel by accident.

| # | Template | Goes to | Opt-out |
|---|---|---|---|
| 1 | `gumdrup_whatsapp_verify` | Customers and stores | Not needed (requested code) |
| 2 | `gumdrup_basket_ready` | Customers | Not needed (her own basket) |
| 3 | `gumdrup_owner_cycle_reminder` | Customers | **Stop reminders** button |
| 4 | `gumdrup_delivery_spend_approval` | Customers | Not needed (her own order) |
| 5 | `gumdrup_giver_cycle_reminder` | Givers | **Stop reminders** button |
| 6 | `gumdrup_new_delivery` | Stores | Not needed (operational) |
| 7 | `gumdrup_delivery_unclaimed` | Stores | Not needed (operational) |

---

# Customers and stores

## 1. `gumdrup_whatsapp_verify`

- **Category:** Authentication *(with Copy code button at index `0`)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/profile/whatsapp-verify.ts`, when a customer verifies her WhatsApp number (`/my-list/details`, `/my-list/actions`) and when a store verifies its WhatsApp number during setup (partner portal).
- **Components sent:** Body `{{1}}` = 6-digit code, plus `button` (`sub_type: "url"`, `index: "0"`) = 6-digit code (Meta's format for the Authentication "Copy code" button).

### Body
```text
Your Gumdrup verification code is {{1}}. It expires in 10 minutes. Do not share this code with anyone.
```

### Sample Values (for Meta Review)
- `{{1}}`: `482910`

---

# Customers

## 2. `gumdrup_basket_ready`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/recipient-ready.ts` when her basket fills up or gifting closes for her restock.

### Body
```text
Hi {{1}}, your Gumdrup basket is ready with {{2}} loaded.

{{3}}

Open your Gumdrup Actions here: {{4}} to get started.
```

### Sample Values (for Meta Review)
- `{{1}}`: `Ada`
- `{{2}}`: `₦15,000`
- `{{3}}`: `Delivery from Glow Beauty (Gwarinpa) is covered. Tap below when you're ready for it to be delivered`
- `{{4}}`: `https://gumdrup.com/my-list/actions`

---

## 3. `gumdrup_owner_cycle_reminder`

- **Category:** Utility *(the reminder she turned on: a factual status of her own basket)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/reminders/whatsapp-channel.ts` (`sendSelfBuyReminder`) when she turned on "Remind me before my restock day" and items are still uncovered before gifting closes.
- **Components sent:** Body `{{1}}` = first name, `{{2}}` = items uncovered, `{{3}}` = gifting close date, `{{4}}` = her basket link; plus `button` (`sub_type: "url"`, `index: "0"`) = cancel token.

### Body
```text
Hi {{1}}, this is the reminder you turned on. Your Gumdrup basket has {{2}} uncovered, and gifting closes on {{3}}.

Review your basket at {{4}} before gifting closes.
```

### Button
- **Type:** Visit website · **URL type:** Dynamic
- **Button text:** `Stop reminders`
- **URL:** `https://gumdrup.com/reminders/cancel?token={{1}}`

### Sample Values (for Meta Review)
- Body `{{1}}`: `Ada`
- Body `{{2}}`: `2 items`
- Body `{{3}}`: `22 Dec 2026`
- Body `{{4}}`: `https://gumdrup.com/self-buy?token=abc123`
- Button `{{1}}`: `eyJwdXJwb3NlIjoiY2FuY2VsX3JlbWluZGVyIn0.sig`

---

## 4. `gumdrup_delivery_spend_approval`

- **Category:** Utility *(with a dynamic URL button at index `0`)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/till-spend.ts` (`submitTillSpend`) when a store submits the till total and receipt photo for her Personal Shopper delivery. She approves it in the app instead of reading out a till PIN. The same message also goes by email, and she always sees it on `/my-list/actions`.
- **Components sent:** Body `{{1}}` = her first name, `{{2}}` = store name, `{{3}}` = amount; plus `button` (`sub_type: "url"`, `index: "0"`) = the order ID, appended to the button's base URL.

### Body
```text
Hi {{1}}, {{2}} used {{3}} of your Gumdrup credit for your Personal Shopper delivery. Please check the till receipt and approve it, or tell us if something's wrong.
```

### Button
- **Type:** Visit website · **URL type:** Dynamic
- **Button text:** `Review receipt`
- **URL:** `https://gumdrup.com/my-list/actions?order={{1}}`

### Sample Values (for Meta Review)
- Body `{{1}}`: `Ada`
- Body `{{2}}`: `Glow Beauty & Skincare (Gwarinpa 3rd Avenue)`
- Body `{{3}}`: `₦8,400`
- Button `{{1}}`: `6b0d2a9003a66dc5eaf7c48c`

---

# Givers

## 5. `gumdrup_giver_cycle_reminder`

- **Category:** Utility *(the reminder the giver asked for at checkout, stated as facts; no streak or call to pay. If Meta still classes it as Marketing, it can be resubmitted as Marketing with the same body.)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/reminders/whatsapp-channel.ts` (`sendGiverReminder`) when a giver who opted in to reminders at checkout has a recipient whose basket opens for her next restock. (The email version also carries the giver's streak; the WhatsApp one deliberately does not.)
- **Components sent:** Body `{{1}}` = her name, `{{2}}` = gifting close date, `{{3}}` = basket link (pre-fills last time's items); plus `button` (`sub_type: "url"`, `index: "0"`) = cancel token.

### Body
```text
Hi, this is the reminder you asked for when you gifted {{1}} on Gumdrup. Her basket for her next restock is open until {{2}}.

View her basket at {{3}} before gifting closes.
```

### Button
- **Type:** Visit website · **URL type:** Dynamic
- **Button text:** `Stop reminders`
- **URL:** `https://gumdrup.com/reminders/cancel?token={{1}}`

### Sample Values (for Meta Review)
- Body `{{1}}`: `Ada`
- Body `{{2}}`: `22 Dec 2026`
- Body `{{3}}`: `https://gumdrup.com/ada/skincare?fill=abc123`
- Button `{{1}}`: `eyJwdXJwb3NlIjoiY2FuY2VsX3JlbWluZGVyIn0.sig`

---

# Stores

Stores receive these on the WhatsApp number they verified during setup (template 1). Each also goes by email to the store's manager.

The daily Purchases summary is **email only** by design: a scheduled daily digest counts as Marketing with Meta, and stores already have the live Purchases tab. The email is skipped on days with nothing new and nothing due within a week.

## 6. `gumdrup_new_delivery`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/alerts.ts` when a customer sends a Personal Shopper delivery to the store.

### Body
```text
Gumdrup Personal Shopper order for {{1}}.

Drop-off: {{2}}
Store payout: {{3}} (+ 100% till spend)

Claim and view the order at {{4}} right away.
```

### Sample Values (for Meta Review)
- `{{1}}`: `Glow Beauty (Gwarinpa)`
- `{{2}}`: `Maitama, Abuja`
- `{{3}}`: `₦2,250`
- `{{4}}`: `https://store.gumdrup.com/deliveries`

---

## 7. `gumdrup_delivery_unclaimed`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/alerts.ts` (escalation cron) when a delivery has waited 20 minutes without a store claiming it.
- **Components sent:** Body `{{1}}` = store name, `{{2}}` = minutes waited, `{{3}}` = drop-off area, `{{4}}` = deliveries link.

### Body
```text
Urgent: a Gumdrup Personal Shopper order at {{1}} has waited {{2}} minutes without being claimed.

Drop-off area: {{3}}

Claim it now at {{4}} so the customer isn't kept waiting.
```

### Sample Values (for Meta Review)
- `{{1}}`: `Glow Beauty (Gwarinpa)`
- `{{2}}`: `25`
- `{{3}}`: `Maitama, Abuja`
- `{{4}}`: `https://store.gumdrup.com/deliveries`

