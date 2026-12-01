/**
 * Where a restored listing draft reopens (create-listing/wizardResume.ts):
 * `npx tsx scripts/test-wizard-resume.ts`. Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import {
  computeResumeStep,
  createEmptyListingData,
  hasAnyUserInput,
  hasUnsavedStepInput,
  isWizardStepComplete,
  resumeStepForRestore,
  storedFurthestStep,
} from "../src/components/buyauto/create-listing/wizardResume";
import type { ListingData } from "../src/lib/buyauto/types";

type Draft = Partial<ListingData> & { [key: string]: unknown };

const PRIVATE = { isGarage: false };
const GARAGE = { isGarage: true };

/** A private seller's draft with every step done, as the wizard stores it after Step 4. */
const complete: Draft = {
  ...createEmptyListingData(),
  // Step 1
  make_id: "make-1",
  model_id: "model-1",
  variant_id: "",
  brand: "VW",
  model: "Golf",
  title: "VW Golf",
  year: 2020,
  km: 48000,
  fuel: "Benzin",
  gearbox: "Automatik",
  body: "Limousine",
  location: "Zürich",
  canton_code: "ZH",
  power_hp: 150,
  drivetrain: "Front",
  first_registration: "2020-03",
  description: "",
  // Step 2
  deal_type: "direct_purchase",
  financing_type: "cash",
  purchase_price_chf: 21500,
  leasing_offer: null,
  // Step 3
  price_plan: "extended",
  plan_choice_v2: true,
  premium: false,
  donation_enabled: true,
  donation_choice_v2: true,
  donation_amount_chf: 1,
  // Step 4
  images: ["blob:https://www.buyauto.ch/2b0c", "https://example.test/storage/photo-2.jpg"],
  cover_image_index: 0,
  furthest_step: 5,
};

const resume = (draft: Draft | ListingData, options = PRIVATE) => computeResumeStep(draft, options);
const without = (draft: Draft, ...keys: string[]) => {
  const copy: Draft = { ...draft };
  for (const key of keys) delete copy[key];
  return copy;
};

// A complete draft opens at Step 5 (publish).
assert.equal(resume(complete), 5);

// Missing photos: the photo step.
assert.equal(resume({ ...complete, images: [] }), 4);
assert.equal(resume(without(complete, "images")), 4);
// Photos left in another browser (rehydrate dropped them): the photo step, even with photos left.
assert.equal(resumeStepForRestore(complete, { isGarage: false, lostPhotos: 1 }), 4);
assert.equal(resumeStepForRestore({ ...complete, images: [] }, { isGarage: false, lostPhotos: 2 }), 4);
assert.equal(resumeStepForRestore(complete, { isGarage: false, lostPhotos: 0 }), 5);
// …but an earlier step that fails still wins.
assert.equal(resumeStepForRestore({ ...complete, purchase_price_chf: null }, { isGarage: false, lostPhotos: 1 }), 2);

// Missing Step 2 data: Step 2.
assert.equal(resume({ ...complete, purchase_price_chf: null }), 2);
assert.equal(resume({ ...complete, purchase_price_chf: 0 }), 2);
assert.equal(resume(without(complete, "purchase_price_chf")), 2);
// A Leasingübernahme offer instead of a price: complete when its rate, months and deposit are there.
const takeover = {
  enabled: false,
  interest_rate_pct: 0,
  down_payment_pct: 0,
  no_down_payment: false,
  min_term_months: 0,
  max_term_months: 0,
  lease_takeover_offer: { enabled: true, price_per_month_chf: 450, remaining_months: 18, deposit_chf: 2000, remaining_km: 30000 },
};
assert.equal(resume({ ...complete, purchase_price_chf: null, leasing_offer: takeover as never }), 5);
assert.equal(
  resume({
    ...complete,
    purchase_price_chf: null,
    leasing_offer: { ...takeover, lease_takeover_offer: { ...takeover.lease_takeover_offer, price_per_month_chf: 0 } } as never,
  }),
  2
);
// A half-typed garage leasing offer: Step 2 for a garage. For a private seller the form drops the
// leasing offer (garages only), so only the price counts.
const halfLeasing = { ...complete, financing_type: "leasing" as const, leasing_offer: { enabled: true, lessor_name: "Bank" } as never };
assert.equal(resume({ ...halfLeasing, plan_choice_v2: undefined }, GARAGE), 2);
assert.equal(resume(halfLeasing, PRIVATE), 5);
// An existing Leasingübernahme listing (legacy form).
const legacy: Draft = {
  ...complete,
  id: "listing-1",
  deal_type: "lease_takeover",
  financing_type: null,
  purchase_price_chf: null,
  price_per_month_chf: 520,
  remaining_months: 14,
  deposit_chf: 1500,
};
assert.equal(resume(legacy), 5);
assert.equal(resume({ ...legacy, price_per_month_chf: 0 }), 2);

// Step 1: the schema, plus what its submit adds.
assert.equal(resume({ ...complete, power_hp: null }), 1);
assert.equal(resume({ ...complete, canton_code: "" }), 1);
assert.equal(resume({ ...complete, fuel: "Gas" }), 1);
assert.equal(resume({ ...complete, location: "   " }), 1);
assert.equal(resume({ ...complete, vin: "TOO-SHORT" }), 1);
assert.equal(resume({ ...complete, brand: "" }), 1);
assert.equal(resume(without(complete, "title")), 1);

