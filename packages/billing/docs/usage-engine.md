# Usage engine: Deni AI chat and Flixa

Deni AI chat (`apps/web`), Deni Run and Flixa (the Flixa backend, `apps/backend` of
the flixa repository) spend one monthly usage pool per account, stored in
`public.usage_quota`. Two implementations write that table: the shared engine
(`@deniai/billing/server`, `createUsageEngine`), used by the web app and Run, and the
Flixa backend's own path. This document maps both flows and lists every behavioural
difference between them.

- **Web engine** (now `packages/billing/src/server/usage-engine.ts`, formerly
  `apps/web/src/lib/usage.ts`): Drizzle, a per-user row lock, receipts in
  `public.usage_reservation`, team usage policy, Max Mode credits, stale
  reservation recovery, guests, the usage summary and the product ledger.
- **Legacy Flixa path** (flixa repository, `apps/backend/utils/deni/usage.ts`): raw
  SQL, a lock-free conditional upsert, receipts in `flixa.usage_reservation`, and its
  own usage summary (`getDeniUsageInfo`).

## Shared ground (identical in both)

| Aspect                 | Rule                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                   | Usage units (`@deniai/billing`): 1M units = $0.50. Chat, Flixa and Deni Run's model calls spend weighted tokens times the model's usage tier multiplier, through reservations on the quota rows. Deni Run's browser and computer time spends provider cost (`product_usage`, product `run`, micro-dollars, 1 micro-dollar = 2 units, `Math.round`).                                            |
| Pool size              | `USAGE_POOL_USD` per tier (Free $10, Go $30, Plus $70, Pro $150); a paid plan's pool is `planPoolUsd`: Plus $100 / Pro $200 while a billing period that started before `USAGE_POOL_CHANGE_AT` runs, and $200 to $330 on Max by `billing.plan_quantity` (Max is tier `pro`); Free with a verified card $15; Free flagged at sign-up (`signup_risk`) $2 until a card is verified.                |
| Category               | Every request is recorded on the `basic` row (`getModelCategory` in the Flixa backend always returns `basic`); `premium` rows from before 2026-11 still count against the pool.                                                                                                                                                                                                                |
| Limit of a category    | Pool minus the live use of the other category row minus Deni Run's spend in the usage period, floored at 0.                                                                                                                                                                                                                                                                                    |
| Period                 | The usage period of the plan in effect (see Usage period below): a paid plan's billing cycle, else the UTC calendar month. A quota row belongs to the current period only while its `period_end` equals the period's end; otherwise (the period ended, the billing cycle moved, or its `unit` is not `units`) the next reservation resets it, with the request time as the new `period_start`. |
| Education              | A verified, non-anonymous address on an allowed educational domain lifts Free to Go (paid and team plans take precedence).                                                                                                                                                                                                                                                                     |
| Estimate               | Flixa reserves `UsageEstimate.reservationAmount` (input bytes / 4 plus the forwarded output limit or the model's max output, weighted and multiplied) before the upstream call.                                                                                                                                                                                                                |
| Metered amount         | Flixa settles `computeMeteredTokens(usageWithFallback(usage))` times the token multiplier and long-context multiplier, `Math.ceil`.                                                                                                                                                                                                                                                            |
| Abort / upstream error | an upstream rejection before the response refunds the whole hold (settle 0); a client abort or an upstream stream error after the response started charges the observed input and output estimate; a completed stream charges the provider's usage.                                                                                                                                            |
| Ledger                 | Settling records the settled amount in `product_usage` (metric = category, unit `units`, `period_start` = the key of the usage period the reservation was made in, `usagePeriodStart(reservation.period_end)`); a zero amount writes nothing.                                                                                                                                                  |
| Limit response         | Flixa answers HTTP 429 `USAGE_LIMIT_EXCEEDED` with `category`, `tier`, `canVerifyForBoost`, `canUpgrade`, `verifyUrl`, `upgradeUrl`.                                                                                                                                                                                                                                                           |

## Usage period

`usagePeriodAt(cycleEnd, now)` in `@deniai/billing` is the one rule, used by the
engine and by the legacy Flixa path:

- **Paid plan** (personal or team, active or canceled but still in its paid period):
  the pool follows the billing cycle. `cycleEnd` is `billing.current_period_end`, and
  the period ends on the first monthly step from it after `now` (day of month kept,
  clamped to short months). A monthly plan's period is its billing period; a yearly
  plan gets a pool per month of its billing year; a renewal the webhook has not
  recorded yet still rolls the pool over.
- **No paid plan** (Free, education Go, an unknown plan id): the UTC calendar month.
- Guests have no period (their row never resets).

The period's `end` identifies it. One payment buys one pool: starting a plan,
upgrading (which restarts the billing cycle, see `getPlanChangeKind`) and joining or
leaving a team all move `cycleEnd`, so the next reservation starts a new pool, while a
change that keeps the cycle keeps the usage. `product_usage.period_start` is the
period's key, always one month before its end (`usagePeriodStart`); for the calendar
month that is the first of the month, as before. `getUsagePeriod(userId)` returns the
current period for callers that read or clear the ledger (Deni Run breakdown, reset
credits).

Rolling this out starts every paying account on a new pool once: their rows still end
on the first of the next month, which no longer matches their period. v7 (the
`deni-ai` repository) still resets by calendar month and would reset such a row again
at the month's end, so retire v7's usage writes before or with this change.

## Behavioural differences (legacy Flixa vs web engine)

| #   | Area              | Legacy Flixa path                                                                                                                                                                                                                               | Web engine (now shared)                                                                                                                                                                                                                                                                                             |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Concurrency       | Lock-free: one `INSERT … ON CONFLICT DO UPDATE … WHERE used + amount <= limit` plus the receipt in one statement.                                                                                                                               | Read-committed transaction holding `SELECT … FROM "user" … FOR UPDATE`; several reads (billing, team policy, credits, quota, ledger, reservation totals) then the upsert and the receipt. More round trips per request.                                                                                             |
| 2   | Active statuses   | `active`, `trialing`, `past_due`, `incomplete`, `unpaid`, `paid` (plus `canceled` before period end).                                                                                                                                           | `active`, `trialing`, `past_due`, `paid` (plus `canceled` before period end). `incomplete`/`unpaid` plans count as Free.                                                                                                                                                                                            |
| 3   | Plan id to tier   | Prefixes: `pro*` → Pro, `plus*` → Plus, `go_*` → Go, else Free; any active team row → Pro.                                                                                                                                                      | Exact plan ids (`PLAN_FAMILY_BY_ID`); unknown ids → Free; team plans → Pro. Same result for every current plan id.                                                                                                                                                                                                  |
| 4   | Team billing row  | The highest-priority row of any `pro_team%` organization the user belongs to.                                                                                                                                                                   | Only the organization's canonical row (oldest `created_at`, then `id`), first one that is active or in grace.                                                                                                                                                                                                       |
| 5   | Verified card     | `payment_method_fingerprint IS NOT NULL` on the chosen billing row (the team row for team members). Removed cards still count.                                                                                                                  | The personal row's fingerprint and no `card_removed_at`.                                                                                                                                                                                                                                                            |
| 6   | Sign-up flag      | Always read; a failed query fails the request.                                                                                                                                                                                                  | Read only for unverified Free accounts; a failed lookup counts as not flagged.                                                                                                                                                                                                                                      |
| 7   | Billing cache     | Tier and card state cached 60 s (`FLIXA_BILLING_CACHE_TTL_MS`).                                                                                                                                                                                 | Read fresh inside the lock on every reservation.                                                                                                                                                                                                                                                                    |
| 8   | Tier change       | Changing `plan_tier` resets the quota row to 0 (usage starts over on upgrade/downgrade).                                                                                                                                                        | The row keeps its usage; only the period or unit resets it.                                                                                                                                                                                                                                                         |
| 9   | Max Mode          | Ignored: a request past the pool is refused. `/v1/deni/usage` reports `maxModeEligible` = `pro*` plan and `active`, `maxModeEnabled` = that and `billing.max_mode_enabled`.                                                                     | Past the pool, a request is allowed when Max Mode is on (any paid plan with status `active`, `billing.max_mode_enabled`, team member enabled) and the owner has unexpired credits covering this request's overage; settlement spends credits (the team's on team plans). `maxModeEnabled` is false without credits. |
| 10  | Team usage policy | Ignored.                                                                                                                                                                                                                                        | `team_member_usage_policy` (else `team_usage_policy` defaults): Max Mode on/off per member and a cap on the member's period overage (`max_mode_limit_basic`); a request whose overage would exceed the cap is refused, settlement never spends past it.                                                             |
| 11  | Deletion pending  | Ignored.                                                                                                                                                                                                                                        | `billing.deletion_pending` refuses new reservations (`Account deletion is in progress.`; Flixa answers it with the 429 body).                                                                                                                                                                                       |
| 12  | Guests            | Rejected before usage (403 `guest_account`).                                                                                                                                                                                                    | 1M-unit allowance that never resets. Not reachable from Flixa (guest keys stay rejected).                                                                                                                                                                                                                           |
| 13  | Reserve writes    | `usage_quota` upsert (`plan_tier`, `limit_amount`, `unit`, `used`, period; `updated_at` untouched) and `flixa.usage_reservation` (`id`, `user_id`, `category`, `plan_tier`, `period_start` as epoch text, `amount`).                            | `usage_quota` upsert (same columns plus `updated_at`) and `public.usage_reservation` (category, product, unit, period, reserved amount, `base_used`, limit, Max Mode flag and cap, billing id, Stripe customer).                                                                                                    |
| 14  | Settle            | Deletes the receipt; `used = GREATEST(0, used - reserved + actual)` only if the row's `plan_tier`, `unit` and `period_start` still match; inserts the `product_usage` row (product `flixa`). Exactly once through the delete.                   | Under the lock: marks the receipt settled (`settled_amount`, `max_mode_amount`, `settled_at`); same `used` adjustment if `unit`, `period_start`, `period_end` match; `product_usage` row with the reservation's product; credits spent for overage; then the auto top-up hook. Exactly once through `settled_at`.   |
| 15  | Settle failure    | The receipt stays; the full estimate stays charged with no reconciliation job.                                                                                                                                                                  | The reservation stays unsettled; the host's recovery is scheduled 15 min later (`scheduleRecovery`).                                                                                                                                                                                                                |
| 16  | Crash mid-request | Full estimate charged forever, orphaned receipt.                                                                                                                                                                                                | `observed_amount` is refreshed every 30 s while a request runs (`recordObservedUsage`); after 15 min of silence `recoverUsageReservations` settles at the observed amount (an abandoned estimate is never billed).                                                                                                  |
| 17  | Auto top-up       | n/a                                                                                                                                                                                                                                             | After credits are spent the host's `autoTopUp` hook may charge the saved card (web: Stripe). Flixa does not spend Max Mode credits (difference 9).                                                                                                                                                                  |
| 18  | Summary           | `getDeniUsageInfo`: pool = live `basic` + `premium` rows (rows reset by a tier change count 0) + Deni Run; per-entry `periodStart` from each row.                                                                                               | `getUsageSummary`: pool = live quota rows + Deni Run, split into chat/Flixa by the product ledger; one `periodStart`.                                                                                                                                                                                               |
| 19  | Reservation id    | Random UUID.                                                                                                                                                                                                                                    | Caller-chosen text id; idempotent replay of the same id and amount. Flixa uses `flixa:<uuid>`.                                                                                                                                                                                                                      |
| 20  | Allowance         | None (the stream is not cut at the pool).                                                                                                                                                                                                       | `allowance` = pool left plus credits within the cap; the web chat stops a generation there. Flixa does not cut streams in either mode; a settlement past the pool records all usage and the next request is refused.                                                                                                |
| 21  | Timestamp parsing | Reads `usage_quota.period_start`/`period_end` (`timestamp` without time zone) through `pg`'s default parser, i.e. in the Node process's local zone: `/v1/deni/usage` dates and the "row is current" check shift unless the process runs in UTC. | Drizzle reads them as UTC regardless of the process zone. Same result in UTC containers (production).                                                                                                                                                                                                               |

