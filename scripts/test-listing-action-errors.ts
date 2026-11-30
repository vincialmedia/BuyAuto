/**
 * Checks for the dashboard's reactivate messages: `npx tsx scripts/test-listing-action-errors.ts`.
 * Exits non-zero on the first failed assertion.
 *
 * The inputs are the errors supabase-js returns when unpause_listing or
 * mark_listing_available is refused (a PostgrestError object, not an Error).
 */
import assert from "node:assert/strict";
import {
  REACTIVATE_GENERIC_MESSAGE,
  REACTIVATE_LIMIT_MESSAGE,
  REACTIVATE_NO_PLAN_MESSAGE,
  reactivateListingErrorMessage,
} from "../src/lib/buyauto/listingActionErrors";

const postgrest = (message: string) => ({ message, code: "P0001", details: null, hint: null });

assert.equal(reactivateListingErrorMessage(postgrest("Garage listing limit reached")), REACTIVATE_LIMIT_MESSAGE);
assert.equal(reactivateListingErrorMessage(postgrest("Garage has no active plan")), REACTIVATE_NO_PLAN_MESSAGE);
assert.equal(reactivateListingErrorMessage(new Error("Garage listing limit reached")), REACTIVATE_LIMIT_MESSAGE);
assert.equal(reactivateListingErrorMessage("Garage has no active plan"), REACTIVATE_NO_PLAN_MESSAGE);

// Everything else keeps the generic message.
assert.equal(reactivateListingErrorMessage(postgrest("listing is not paused")), REACTIVATE_GENERIC_MESSAGE);
assert.equal(reactivateListingErrorMessage(postgrest("listing_status_change_not_allowed")), REACTIVATE_GENERIC_MESSAGE);
assert.equal(reactivateListingErrorMessage(postgrest("Not authorized")), REACTIVATE_GENERIC_MESSAGE);
assert.equal(reactivateListingErrorMessage(null), REACTIVATE_GENERIC_MESSAGE);
assert.equal(reactivateListingErrorMessage(undefined), REACTIVATE_GENERIC_MESSAGE);
assert.equal(reactivateListingErrorMessage({ message: 42 }), REACTIVATE_GENERIC_MESSAGE);

// Copy rules: du-form, Swiss "ss".
for (const message of [REACTIVATE_LIMIT_MESSAGE, REACTIVATE_NO_PLAN_MESSAGE]) {
  assert.ok(!message.includes("ß"), message);
  assert.ok(!/\bSie\b|\bIhr\b/.test(message), message);
}

console.log("All listing-action-error checks passed.");
