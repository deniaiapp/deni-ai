/**
 * Delete personal billing rows, and their Stripe customers, of accounts that never
 * paid and never verified a card.
 *
 * Until 8.0.5 opening Settings created a Stripe customer and a `billing` row for every
 * account (`billing.status` went through `ensureBillingRecord`), so most rows belong to
 * people who never started a purchase. A row is created again, with a new customer, the
 * first time its account opens checkout, the portal or card verification.
 *
 * A row is removed only when both sides agree it holds nothing:
 *
 * - Database: personal (no organization), no subscription, never paid, no card or trial
 *   fingerprint, no card verification or removal, not being deleted, Max Mode off, no
 *   Max Mode credits, no open or Max Mode usage reservation that names it, no other row on the same
 *   customer, and untouched for `--min-age-hours` (default 48: an open Checkout session
 *   lasts 24 hours, and so does the idempotency key that created the customer).
 * - Stripe: the customer has zero balance and no subscription, charge, invoice, saved
 *   payment method, succeeded SetupIntent, live or succeeded PaymentIntent, or open or
 *   completed Checkout session. A customer Stripe already deleted counts as empty.
 *
 * Usage (read-only unless `--apply` is given):
 *   pnpm exec tsx --env-file=.env.local ./tools/prune-unused-billing.ts
 *   pnpm exec tsx --env-file=.env ./tools/prune-unused-billing.ts --apply --out pruned.jsonl
 *
 * Options: `--apply` delete; `--limit <n>` stop after n deletions; `--min-age-hours <n>`;
 * `--include-failed-charges` also remove customers whose only charges failed (no paid or
 * open invoice), which are kept by default as a trace of the attempts;
 * `--out <file>` append one JSON line per deleted row (billing id, user id, customer id).
 *
 * With `--apply` the row is deleted first, by a statement that repeats every database
 * condition, and the Stripe customer after it: a failure in between leaves a customer
 * without a row, which the next purchase finds again by its `userId` metadata.
 */
import { appendFileSync } from "node:fs";
import postgres from "postgres";
import Stripe from "stripe";

const databaseUrl = process.env.DATABASE_URL;
const stripeSecret = process.env.STRIPE_SECRET_KEY;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
if (!stripeSecret) throw new Error("STRIPE_SECRET_KEY is required");

