# Gumdrup: store-bound credit change brief

For the coding agent. Scope: change how gift money is settled and how credit is tracked. Do not touch the Care Pass, PIN, Personal Shopper rules, WhatsApp OTP, discovery or design, except where stated. Match the existing code conventions, integer kobo everywhere, strict TypeScript, zod on every input.

## The change in one paragraph

Today Gumdrup collects gift money, holds it as pooled Care Credits, and pays stores later. New rule: **Gumdrup never holds gift money.** Each list is pinned to one store for the cycle. When a friend pays, the payment is split at the moment of payment: the item subtotal goes to that store's payment subaccount, the service charge goes to Gumdrup. The recipient's credit is a ledger entry that says how much the store owes her, redeemable only at that store.

## Invariants

- Every gift payment is initialised with a split. No code path may send gift money to the main account except the service charge.
- The split is computed on the server from the store's current prices and snapshotted on the order. Never trust client totals.
- Webhooks are signature-verified and idempotent. Credit is written only after a verified success event.
- Credit is naira, not items. A price change never changes the credit amount.

## Data model changes

- **stores**: add `subaccountCode`, `subaccountStatus` (`pending` | `verified` | `failed` | `disabled`), `resolvedAccountName`, `nameMatch` (boolean), `pendingBankChange` (nullable object), `bankChangedAt`. A store is selectable only if approved AND `subaccountStatus = verified`.
- **lists / cycles**: add `storeId` and `storeLockedAt` (set on the first paid gift for that cycle).
- **credit ledger** (replaces the pooled balance): entries keyed by `recipientId`, `storeId`, `cycleId`. Fields: `type` (`credit` | `debit` | `rollover` | `adjustment`), `amountKobo`, `orderId?`, `redemptionId?`, `createdAt`. Balance is the sum of entries. Never store a mutable balance field.
- **orders**: add `itemSubtotalKobo`, `serviceChargeKobo`, `storeShareKobo`, `providerReference`, and a `splitSnapshot` object (`subaccountCode`, `storeShareKobo`, `feeBearer`).
- **settings** (root-editable, existing pattern): `Processing fee paid by` with options `Gumdrup (default)` and `Giver`. The agent must apply it to the provider fee-bearer field.

**Delivery credit.** Add `kind` (`goods` | `delivery`) to every ledger entry. Balances are summed per recipient, store, cycle and kind. Delivery credit can only pay delivery fees, and goods credit can only pay for goods.

## Payment provider interface

Extend `PaymentProvider` with:

- `resolveAccount({ bankCode, accountNumber })` returns the account name.
- `createSubaccount({ businessName, bankCode, accountNumber })` returns a subaccount code.
- `initializePayment({ amountKobo, email, reference, split: { subaccountCode, storeShareKobo }, feeBearer, metadata })`.
- `verifyWebhook(request)` and `refund(reference, amountKobo)`.

Build the Flutterwave adapter. Check Flutterwave's current split documentation before coding. Do **not** build adapters for other providers yet. Keep it behind the interface so the provider can be swapped later.

**Flutterwave notes for the adapter**

- Resolve the bank account with `POST /v3/accounts/resolve`. Create the subaccount with `POST /v3/subaccounts` (`account_bank`, `account_number`, `business_name`, `business_mobile`, `country`). Store the returned `subaccount_id` (it starts with `RS_`).
- Per payment, pass `subaccounts: [{ id, transaction_charge_type: "flat_subaccount", transaction_charge: <amount> }]`. With `flat_subaccount` the subaccount receives exactly that amount and Gumdrup keeps the remainder. This maps directly to `storeShareKobo`.
- Flutterwave amounts are in naira, not kobo. Convert only inside the adapter. Everything else in the app stays integer kobo.
- Creating a subaccount for a bank account that already has one returns an error. Handle it by fetching the existing subaccount, not by failing store approval.
- Subaccount money settles on your Flutterwave settlement cycle. Confirm that cycle with Flutterwave, because stores will expect to see the money quickly.
- Check whether Flutterwave offers a fee-bearer option. If it does, apply the "Processing fee paid by" setting to it. If not, the fee comes out of the main account's share.
- Confirm which API version (v3 or newer) the account uses before building, because the endpoints above are v3.

## Flows

### 1. Store onboarding and activation

1. An admin creates the store with only a name and the store's email. The store starts as `invited`. Admins never enter an address or bank details.
2. The store gets an invite email and signs in. It completes its own setup: the store address, chosen from Google Places Autocomplete (save the place id, formatted address and coordinates, which discovery uses), then its bank and account number. Resolve the account name straight away and show it to the store to confirm. Bank details are stored encrypted as today. The store becomes `pending_activation`.
3. Root Admin reviews the store and activates it. On activation, compare the resolved account name to the store's registered business name (case-insensitive, ignore punctuation and "Ltd"). If it does not match, set `subaccountStatus` to `failed` with the reason and leave the store inactive. Root can override with a note, logged in the audit log.
4. On a match or an override, create the subaccount, store the code, set `verified`, and set the store to `active`. Only now can women select it.
5. Bank detail change by a store: the store edits its own details. Save them to `pendingBankChange`, keep the old verified details active, and require Root approval, which re-runs steps 3 and 4 (update or replace the subaccount). Write an audit log entry.
6. Address change by a store: the store edits it with the same autocomplete. It applies immediately but is audit-logged. Root can also edit a store's address on its behalf for support, also logged.

Store `status` values are `invited`, `pending_activation`, `active` and `disabled`. A store is selectable only when `active` and its subaccount is `verified`.

**Setup reminders.** If a store is still `invited` after 3 days, email its address a reminder with the sign-in link. Send a second one at 7 days, then stop and mark the store as stalled on the admin's Stores list so the admin who created it can follow up. Run this from the existing hourly schedule through the existing notification interface. Make the two intervals settings, and stop reminding as soon as the store reaches `pending_activation`. One reminder per interval, never more.

