/**
 * Decisions of the garage entitlement job, free of Deno and network code so that
 * scripts/test-enforce-dealer-entitlements.ts can run them with plain rows.
 *
 * "Entitled" means exactly what public.dealer_has_entitlement returns:
 *   - an admin trial (dealer_admin_overrides) that has started and not ended, or
 *   - a subscription with status 'active', a running period and no end date, or
 *   - a subscription inside its grace period.
 *
 * The job used to look at end dates only: every garage with an admin trial that had
 * ever ended was set to no_plan on each run, and its listings were drafted five days
 * after that trial, even while a paid subscription or a newer trial was running. The
 * rules now start from the entitlement:
 *
 *   1. Entitled: nothing is taken away. If the plan on the garage row differs from the
 *      plan that entitles it (the running trial first, else the subscription), the row
 *      is brought in line. A trial started from the admin thereby gets its plan and
 *      listing limit, which nothing else wrote.
 *   2. Not entitled, subscription still open at Stripe (not canceled, not ended): the
 *      subscription decides, earlier trials are ignored. The row is set to no_plan
 *      only when the paid period is over, as before. Listings are never drafted here:
 *      Stripe has not ended the subscription, and a late webhook must not cost a
 *      garage its listings.
 *   3. Not entitled, no open subscription: the row is set to no_plan, and listings go
 *      to draft once the grace of the most recent entitlement is over (a trial's end
 *      plus TRIAL_GRACE_DAYS, a subscription's grace_ends_at).
 */

export const TRIAL_GRACE_DAYS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

export type OverrideRow = {
  dealer_id: string;
  plan_id: string | null;
  starts_at: string | null;
  ends_at: string | null;
};

export type SubscriptionRow = {
  dealer_id: string;
  plan_id: string | null;
  status: string | null;
  current_period_end: string | null;
  ended_at: string | null;
  grace_ends_at: string | null;
};

export type PlanRow = { id: string; code: string | null; listing_limit: number | null };

export type GarageRow = { id: string; plan: string | null; listing_limit: number | null };

export type GarageDecision = {
  dealerId: string;
  entitled: boolean;
  /** Values to write to the garage row, or null to leave the row as it is. */
  setPlan: { plan: string; listing_limit: number | null } | null;
  /** True when the garage's live listings go back to draft in this run. */
  draftListings: boolean;
  reason:
    | "trial_running"
    | "subscription_running"
    | "subscription_grace"
    | "subscription_open_period_over"
    | "ended_within_grace"
    | "ended_grace_over"
    | "ended_no_grace_date";
};

export type EnforcementInput = {
  overrides: OverrideRow[];
  subscriptions: SubscriptionRow[];
  plans: PlanRow[];
  garages: GarageRow[];
};

function toMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function normalizePlanCode(code: string | null | undefined): string {
  return (code ?? "").trim().toLowerCase();
}

/** The row values for a plan, or null when the garage row already carries that plan. */
function planWrite(garage: GarageRow, plan: PlanRow | undefined): GarageDecision["setPlan"] {
  const code = normalizePlanCode(plan?.code);
  if (!plan || !code) return null;
  // Same plan: leave the row alone, so a listing limit raised by hand survives.
  if (normalizePlanCode(garage.plan) === code) return null;
  // A plan without a fixed limit (individual quote) keeps the limit the row has.
  return { plan: code, listing_limit: plan.listing_limit ?? garage.listing_limit ?? null };
}

function noPlanWrite(garage: GarageRow): GarageDecision["setPlan"] {
  const alreadyDown = normalizePlanCode(garage.plan) === "no_plan" && (garage.listing_limit ?? 0) === 0;
  return alreadyDown ? null : { plan: "no_plan", listing_limit: 0 };
}

/**
 * One decision per garage that has (or had) a trial or a subscription and needs
 * looking at. Garages without either are not returned and stay untouched.
 */