// Step 3: a plan Step 5 can publish, chosen in Step 3.
assert.equal(resume(without(complete, "plan_choice_v2")), 3);
assert.equal(resume({ ...complete, price_plan: "free30" as never }), 3);
assert.equal(resume({ ...complete, price_plan: "standard", plan_choice_v2: true }), 5);

// Garages skip Step 3: no plan choice needed, and a stored step 3 means the next garage step.
const garageDraft = without({ ...complete, financing_type: "cash" }, "plan_choice_v2", "donation_choice_v2");
assert.equal(resume(garageDraft, GARAGE), 5);
assert.equal(resume({ ...garageDraft, images: [] }, GARAGE), 4);
assert.equal(resume({ ...garageDraft, furthest_step: 3 }, GARAGE), 4);
assert.equal(resume({ ...garageDraft, furthest_step: 2 }, GARAGE), 2);
assert.equal(resume({ ...garageDraft, purchase_price_chf: null }, GARAGE), 2);
assert.equal(isWizardStepComplete(3, garageDraft, GARAGE), true);
assert.equal(isWizardStepComplete(3, garageDraft, PRIVATE), false);

// The stored step: never further than the seller got; the first failing step before it wins.
assert.equal(resume({ ...complete, furthest_step: 2 }), 2);
assert.equal(resume({ ...complete, furthest_step: 4 }), 4);
assert.equal(resume({ ...complete, furthest_step: 4, power_hp: null }), 1);
assert.equal(resume({ ...complete, furthest_step: 1 }), 1);

// Drafts saved before the step was stored: derived from the checks alone.
const legacyDraft = without(complete, "furthest_step");
assert.equal(storedFurthestStep(legacyDraft), null);
assert.equal(resume(legacyDraft), 5);
assert.equal(resume({ ...legacyDraft, images: [] }), 4);
assert.equal(resume(without({ ...legacyDraft, images: [] }, "plan_choice_v2")), 3);
assert.equal(resume({ ...legacyDraft, purchase_price_chf: null }), 2);
assert.equal(resume({ ...legacyDraft, model_id: "" }), 1);
for (const bad of [0, 6, 2.5, "5", null]) {
  assert.equal(storedFurthestStep({ ...complete, furthest_step: bad as never }), null, String(bad));
  assert.equal(resume({ ...complete, furthest_step: bad as never }), 5, String(bad));
}

// A fresh wizard starts at Step 1, and the stored step alone is no input.
assert.equal(resume(createEmptyListingData()), 1);
assert.equal(resume({ ...createEmptyListingData(), furthest_step: 3 }), 1);
assert.equal(hasAnyUserInput(createEmptyListingData()), false);
assert.equal(hasAnyUserInput({ ...createEmptyListingData(), furthest_step: 4 }), false);
assert.equal(hasAnyUserInput(complete as ListingData), true);

// Progress-bar forward jumps: input on screen that isn't saved yet blocks them.
const step3Snapshot = {
  price_plan: "extended",
  plan_choice_v2: true,
  premium: false,
  donation_enabled: true,
  donation_choice_v2: true,
  donation_amount_chf: 1,
  price_paid_chf: 51,
} as Partial<ListingData>;
const saved = { ...complete, price_paid_chf: 51 } as Partial<ListingData>;
assert.equal(hasUnsavedStepInput(step3Snapshot, saved), false);
assert.equal(hasUnsavedStepInput({ ...step3Snapshot, price_plan: "unlimited" }, saved), true); // plan card click
assert.equal(hasUnsavedStepInput({ ...step3Snapshot, donation_enabled: false, donation_amount_chf: 0 }, saved), true); // switch
assert.equal(hasUnsavedStepInput({ ...step3Snapshot, premium: true }, saved), true);
// Step 1's snapshot holds form values: empty, null and missing count as the same, numbers also as text.
const step1Snapshot = { vin: "", variant_id: "", title_suffix: "", km: "48000", year: 2020, provider_make: null, location: "Zürich" } as never;
assert.equal(hasUnsavedStepInput(step1Snapshot, { ...complete, vin: null, variant_id: null, title_suffix: null } as never), false);
assert.equal(hasUnsavedStepInput({ ...(step1Snapshot as object), location: "Bern" } as never, complete), true);
// Nested offers compare by value, not by key order or empty fields.
const offer = { enabled: true, lessor_name: "Bank", interest_rate_pct: 3.9, km_options: [10000] };
assert.equal(
  hasUnsavedStepInput({ leasing_offer: { km_options: [10000], interest_rate_pct: 3.9, lessor_name: "Bank", enabled: true, vollkasko: null } } as never, { leasing_offer: offer } as never),
  false
);
assert.equal(hasUnsavedStepInput({ leasing_offer: { ...offer, interest_rate_pct: 4.1 } } as never, { leasing_offer: offer } as never), true);
assert.equal(hasUnsavedStepInput({}, complete), false);

console.log("test-wizard-resume: all checks passed");
