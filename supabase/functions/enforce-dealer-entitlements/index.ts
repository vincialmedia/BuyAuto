import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import {
  decideEnforcement,
  type GarageRow,
  type OverrideRow,
  type PlanRow,
  type SubscriptionRow,
} from "./logic.ts";

/**
 * Keeps each garage row and its listings in line with what the garage is entitled
 * to. Called every 30 minutes by pg_cron with the service role key. The rules live
 * in logic.ts (tested by scripts/test-enforce-dealer-entitlements.ts); this file
 * only reads the rows and applies the decisions.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const LIVE_LISTING_STATUSES = ["published", "active", "inactive"];

/** Only the scheduler may run this: it changes plans and takes listings offline. */
function requireServiceAuthorization(req: Request): boolean {
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const auth = req.headers.get("Authorization") || "";
  return Boolean(serviceKey) && auth === `Bearer ${serviceKey}`;
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (!requireServiceAuthorization(req)) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    const [overridesRes, subscriptionsRes, plansRes] = await Promise.all([
      supabaseAdmin.from("dealer_admin_overrides").select("dealer_id, plan_id, starts_at, ends_at"),
      supabaseAdmin
        .from("dealer_subscriptions")
        .select("dealer_id, plan_id, status, current_period_end, ended_at, grace_ends_at"),
      supabaseAdmin.from("dealer_plans").select("id, code, listing_limit"),
    ]);

    if (overridesRes.error) throw overridesRes.error;
    if (subscriptionsRes.error) throw subscriptionsRes.error;
    if (plansRes.error) throw plansRes.error;

    const overrides = (overridesRes.data ?? []) as OverrideRow[];
    const subscriptions = (subscriptionsRes.data ?? []) as SubscriptionRow[];
    const plans = (plansRes.data ?? []) as PlanRow[];

    const dealerIds = Array.from(
      new Set([...overrides.map((o) => o.dealer_id), ...subscriptions.map((s) => s.dealer_id)].filter(Boolean))
    );

    const result = {
      garagesChecked: 0,
      garagesEntitled: 0,
      plansAlignedCount: 0,
      plansAlignedDealerIds: [] as string[],
      garagesDowngradedCount: 0,
      garagesDowngradedDealerIds: [] as string[],
      listingsDraftedCount: 0,
      listingsDraftedIds: [] as string[],
    };

    if (dealerIds.length === 0) return json({ ok: true, ...result }, 200);

    const { data: garageRows, error: garagesError } = await supabaseAdmin
      .from("garages")
      .select("id, plan, listing_limit")
      .in("id", dealerIds);

    if (garagesError) throw garagesError;

    const decisions = decideEnforcement(Date.now(), {
      overrides,
      subscriptions,
      plans,
      garages: (garageRows ?? []) as GarageRow[],
    });

    result.garagesChecked = decisions.length;
    result.garagesEntitled = decisions.filter((d) => d.entitled).length;

    for (const decision of decisions) {
      if (!decision.setPlan) continue;

      const { error: planError } = await supabaseAdmin
        .from("garages")
        .update({ plan: decision.setPlan.plan, listing_limit: decision.setPlan.listing_limit })
        .eq("id", decision.dealerId);

      if (planError) throw planError;

      if (decision.entitled) {
        result.plansAlignedCount += 1;
        result.plansAlignedDealerIds.push(decision.dealerId);
      } else {
        result.garagesDowngradedCount += 1;
        result.garagesDowngradedDealerIds.push(decision.dealerId);
      }
    }

    const dealersToDraft = decisions.filter((d) => !d.entitled && d.draftListings).map((d) => d.dealerId);

    if (dealersToDraft.length > 0) {
      const { data: affectedListings, error: listError } = await supabaseAdmin
        .from("listings")
        .select("id")
        .in("garage_id", dealersToDraft)
        .in("status", LIVE_LISTING_STATUSES);

      if (listError) throw listError;

      const listingIds = (affectedListings ?? []).map((l) => l.id).filter(Boolean);
      if (listingIds.length > 0) {
        const { error: updateError } = await supabaseAdmin
          .from("listings")
          .update({ status: "draft" })
          .in("id", listingIds);

        if (updateError) throw updateError;

        result.listingsDraftedCount = listingIds.length;
        result.listingsDraftedIds = listingIds;
      }
    }

    return json({ ok: true, ...result }, 200);
  } catch (error) {
    const message =
      error && typeof error === "object" && "message" in error ? String((error as any).message) : "Unexpected error";
    console.error("enforce-dealer-entitlements error:", error);
    return json({ ok: false, error: message }, 400);
  }
});