const args = process.argv.slice(2).filter((arg) => arg !== "--");
function option(name: string) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
  args.splice(index, 2);
  return value;
}
function positiveNumber(name: string, fallback: number) {
  const raw = option(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number >= 0`);
  return value;
}
const limit = positiveNumber("--limit", Number.POSITIVE_INFINITY);
const minAgeHours = positiveNumber("--min-age-hours", 48);
const outFile = option("--out");
const apply = args.includes("--apply");
const includeFailedCharges = args.includes("--include-failed-charges");
const unknown = args.filter((arg) => arg !== "--apply" && arg !== "--include-failed-charges");
if (unknown.length > 0) throw new Error(`Unknown arguments: ${unknown.join(" ")}`);

const stripe = new Stripe(stripeSecret, { maxNetworkRetries: 3 });
const sql = postgres(databaseUrl, { max: 2, connect_timeout: 15 });

type Candidate = {
  id: string;
  userId: string | null;
  stripeCustomerId: string;
  status: string | null;
  planId: string | null;
};

/** Every database condition. Used to list candidates and again in the DELETE itself. */
const unusedRow = (minAge: string) => sql`
  b.organization_id IS NULL
  AND b.stripe_subscription_id IS NULL
  AND b.first_paid_at IS NULL
  AND b.payment_method_fingerprint IS NULL
  AND b.card_funding IS NULL
  AND b.card_verified_at IS NULL
  AND b.card_removed_at IS NULL
  AND b.trial_payment_method_fingerprint IS NULL
  AND b.trial_used_at IS NULL
  AND b.current_period_end IS NULL
  AND NOT b.deletion_pending
  AND NOT b.max_mode_enabled
  AND coalesce(b.status, 'inactive') IN ('inactive', 'pending')
  AND b.updated_at < now() - ${minAge}::interval
  AND b.created_at < now() - ${minAge}::interval
  AND NOT EXISTS (
    SELECT 1 FROM billing other
    WHERE other.stripe_customer_id = b.stripe_customer_id AND other.id <> b.id
  )
  AND NOT EXISTS (
    -- A settled reservation only names the row it was made under; nothing reads that
    -- again unless it spent Max Mode credits. An open one is still to be settled.
    SELECT 1 FROM usage_reservation r
    WHERE (r.billing_id = b.id OR r.stripe_customer_id = b.stripe_customer_id)
      AND (r.settled_at IS NULL OR r.max_mode_amount > 0)
  )
  AND NOT EXISTS (SELECT 1 FROM max_mode_credit_lot l WHERE l.user_id = b.user_id)
  AND NOT EXISTS (SELECT 1 FROM max_mode_credit_account a WHERE a.user_id = b.user_id)
`;

/** Why the customer must stay, or null when Stripe holds nothing for it. */
async function stripeReasonToKeep(
  candidate: Candidate,
): Promise<{ keep: string | null; customerGone: boolean }> {
  const customer = candidate.stripeCustomerId;
  let record: Stripe.Customer | Stripe.DeletedCustomer;
  try {
    record = await stripe.customers.retrieve(customer);
  } catch (error) {
    if (
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.code === "resource_missing"
    ) {
      // Not in this Stripe account (another mode or account): do not judge it from here.
      return { keep: "customer not found in this Stripe account", customerGone: false };
    }
    throw error;
  }
  if (record.deleted) return { keep: null, customerGone: true };
  if (record.balance !== 0) return { keep: "customer balance", customerGone: false };
  if (candidate.userId && record.metadata.userId && record.metadata.userId !== candidate.userId) {
    return { keep: "customer belongs to another user", customerGone: false };
  }
  if (record.metadata.organizationId) return { keep: "team customer", customerGone: false };

  const [subscriptions, charges, invoices, paymentMethods, setupIntents, paymentIntents, sessions] =
    await Promise.all([
      stripe.subscriptions.list({ customer, status: "all", limit: 1 }),
      stripe.charges.list({ customer, limit: 100 }),
      stripe.invoices.list({ customer, limit: 100 }),
      stripe.paymentMethods.list({ customer, limit: 1 }),
      stripe.setupIntents.list({ customer, limit: 100 }),
      stripe.paymentIntents.list({ customer, limit: 100 }),
      stripe.checkout.sessions.list({ customer, limit: 100 }),
    ]);
  if (subscriptions.data.length > 0) return { keep: "subscription", customerGone: false };
  if (includeFailedCharges) {
    // Payment attempts that never went through: only failed charges, nothing paid or due.
    if (charges.has_more || invoices.has_more) return { keep: "many charges", customerGone: false };
    if (
      charges.data.some(
        (charge) => charge.status !== "failed" || charge.refunded || charge.disputed,
      )
    ) {
      return { keep: "charge", customerGone: false };
    }
    if (
      invoices.data.some(
        (invoice) =>
          invoice.amount_paid > 0 || invoice.status === "paid" || invoice.status === "open",
      )
    ) {
      return { keep: "invoice", customerGone: false };
    }
  } else {
    if (charges.data.length > 0) return { keep: "charge", customerGone: false };
    if (invoices.data.length > 0) return { keep: "invoice", customerGone: false };
  }
  if (paymentMethods.data.length > 0) return { keep: "payment method", customerGone: false };
  // More than one page of abandoned attempts is not worth paging through: keep.
  if (setupIntents.has_more || paymentIntents.has_more || sessions.has_more) {
    return { keep: "many checkout attempts", customerGone: false };
  }
  if (setupIntents.data.some((intent) => intent.status === "succeeded")) {
    return { keep: "card verification", customerGone: false };
  }
  if (
    paymentIntents.data.some(
      (intent) => intent.status !== "canceled" && intent.status !== "requires_payment_method",
    )
  ) {
    return { keep: "payment", customerGone: false };
  }
  if (sessions.data.some((session) => session.status !== "expired")) {
    return { keep: "open or completed checkout", customerGone: false };
  }
  return { keep: null, customerGone: false };
}

async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += size) {
    await Promise.all(items.slice(start, start + size).map(run));
  }
}

const minAge = `${minAgeHours} hours`;
const count = (table: Map<string, number>, key: string) =>
  table.set(key, (table.get(key) ?? 0) + 1);

try {
  const [totals] = await sql<{ rows: number; personal: number }[]>`
    SELECT count(*)::int AS rows, count(*) FILTER (WHERE organization_id IS NULL)::int AS personal
    FROM billing`;
  const candidates = await sql<Candidate[]>`
    SELECT b.id, b.user_id AS "userId", b.stripe_customer_id AS "stripeCustomerId",
           b.status, b.plan_id AS "planId"
    FROM billing b
    WHERE ${unusedRow(minAge)}
    ORDER BY b.created_at`;
  console.log(
    `${totals?.rows} billing rows (${totals?.personal} personal); ` +
      `${candidates.length} look unused in the database. Checking Stripe...`,
  );

  const kept = new Map<string, number>();
  const removable: (Candidate & { customerGone: boolean })[] = [];
  await inBatches([...candidates], 5, async (candidate) => {
    const verdict = await stripeReasonToKeep(candidate);
    if (verdict.keep) count(kept, verdict.keep);
    else removable.push({ ...candidate, customerGone: verdict.customerGone });
  });

  const byStatus = new Map<string, number>();
  for (const row of removable)
    count(byStatus, `${row.status ?? "inactive"} / ${row.planId ?? "no plan"}`);
  console.log(`\nKept after the Stripe check: ${candidates.length - removable.length}`);
  console.table(Object.fromEntries(kept));
  console.log(`Removable: ${removable.length}`);
  console.table(Object.fromEntries(byStatus));
  console.log(
    `Of these, ${removable.filter((row) => row.customerGone).length} have a customer Stripe already deleted.`,
  );

  if (!apply) {
    console.log("\nDry run: nothing was changed. Pass --apply to delete.");
  } else {
    let rowsDeleted = 0;
    let customersDeleted = 0;
    let skipped = 0;
    const failures: string[] = [];
    for (const row of removable) {
      if (rowsDeleted >= limit) break;
      // Repeats every condition: a row that changed since the listing stays.
      const deleted = await sql`
        DELETE FROM billing b
        WHERE b.id = ${row.id} AND b.stripe_customer_id = ${row.stripeCustomerId}
          AND ${unusedRow(minAge)}
        RETURNING b.id`;
      if (deleted.length === 0) {
        skipped++;
        continue;
      }
      rowsDeleted++;
      let customerDeleted = row.customerGone;
      if (!row.customerGone) {
        try {
          await stripe.customers.del(row.stripeCustomerId);
          customerDeleted = true;
          customersDeleted++;
        } catch (error) {
          failures.push(
            `${row.stripeCustomerId}: ${error instanceof Error ? error.message : error}`,
          );
        }
      }
      if (outFile) {
        appendFileSync(
          outFile,
          `${JSON.stringify({
            billingId: row.id,
            userId: row.userId,
            stripeCustomerId: row.stripeCustomerId,
            status: row.status,
            planId: row.planId,
            customerDeleted,
            at: new Date().toISOString(),
          })}\n`,
        );
      }
    }
    console.log(
      `\nDeleted ${rowsDeleted} billing rows and ${customersDeleted} Stripe customers; ` +
        `${skipped} rows changed meanwhile and were left.`,
    );
    if (failures.length > 0) {
      console.log(`Stripe customers that could not be deleted (their rows are gone):`);
      for (const failure of failures) console.log(`  ${failure}`);
    }
  }
} finally {
  await sql.end();
}
