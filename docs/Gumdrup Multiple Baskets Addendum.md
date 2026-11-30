# Gumdrup: multiple baskets per cycle (addendum)

For the coding agent. This is an addendum to the "store-bound credit change brief". Read that brief first. It stays the source of truth for payments, the ledger, delivery and store onboarding. This document changes only what is listed here. Do not rewrite work already done for the previous brief; build on it. Match the existing code conventions, integer kobo everywhere, strict TypeScript, zod on every input.

## The change in one paragraph

Today each cycle has one list pinned to one store. New rule: a woman can create several **baskets** in one cycle, for example "Period care", "Skincare" and "Hair". Each basket is pinned to **one store**. She orders the baskets by priority. Gifters see the progress of each basket. Every gift goes to exactly one basket, so every payment is still one split to one store subaccount, exactly as in the previous brief.

## Rules

- A basket has exactly one store. A store lock now belongs to the basket, not the cycle.
- A gift targets exactly one basket. A gifter cannot fund two baskets in one checkout.
- Credit is still naira, held per recipient, store and cycle as before. Each store can appear in at most one basket per cycle.
- Gifts never move between baskets automatically.

## Data model changes

- **baskets** (new): `id`, `recipientId`, `cycleId`, `name` (max 40 characters), `slug` (unique per recipient), `priority` (integer, 1 is first), `storeId`, `storeLockedAt` (nullable), `status` (`draft` | `open` | `funded` | `closed`), `createdAt`.
- **list items**: add `basketId`. An item belongs to exactly one basket.
- **orders**: add `basketId`. The split snapshot, concierge fee and delivery cost quotes are all per basket.
- **ledger entries**: add `basketId` for tracing only. Balances are still summed per recipient, store, cycle and kind.
- **cycles / lists**: remove `storeId` and `storeLockedAt` from the cycle. They live on the basket now.
- **settings** (root-editable, existing pattern): `Max baskets per cycle`, default 4. The existing max-items-per-basket cap now applies to each basket.

**Migration.** If any live cycle already has a store, turn it into that cycle's first basket and keep its lock. If any live data exists, **stop and report to the owner before writing a migration**.

## Flows

### 1. Creating and ordering baskets

- She adds a basket with a name, then picks its store, then adds items from that store's catalogue. The catalogue and prices come from that store only.
- She can change a basket's store while its `storeLockedAt` is empty. Warn her and drop items the new store does not stock.
- She orders baskets by priority with up and down controls that work on a phone, and drag where available. Priority only changes display order and the default selection. It never moves money.
- She can delete a basket only if it has no paid gifts. A basket with paid gifts can be closed but not deleted.
- She cannot add more baskets than `Max baskets per cycle`.
- Her unpaid list items stay hidden from price display while she is building, as today.

**One basket per store.** A store can be used by at most one basket in a cycle. When she picks or changes a basket's store, hide or disable stores that already have a basket in that cycle. Enforce it on the server too, with a unique index on `recipientId`, `cycleId` and `storeId`. With only one basket per store, the existing max-items-per-basket cap matters more, so confirm it is high enough for a full shop.

### 2. Her public page and progress

- `/[username]` shows her header, an overall progress bar, then every basket in priority order, each with its store name, items and its own progress bar.
- Basket progress is paid goods credit divided by the basket's current goods total at the store's current prices, capped at 100%. Overall progress adds the baskets up.
- The first basket that is not fully funded is highlighted and is the default selection.
- Gifters never see store bank details or other private data.

### 3. Per-basket links

- Each basket has its own link, `/[username]/[basketSlug]`, for example `gumdrup.com/ada/skincare`. It shows her header and that one basket, with the gift form pre-selected, plus a link to see all her baskets.
- The slug starts from the basket name, is unique per recipient, and reuses the existing username validation and reserved-word list.
- She can edit a slug until the basket has its first paid gift. After that it is fixed so shared links never break.
- An unknown slug falls back to her main page, not a 404.
- The "Fill basket" reminder link points to the basket the giver last funded.

### 4. One basket per gift

- The gift flow has exactly one selected basket at a time. Selecting another basket replaces the selection and clears the cart. The UI never shows two baskets funded in one checkout.
- Item holds, checkout, split payment, webhook and ledger writes work as in the previous brief, scoped to the selected basket and its store. The first paid gift sets that basket's `storeLockedAt`.
- The server must reject any checkout whose items span more than one basket.

### 5. Delivery per basket

- The concierge fee (10% of the basket's list total, clamped to ₦1,000–₦5,000) and the delivery cost (₦1,500 base plus ₦500 per started 1.5 km from that basket's store to her address) are quoted per basket.
- Dispatch happens per basket. Delivery credit is spent from that store's delivery credit first, then as in the previous brief.
- Because each basket has its own concierge floor and base delivery fee, show her the delivery cost of each basket clearly before she gifts or dispatches.

### 6. Care Pass, rollover and self-purchase

- Care Pass, PIN and redemption are unchanged. Redemption debits the credit she holds at the store where she is shopping.
- Rollover is per store, as in the previous brief.
- The "buy it for myself" reminder lists her unpaid baskets. She checks out one basket at a time, with the same one-basket rule.

## Acceptance tests

- She can create up to the maximum number of baskets and no more.
- Each basket can have a different store, and each store's catalogue and prices apply only to its own basket.
- A basket's store can be changed before its first paid gift and is rejected after it.
- Reordering baskets changes display order and the default selection and nothing else.
- A checkout that contains items from two baskets is rejected by the server.
- Selecting a second basket in the gift flow replaces the first and clears the cart.
- A paid gift to one basket splits to that basket's store only, and the ledger entry carries its `basketId`.
- `/[username]/[slug]` pre-selects that basket. An unknown slug falls back to `/[username]`.
- A slug can be edited before the first paid gift and is rejected after it.
- A basket with paid gifts cannot be deleted.
- A second basket cannot use a store that already has a basket in the same cycle.
- Each basket quotes its own concierge fee and delivery cost.

## Open items for the owner

1. **Store coverage.** Skincare and hair care need beauty and cosmetics stores, and the approved catalogue categories do not cover hair care yet. Add the category and recruit stores before promising it.
2. **Two baskets at one store.** Decided: each store gets at most one basket per cycle. If she wants more from one store, she makes that basket bigger.
3. **Multi-basket checkout.** Out of scope for now. Flutterwave can split one payment across several subaccounts, so it can be added later.
4. **Maximum baskets.** The default is 4. Change it in settings.
