# Gumdrup: split payment safety guard (note)

For the coding agent. A small, self-contained note that sits on top of the "store-bound credit change brief". Read that brief first. Do not rewrite finished work; add this guard around the payment code.

## The problem

Flutterwave takes its processing fee off the settlement **before** the split, and a ₦50 stamp duty applies to transactions above ₦10,000. With a flat amount for the store, the store gets its exact share and Gumdrup keeps the remainder, so the fees come out of Gumdrup's remainder. If the settlement after fees is smaller than the store's flat amount, **no split happens at all** and all the money goes to the main account. The store would not be paid even though the gift looks successful.

## Rule 1: check before starting a payment

Before initialising any split payment, compute:

- `storeShareKobo` as in the brief.
- `gumdrupRemainderKobo` = total charged minus `storeShareKobo`. This is the service charge plus 25% of the concierge fee.
- `estimatedFeesKobo` = the estimated provider fee on the total, plus the stamp duty when the total is above ₦10,000.

The payment may start only if `gumdrupRemainderKobo` is at least `estimatedFeesKobo` plus a safety margin.

If the check fails, do not create the payment. Show the giver a friendly error, write a log entry, and email Root. A failure means the fee settings or the service charge are misconfigured, so do not silently raise the price.

## Rule 2: never write credit unless the split really happened

After the success webhook, verify the transaction with the provider and confirm that the store's subaccount received its share. Write the credit ledger entries only if it did.

If the transaction succeeded but the split was not applied, mark the order `needs_review`, write no credit, and email Root. Find out from the provider's verify response and webhook payload how the split result is reported, and confirm it in the sandbox.

## Settings (root-editable, existing pattern)

- `Provider fee percent`, `Provider fee cap` and `Provider fee flat` (any that apply to the account). The owner will confirm the real values from the Flutterwave pricing on the live account. Do not hardcode them.
- `Stamp duty amount` (default ₦50) and `Stamp duty threshold` (default ₦10,000).
- `Fee safety margin`, default ₦50.
- Values are snapshotted onto each order, as with other settings.

## Acceptance tests

- A small gift (for example ₦3,000 of goods plus the ₦250 service charge) passes the check.
- An order where the remainder is below the estimated fees is blocked, creates no payment, and emails Root.
- A total above ₦10,000 includes the stamp duty in the estimate.
- Changing a fee setting changes the next estimate without a deploy.
- A successful payment where the split was not applied becomes `needs_review`, writes no credit, and emails Root.
- In the sandbox, confirm what Flutterwave does when settlement is smaller than the store's flat amount, and record the result in the code comments.

## Open items for the owner

1. Confirm the real fee schedule and stamp duty on the live Flutterwave account.
2. Confirm from the sandbox how the split result appears in the verify and webhook data.
3. Multi-basket checkout (several stores in one payment) is out of scope. Whether Flutterwave supports several exact store amounts in one payment is not confirmed in its docs, so test it before building that.