### 2. Building a list

- She picks the store first. Existing 5 km discovery stays. The catalogue and prices come from that store only.
- She can change the store while `storeLockedAt` is empty. Warn her, and drop basket items the new store does not stock.
- Once `storeLockedAt` is set, the store is locked for that cycle. The next cycle starts unlocked.

### 3. Gift checkout

1. Server recomputes totals from the store's current prices. Block if the store is not selectable.
2. `serviceChargeKobo` follows the existing rule (8.5%, ₦250 floor). `storeShareKobo` is the item subtotal.
3. Initialise the split payment. On a verified success webhook: write a `credit` ledger entry for `(recipient, store, cycle)` equal to the item subtotal, set `storeLockedAt` if empty, record the service charge as Gumdrup revenue, send the existing emails.

**Delivery in the same checkout.** A giver can add the delivery lines to the same order and pay in the same transaction. Order lines are goods, concierge fee, delivery cost and service charge. The server sums them, and the provider only receives the total and `storeShareKobo`. When delivery is included, `storeShareKobo` is goods plus 75% of the concierge fee plus 100% of the delivery cost, and this replaces the goods-only share in step 2. The service charge (8.5%, ₦250 floor) applies to goods plus both delivery lines as one line. Snapshot the line breakdown on the order.

### 4. Redemption

- Care Pass and single-use PIN stay as built, bound to store, amount, expiry and attempts.
- She chooses an amount up to her balance at that store. If the cashier's total is higher, she pays the difference at the counter. If lower, the unspent part stays as credit.
- On redemption write a `debit` entry. **Do not create a payout.** The store already has the money.
- Unused credit rolls over at the same store (`rollover` entry). It remains redeemable there even if she picks another store next cycle. Show it as "Credit at \<store>".

### 5. Delivery and Personal Shopper

Delivery is two separate charges, both quoted up front on her list. The **concierge fee** pays for the personal shopper: 10% of her list total, clamped to ₦1,000–₦5,000, split 75% to the store and 25% to Gumdrup. The **delivery cost** pays for the actual trip: ₦1,500 base plus ₦500 for every 1.5 km between the store and her address (count each started 1.5 km), paid 100% to the store. A friend can gift both in the same checkout as the goods, so there is no separate payment for it.

- At payment, the store gets goods plus 75% of the concierge fee plus 100% of the delivery cost. Gumdrup keeps the service charge plus 25% of the concierge fee. It is still one flat split to one subaccount.
- The concierge fee is locked at payment, based on her list total at that time. Do not recompute it at dispatch.
- After the success webhook, write one `goods` entry and one `delivery` entry (concierge fee plus delivery cost) to the ledger.
- At dispatch, recompute only the delivery cost, from the real distance to her address. Spend delivery credit first. Rider fare adjustments also draw from delivery credit first, then from her, and go 100% to the store.
- **Shortfall:** she pays the difference through a normal split checkout. Because it is delivery cost, it goes 100% to the store. This is the only case with a separate payment.
- **Surplus:** it stays as delivery credit and rolls over at the same store. If she picks up instead, nothing is charged and the delivery credit stays on her balance. Refunds are manual and Root-only.

### 6. Refunds

Out of scope for automation. Add a Root-only manual refund action that records a ledger `adjustment` and a note. The store agreement covers returning funds. Do not build store clawback.

### 7. Screens

- `/admin/payouts` becomes a read-only reconciliation page. Per store show gifts settled, credit redeemed and outstanding credit, with provider references. Remove batch payout creation and approval.
- `/partner` shows outstanding credit owed to customers and redemptions.
- Encrypted bank details stay, used only for subaccount creation.

## Remove or deprecate

Pooled Care Credits balance logic, payout creation jobs, payout approval UI, any cron that pays stores. If any live credit balance exists, **stop and report to the owner before writing a migration**.

## Acceptance tests

- A paid gift sends the item subtotal to the store subaccount and the service charge to the main account, and the order snapshot matches.
- Replaying a webhook does not create a second credit entry.
- A store with `pending` or `failed` subaccount cannot be selected and cannot take payment.
- A name mismatch blocks verification until Root overrides with a note.
- Changing the store works before the first paid gift and is rejected after it.
- After a price change, the credit amount is unchanged and a redemption above balance leaves a counter shortfall.
- A redemption never creates a payout record.
- A bank change keeps the old details active until Root approves.

* A gift with goods and delivery in one checkout creates one provider transaction, with the store share equal to goods plus 75% of the concierge fee plus 100% of the delivery cost.
* The success webhook writes one goods entry and one delivery entry.
* Dispatch spends delivery credit first. A shortfall triggers a split checkout and a surplus rolls over.
* Delivery credit never pays for goods, and goods credit never pays for delivery.

- A 4 km drop quotes a delivery cost of ₦3,000 (₦1,500 plus 3 × ₦500), all of it to the store.
- A ₦20,000 list quotes a concierge fee of ₦2,000, of which the store gets ₦1,500 and Gumdrup ₦500.
- At dispatch the concierge fee is unchanged and the delivery cost is recomputed.

* An `invited` store gets a reminder at the first interval and again at the second, then none, and shows as stalled to admins.
* Reminders stop once the store reaches `pending_activation`.

## Open items for the owner

1. Flutterwave is the provider for this build. Confirm the account is live for NGN, that subaccount split is enabled, and what the settlement cycle is.
2. Who bears the processing fee (default: Gumdrup)?
3. Rollover across stores: the default above keeps it at the old store.
4. Written opinion from Nigerian fintech counsel on store-held credit before launch.
