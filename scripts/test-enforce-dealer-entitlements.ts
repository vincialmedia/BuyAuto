/**
 * Rules of the garage entitlement job (supabase/functions/enforce-dealer-entitlements):
 * `npx tsx scripts/test-enforce-dealer-entitlements.ts`. Exits non-zero on failure.
 *
 * The cases follow public.dealer_has_entitlement: a garage that is entitled by a
 * running trial or subscription is never downgraded and never loses its listings,
 * whatever ended before.
 */
import assert from "node:assert/strict";
import {
  TRIAL_GRACE_DAYS,
  decideEnforcement,
  type GarageRow,
  type OverrideRow,
  type PlanRow,
  type SubscriptionRow,
} from "../supabase/functions/enforce-dealer-entitlements/logic";

const NOW = Date.parse("2027-03-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

const plans: PlanRow[] = [
  { id: "plan-starter", code: "starter", listing_limit: 15 },
  { id: "plan-growth", code: "growth", listing_limit: 40 },
  { id: "plan-custom", code: "custom", listing_limit: null },
];

const G = "garage-1";
const garage = (plan: string | null, listing_limit: number | null, id = G): GarageRow => ({ id, plan, listing_limit });
const trial = (startDays: number, endDays: number, planId = "plan-growth", dealerId = G): OverrideRow => ({
  dealer_id: dealerId,
  plan_id: planId,
  starts_at: at(startDays),
  ends_at: at(endDays),
});
const subscription = (fields: Partial<SubscriptionRow> = {}): SubscriptionRow => ({
  dealer_id: G,
  plan_id: "plan-growth",
  status: "active",
  current_period_end: at(20),
  ended_at: null,
  grace_ends_at: null,
  ...fields,
});

function decide(input: { overrides?: OverrideRow[]; subscriptions?: SubscriptionRow[]; garages?: GarageRow[] }) {
  return decideEnforcement(NOW, {
    overrides: input.overrides ?? [],
    subscriptions: input.subscriptions ?? [],
    plans,
    garages: input.garages ?? [garage("growth", 40)],
  });
}
const only = (input: Parameters<typeof decide>[0]) => {
  const all = decide(input);
  assert.equal(all.length, 1, "exactly one decision");
  return all[0];
};

assert.equal(TRIAL_GRACE_DAYS, 5);

// --- Running trial -----------------------------------------------------------------

// A trial started from the admin writes only its own row. The job gives the garage
// the plan and the listing limit of that trial.
let d = only({ overrides: [trial(-1, 89)], garages: [garage("no_plan", 0)] });
assert.deepEqual(
  { entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings, reason: d.reason },
  { entitled: true, setPlan: { plan: "growth", listing_limit: 40 }, draft: false, reason: "trial_running" }
);

// Same plan already on the row: untouched, so a limit raised by hand survives.
d = only({ overrides: [trial(-1, 89)], garages: [garage("Growth", 55)] });
assert.equal(d.setPlan, null);

// A plan without a fixed limit keeps the limit the row has.
d = only({ overrides: [trial(-1, 89, "plan-custom")], garages: [garage("growth", 40)] });
assert.deepEqual(d.setPlan, { plan: "custom", listing_limit: 40 });

// The last instant of a trial still counts (dealer_has_entitlement: now() <= ends_at).
d = only({ overrides: [{ dealer_id: G, plan_id: "plan-growth", starts_at: at(-90), ends_at: new Date(NOW).toISOString() }] });
assert.equal(d.entitled, true);

// An earlier trial that ended long ago does not matter while a new one runs.
d = only({ overrides: [trial(-200, -110), trial(-1, 29)] });
assert.deepEqual({ entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings }, { entitled: true, setPlan: null, draft: false });

// --- Trial over, nothing else ------------------------------------------------------

d = only({ overrides: [trial(-91, -1)] });
assert.deepEqual(
  { entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings, reason: d.reason },
  { entitled: false, setPlan: { plan: "no_plan", listing_limit: 0 }, draft: false, reason: "ended_within_grace" }
);

d = only({ overrides: [trial(-96, -6)] });
assert.deepEqual({ setPlan: d.setPlan, draft: d.draftListings, reason: d.reason }, {
  setPlan: { plan: "no_plan", listing_limit: 0 },
  draft: true,
  reason: "ended_grace_over",
});

// Already downgraded: no write, the listings still go to draft once.
d = only({ overrides: [trial(-96, -6)], garages: [garage("no_plan", 0)] });
assert.deepEqual({ setPlan: d.setPlan, draft: d.draftListings }, { setPlan: null, draft: true });

// The grace counts from the trial that ended last, not from an older one.
d = only({ overrides: [trial(-200, -110), trial(-31, -1)] });
assert.deepEqual({ draft: d.draftListings, reason: d.reason }, { draft: false, reason: "ended_within_grace" });

// --- The bug: a paid subscription after a trial ------------------------------------

// Trial ended weeks ago, the garage pays. Before, it was set to no_plan on every run
// and its listings were drafted five days after the trial.
d = only({ overrides: [trial(-120, -30)], subscriptions: [subscription()] });
assert.deepEqual(
  { entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings, reason: d.reason },
  { entitled: true, setPlan: null, draft: false, reason: "subscription_running" }
);

// A garage the old job had already downgraded gets its paid plan back.
d = only({ overrides: [trial(-120, -30)], subscriptions: [subscription()], garages: [garage("no_plan", 0)] });
assert.deepEqual(d.setPlan, { plan: "growth", listing_limit: 40 });

// A trial on a bigger plan has ended, the subscription is on a smaller one.
d = only({ overrides: [trial(-120, -1)], subscriptions: [subscription({ plan_id: "plan-starter" })] });
assert.deepEqual(d.setPlan, { plan: "starter", listing_limit: 15 });

// --- Subscription states -----------------------------------------------------------

// Canceled, still inside the grace period: entitled, row untouched.
d = only({ subscriptions: [subscription({ status: "canceled", ended_at: at(-2), grace_ends_at: at(3) })] });
assert.deepEqual({ entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings, reason: d.reason }, {
  entitled: true,
  setPlan: null,
  draft: false,
  reason: "subscription_grace",
});

// Canceled, grace over: no plan, listings to draft.
d = only({ subscriptions: [subscription({ status: "canceled", ended_at: at(-8), grace_ends_at: at(-3) })] });
assert.deepEqual({ entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings }, {
  entitled: false,
  setPlan: { plan: "no_plan", listing_limit: 0 },
  draft: true,
});

// Canceled during a trial period: the period end lies in the future, the grace is over.
d = only({ subscriptions: [subscription({ status: "canceled", current_period_end: at(60), ended_at: at(-20), grace_ends_at: at(-15) })] });
assert.deepEqual({ entitled: d.entitled, draft: d.draftListings }, { entitled: false, draft: true });

// Subscription grace over long ago, then a trial that ended yesterday: its grace counts.
d = only({
  overrides: [trial(-31, -1)],
  subscriptions: [subscription({ status: "canceled", ended_at: at(-60), grace_ends_at: at(-55) })],
});
assert.deepEqual({ entitled: d.entitled, draft: d.draftListings }, { entitled: false, draft: false });

// Payment overdue, period still running: not touched at all, with or without an old trial.
assert.deepEqual(decide({ subscriptions: [subscription({ status: "past_due" })] }), []);
assert.deepEqual(decide({ overrides: [trial(-120, -30)], subscriptions: [subscription({ status: "past_due" })] }), []);

// Still open at Stripe but the paid period is over (a late or lost webhook): the plan
// goes, the listings stay, also when an old trial exists.
for (const overrides of [[], [trial(-120, -30)]]) {
  d = only({ overrides, subscriptions: [subscription({ current_period_end: at(-1) })] });
  assert.deepEqual({ entitled: d.entitled, setPlan: d.setPlan, draft: d.draftListings, reason: d.reason }, {
    entitled: false,
    setPlan: { plan: "no_plan", listing_limit: 0 },
    draft: false,
    reason: "subscription_open_period_over",
  });
}

// Ended without a grace date: plan goes, listings stay.
d = only({ subscriptions: [subscription({ status: "canceled", current_period_end: at(-3) })] });
assert.deepEqual({ setPlan: d.setPlan, draft: d.draftListings, reason: d.reason }, {
  setPlan: { plan: "no_plan", listing_limit: 0 },
  draft: false,
  reason: "ended_no_grace_date",
});

// --- Not this job's business -------------------------------------------------------

// A trial that starts later, and nothing else: untouched.
assert.deepEqual(decide({ overrides: [trial(5, 95)], garages: [garage("no_plan", 0)] }), []);
// Rows whose garage no longer exists are skipped.
assert.deepEqual(decide({ overrides: [trial(-96, -6, "plan-growth", "gone")] }), []);
// Garages without a trial or subscription are never returned.
assert.deepEqual(decide({ garages: [garage("growth", 40), garage("no_plan", 0, "garage-2")] }), []);
// Broken dates are ignored, not treated as ended.
assert.deepEqual(
  decide({ overrides: [{ dealer_id: G, plan_id: "plan-growth", starts_at: "x", ends_at: null }] }),
  []
);

// Two garages in one run stay independent.
const two = decide({
  overrides: [trial(-96, -6), trial(-1, 29, "plan-starter", "garage-2")],
  garages: [garage("growth", 40), garage("no_plan", 0, "garage-2")],
});
assert.deepEqual(
  two.map((x) => [x.dealerId, x.entitled, x.draftListings, x.setPlan?.plan ?? null]),
  [
    ["garage-1", false, true, "no_plan"],
    ["garage-2", true, false, "starter"],
  ]
);

console.log("test-enforce-dealer-entitlements: all assertions passed");