## Deni Run on the platform

Run mode (`@deniai/run`, in the web app and `services/run-worker`) calls the engine
directly (the legacy standalone `/api/integrations/deni-run/usage` endpoint has been
retired): `getRunBudget(userId)` returns the shared pool in USD (`tier`, `limit`, `used`, `remaining`, use by product) before work starts, and
`recordRunCost({ userId, metric, costUsd })` adds model, browser or computer cost to
`product_usage` (product `run`, micro-dollars) under the user's usage lock, so it
serializes with chat and Flixa reservations. Only browser and computer time is recorded
this way now: it is charged after it is incurred (it may overrun the pool by one step),
stops once the pool is spent, and is not paid from Max Mode credits. Ledger rows with
metric `model` in micro-dollars are model calls from before Run reserved its usage.

Run's model calls go through the reservation path of chat, with `product: "run"`:
`consumeUsage` reserves an estimate on the `basic` row before a turn (a turn is refused
when the pool and the Max Mode credits are spent), `recordObservedUsage` follows each
step, and `settleUsage` records the real amount (`calculateModelUsageAmount` of
`@deniai/ai/usage-amount`: weighted tokens times the model's usage tier and promotions)
in `product_usage` (product `run`, metric `basic`, unit `units`) and spends Max Mode
credits for what went past the pool. The reservation's `allowance` stops a turn's tool
loop. `getUsageSummary` splits the quota rows between chat, Flixa and Run by these
ledger rows. Run uses the chat model catalog with the chat plan access rules
(`getRunBudget` returns `hasVerifiedPaymentMethod` and `maxModeEnabled` for them).

## Deni One on the platform

Deni One (`@deniai/one`) is the fourth product on the pool. Its model calls go through
the reservation path of chat with `product: "one"` (settled in `product_usage`, product
`one`, metric `basic`, unit `units`; Max Mode credits pay for what goes past the pool),
and `recordOneCost({ userId, metric: "computer", costUsd })` adds its sandbox time to
`product_usage` (product `one`, micro-dollars) the way `recordRunCost` does for Run:
after it is incurred, never from Max Mode credits. `getUsageSummary` reports it as
`pool.used.one`, a category's limit subtracts it, `getRunBudget` counts it in
`usedUsd` (`poolUsd.one`), and a usage reset clears it. `product_usage.product` and
`usage_reservation.product` are text columns, so `one` needed no migration.

## Schema change

`public.usage_reservation` gained a `product` column so settlement and recovery
record the right ledger (`packages/db/migrations/0075_usage_reservation_product.sql`,
additive, not applied by this change):

```sql
ALTER TABLE "usage_reservation" ADD COLUMN "product" text DEFAULT 'chat' NOT NULL;
```

Existing rows are chat reservations, so the default is correct for them; with a
constant default the statement does not rewrite the table.

## Moving Flixa onto the engine

The Flixa backend lives in the flixa repository and cannot import
`@deniai/billing/server`. Moving it onto the shared engine means bringing the engine
there (a published package, or an internal web endpoint that reserves and settles),
then retiring its legacy path and `flixa.usage_reservation`. Until then the
differences above apply.