export function decideEnforcement(nowMs: number, input: EnforcementInput): GarageDecision[] {
  const plansById = new Map(input.plans.map((p) => [p.id, p]));
  const garagesById = new Map(input.garages.map((g) => [g.id, g]));

  const overridesByDealer = new Map<string, OverrideRow[]>();
  for (const o of input.overrides) {
    if (!o?.dealer_id) continue;
    const list = overridesByDealer.get(o.dealer_id) ?? [];
    list.push(o);
    overridesByDealer.set(o.dealer_id, list);
  }

  const subscriptionByDealer = new Map<string, SubscriptionRow>();
  for (const s of input.subscriptions) {
    if (s?.dealer_id) subscriptionByDealer.set(s.dealer_id, s);
  }

  const dealerIds = Array.from(new Set([...overridesByDealer.keys(), ...subscriptionByDealer.keys()])).sort();
  const decisions: GarageDecision[] = [];

  for (const dealerId of dealerIds) {
    const garage = garagesById.get(dealerId);
    if (!garage) continue;

    // Trials: running ones (same bounds as dealer_has_entitlement) and ended ones.
    let runningTrial: { endMs: number; planId: string | null } | null = null;
    let latestEndedTrialMs: number | null = null;
    for (const o of overridesByDealer.get(dealerId) ?? []) {
      const startMs = toMs(o.starts_at);
      const endMs = toMs(o.ends_at);
      if (startMs === null || endMs === null || endMs < startMs) continue;
      if (startMs <= nowMs && nowMs <= endMs) {
        if (!runningTrial || endMs > runningTrial.endMs) runningTrial = { endMs, planId: o.plan_id };
      } else if (endMs < nowMs) {
        if (latestEndedTrialMs === null || endMs > latestEndedTrialMs) latestEndedTrialMs = endMs;
      }
    }

    const sub = subscriptionByDealer.get(dealerId) ?? null;
    const periodEndMs = toMs(sub?.current_period_end);
    const endedAtMs = toMs(sub?.ended_at);
    const graceEndMs = toMs(sub?.grace_ends_at);
    const subRunning =
      !!sub &&
      sub.status === "active" &&
      periodEndMs !== null &&
      periodEndMs > nowMs &&
      (endedAtMs === null || endedAtMs > nowMs);
    const subInGrace = !!sub && graceEndMs !== null && graceEndMs > nowMs;

    if (runningTrial) {
      decisions.push({
        dealerId,
        entitled: true,
        setPlan: planWrite(garage, plansById.get(runningTrial.planId ?? "")),
        draftListings: false,
        reason: "trial_running",
      });
      continue;
    }

    if (subRunning || subInGrace) {
      decisions.push({
        dealerId,
        entitled: true,
        // In grace the garage keeps the plan it had; only a running subscription
        // (re)writes it, for example after a trial on another plan has ended.
        setPlan: subRunning ? planWrite(garage, plansById.get(sub.plan_id ?? "")) : null,
        draftListings: false,
        reason: subRunning ? "subscription_running" : "subscription_grace",
      });
      continue;
    }

    // Not entitled from here on.
    const subOpenAtStripe = !!sub && sub.status !== "canceled" && endedAtMs === null;
    if (subOpenAtStripe) {
      const periodOver = periodEndMs !== null && periodEndMs <= nowMs;
      // Period still running (a payment is overdue): the row is not touched, as before.
      if (!periodOver) continue;
      decisions.push({
        dealerId,
        entitled: false,
        setPlan: noPlanWrite(garage),
        draftListings: false,
        reason: "subscription_open_period_over",
      });
      continue;
    }

    const graceEnds: number[] = [];
    if (latestEndedTrialMs !== null) graceEnds.push(latestEndedTrialMs + TRIAL_GRACE_DAYS * DAY_MS);
    if (sub && graceEndMs !== null) graceEnds.push(graceEndMs);

    const subscriptionOver = !!sub && ((periodEndMs !== null && periodEndMs <= nowMs) || endedAtMs !== null || sub.status === "canceled");
    if (graceEnds.length === 0) {
      // Nothing has ended with a grace date: a trial that starts later, or an ended
      // subscription without one. The latter loses its plan but keeps its listings,
      // as before.
      if (!subscriptionOver) continue;
      decisions.push({
        dealerId,
        entitled: false,
        setPlan: noPlanWrite(garage),
        draftListings: false,
        reason: "ended_no_grace_date",
      });
      continue;
    }

    const graceOver = Math.max(...graceEnds) <= nowMs;
    decisions.push({
      dealerId,
      entitled: false,
      setPlan: noPlanWrite(garage),
      draftListings: graceOver,
      reason: graceOver ? "ended_grace_over" : "ended_within_grace",
    });
  }

  return decisions;
}
