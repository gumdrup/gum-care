# Gumdrup Meta WhatsApp Cloud API Templates

All template names below match `WHATSAPP_TEMPLATES` in `src/lib/notifications/whatsapp.ts` and use language **`en`** (`English`).

## Required Environment Variables

```bash
META_WHATSAPP_ACCESS_TOKEN=...
META_WHATSAPP_PHONE_NUMBER_ID=...
META_WHATSAPP_API_VERSION=v21.0
```

> **Meta approval tips:**
> - Submit templates under **Utility** (or **Authentication** for the OTP code) for faster approval and lower per-message rates.
> - Do not start or end a body with a bare `{{variable}}` (Meta rejects leading/trailing variables without surrounding text).
> - Copy the exact **Template Name** and **Body** below into **Meta WhatsApp Manager → Message Templates**, then paste the **Sample Values** when prompted.

---

## 1. `gumdrup_whatsapp_verify`

- **Category:** Authentication *(with Copy code button at index `0`)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/profile/whatsapp-verify.ts` when a user verifies her WhatsApp number in `/my-list/details` or `/my-list/actions`.
- **Components sent:** Body `{{1}}` = 6-digit code, plus `button` (`sub_type: "url"`, `index: "0"`) = 6-digit code (Meta's format for the Authentication "Copy code" button).

### Body
```text
Your Gumdrup verification code is {{1}}. It expires in 10 minutes. Do not share this code with anyone.
```

### Sample Values (for Meta Review)
- `{{1}}`: `482910`

---

## 2. `gumdrup_basket_ready`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/recipient-ready.ts` when her basket fills up or her cycle cutoff passes.

### Body
```text
Hi {{1}}, your Gumdrup care basket is ready with {{2}} loaded.

{{3}}

Open your Gumdrup Actions here: {{4}} to get started.
```

### Sample Values (for Meta Review)
- `{{1}}`: `Ada`
- `{{2}}`: `₦15,000`
- `{{3}}`: `Delivery from H-Medix (Wuse II) is covered — tap below when you're available to initiate delivery`
- `{{4}}`: `https://gumdrup.com/my-list/actions`

---

## 3. `gumdrup_new_delivery`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/personal-shopper/alerts.ts` when a customer initiates a Personal Shopper delivery (and on 20-minute unclaimed escalation).

### Body
```text
Gumdrup Personal Shopper order for {{1}}.

Drop-off: {{2}}
Store payout: {{3}} (+ 100% till spend)

Claim and view the order at {{4}} right away.
```

### Sample Values (for Meta Review)
- `{{1}}`: `H-Medix (Wuse II)`
- `{{2}}`: `Maitama, Abuja`
- `{{3}}`: `₦4,250`
- `{{4}}`: `https://gumdrup.com/partner/deliveries`

---

## 4. `gumdrup_owner_cycle_reminder`

- **Category:** Utility
- **Language:** English (`en`)
- **Triggered by:** `src/lib/reminders/whatsapp-channel.ts` (`sendSelfBuyReminder`) when an opted-in recipient still has uncovered items before her cycle cutoff.

### Body
```text
Hi {{1}}, your Gumdrup care basket still has {{2}} uncovered before {{3}}.

Set aside Care Credits anytime at {{4}} (never auto-charged).
```

### Sample Values (for Meta Review)
- `{{1}}`: `Ada`
- `{{2}}`: `2 items`
- `{{3}}`: `22 Nov 2026`
- `{{4}}`: `https://gumdrup.com/my-list/self-buy`

---

## 5. `gumdrup_giver_cycle_reminder`

- **Category:** Utility *(Meta may reclassify as Marketing depending on review)*
- **Language:** English (`en`)
- **Triggered by:** `src/lib/reminders/whatsapp-channel.ts` (`sendGiverReminder`) when an opted-in giver's recipient enters her next cycle window.

### Body
```text
Hi! {{1}}'s Gumdrup care basket is open for this cycle (gifting closes {{2}}).

{{3}}

Fill her basket at {{4}} before gifting closes.
```

### Sample Values (for Meta Review)
- `{{1}}`: `Ada`
- `{{2}}`: `22 Nov 2026`
- `{{3}}`: `You're on a 3-cycle care streak!`
- `{{4}}`: `https://gumdrup.com/ada`

---

## 6. `gumdrup_delivery_spend_approval`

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
