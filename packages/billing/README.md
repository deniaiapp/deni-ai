# @deniai/billing

Billing rules of Deni AI chat (`apps/web`) and Deni Run: the pure rules they compute
with, and the usage engine that writes `usage_quota`.

| Export                    | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@deniai/billing`         | Pure, isomorphic: pool sizes (`USAGE_POOL_USD`, verified/flagged Free pools, `usdToUsageUnits`), the pool of a paid plan (`planPoolUsd`: the Plus and Pro pools from before `USAGE_POOL_CHANGE_AT` for a billing period that started before it, `LEGACY_USAGE_POOL_USD`), the Max plan whose amount the subscriber chooses (`MAX_PLAN_ID`, `maxPlanPoolUsd`, `isMaxPlanQuantity`, `getMaxPlanChangeKind`; tier `pro` through `planFamilyTier`), plan ids and tiers (`getPlanTier`, `PLAN_FAMILY_BY_ID`, `ACTIVE_BILLING_STATUSES`), Max Mode eligibility (`isMaxModeEligible`, `MAX_MODE_USABLE_STATUSES`), usage tier multipliers, token weights, education domains, the usage period (`usagePeriodAt`: a paid plan's billing cycle, else the UTC month `usageMonthStart`/`usageMonthEnd`; `usagePeriodStart` is its ledger key), plan changes (`getPlanChangeKind`: an upgrade applies at once with a new billing cycle, a downgrade at the end of the paid period). |
| `@deniai/billing/server`  | Server only (`drizzle-orm`, `@deniai/db`): `createUsageEngine(deps)` and its types, `UsageLimitError`, `USAGE_RESERVATION_STALE_MS`, `SHARED_USAGE_CATEGORY`, `GUEST_USAGE_LIMITS`, `getUsagePoolUnits`; the Max Mode credit lots (`getMaxModeCreditUnits`, `spendMaxModeCredits`, `creditOwnerFor`), `recordProductUsage`, the reset-credit helpers (`hasResettableUsage`, `resetUserUsage`: clear the quota and the month's product ledger, Deni Run included), `isSignupFlagged`, `canonicalTeamBillingRow`.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@deniai/billing/testing` | Tests only: PGlite with the real `public` migrations (`createUsageTestDb`) and fixtures (users, billing, teams, member policies, credit lots, Deni Run spend) plus readers for quota, reservations, the ledger and credits. Never import it from production code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## The usage engine

`createUsageEngine(deps)` returns `consumeUsage` (reserve; `dryRun` rolls it
back), `settleUsage`, `recordObservedUsage` (heartbeat / recovery lease),
`recoverUsageReservations`, `getUsageSummary`, `getRunBudget` / `recordRunCost` (Deni
Run), `recordOneCost` (Deni One's computer time), `getUsagePeriod`,
`getSubscriptionTier`, `hasEducationGo`, `isFreeAdViewer` and `canCompareModels`.
It covers the shared monthly pool, guests, team usage policy, Max Mode credits,
reservation recovery and the per-product ledger (`product_usage`, product `chat`,
`flixa`, `run` or `one` from the reservation).

The package never imports an app. `deps` carries what differs per host:

| Dep                                                                                              | apps/web                                                       |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `db`                                                                                             | postgres.js Drizzle (`@/db/drizzle`)                           |
| `billingDisabled`                                                                                | `platformCapabilities` billing switch                          |
| `scheduleRecovery(at)`                                                                           | `requestUsageAndMeterCheck` (usage and meter job)              |
| `autoTopUp(owner, now)`                                                                          | Stripe off-session top-up                                      |
| `getPlanTier`, `isMaxModeEligible`, `maxModeUsableStatuses`, `isSignupFlagged`, `maxModeCredits` | its own modules (they re-export this package; tests mock them) |
| `clock`, `logger`                                                                                | defaults                                                       |

`apps/web/src/lib/usage.ts` is the web app's composition root. The flows and the
differences from the Flixa backend's own usage path (flixa repository) are in
[docs/usage-engine.md](docs/usage-engine.md).

`drizzle-orm` is a peer dependency: hosts must resolve the same copy as
`@deniai/db` (pnpm does for the workspace today).

Scripts: `typecheck`, `lint`, `format`, `format:check`, `test` (vitest; the engine
tests run on PGlite with the real migrations).
