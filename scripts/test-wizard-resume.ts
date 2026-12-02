/**
 * Where a restored listing draft reopens (create-listing/wizardResume.ts):
 * `npx tsx scripts/test-wizard-resume.ts`. Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import {
  computeResumeStep,
  createEmptyListingData,
  DERIVED_STEP_KEYS,
  hasAnyUserInput,
  hasUnsavedStepInput,
  isWizardStepComplete,
  resumeStepForRestore,
  storedFurthestStep,
} from "../src/components/buyauto/create-listing/wizardResume";
import { joinModelAndVariant, vehicleStepTitleFields } from "../src/components/buyauto/create-listing/step1/vehicleTitle";
import {
  isDraftNewerThanRow,
  restoredListingPatch,
  toWizardPatchFromListing,
} from "../src/components/buyauto/create-listing/listingRowPatch";
import { cleanPurchasePriceChf } from "../src/components/buyauto/create-listing/step2/directPurchaseFinancingSchema";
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

// Progress-bar forward jumps: the open step's snapshot against its snapshot
// from when the seller first touched the step. A change on screen blocks.
const step3Before = {
  price_plan: "extended",
  plan_choice_v2: true,
  premium: false,
  donation_enabled: true,
  donation_choice_v2: true,
  donation_amount_chf: 1,
  price_paid_chf: 51,
} as Partial<ListingData>;
assert.equal(hasUnsavedStepInput({ ...step3Before }, step3Before), false);
assert.equal(hasUnsavedStepInput({ ...step3Before, price_plan: "unlimited" }, step3Before), true); // plan card click
assert.equal(hasUnsavedStepInput({ ...step3Before, donation_enabled: false, donation_amount_chf: 0 }, step3Before), true); // switch
assert.equal(hasUnsavedStepInput({ ...step3Before, premium: true }, step3Before), true);
// A key that only one side has counts too.
assert.equal(hasUnsavedStepInput({ price_plan: "extended" } as never, { price_plan: "extended", premium: true } as never), true);
// Empty, null and missing count as the same, numbers also as text.
const step1Before = { vin: "", variant_id: "", title_suffix: "", km: "48000", year: 2020, provider_make: null, location: "Zürich" } as never;
assert.equal(
  hasUnsavedStepInput({ vin: null, variant_id: undefined, title_suffix: null, km: 48000, year: "2020", location: "Zürich" } as never, step1Before),
  false
);
assert.equal(hasUnsavedStepInput({ ...(step1Before as object), location: "Bern" } as never, step1Before), true);
// Brand, model and title can change while the catalogs load; their sources still count.
const named = { make_id: "m-audi", model_id: "m-a4", brand: "Audi", model: "A4", title: "Audi A4" } as never;
assert.equal(hasUnsavedStepInput({ ...(named as object), title: "Audi A4 40 TDI" } as never, named, DERIVED_STEP_KEYS), false);
assert.equal(hasUnsavedStepInput({ ...(named as object), title: "Audi A4 40 TDI" } as never, named), true);
assert.equal(hasUnsavedStepInput({ ...(named as object), model_id: "m-a6" } as never, named, DERIVED_STEP_KEYS), true);
// Nested offers compare by value, not by key order or empty fields.
const offer = { enabled: true, lessor_name: "Bank", interest_rate_pct: 3.9, km_options: [10000] };
assert.equal(
  hasUnsavedStepInput({ leasing_offer: { km_options: [10000], interest_rate_pct: 3.9, lessor_name: "Bank", enabled: true, vollkasko: null } } as never, { leasing_offer: offer } as never),
  false
);
assert.equal(hasUnsavedStepInput({ leasing_offer: { ...offer, interest_rate_pct: 4.1 } } as never, { leasing_offer: offer } as never), true);
assert.equal(hasUnsavedStepInput({}, {}), false);

// Step 2's Kaufpreis as the sync, the draft snapshot and «Weiter» save it: the
// form shows 0 for an empty field, the data holds no price.
for (const empty of [0, undefined, null, "", Number.NaN, -100]) {
  assert.equal(cleanPurchasePriceChf(empty), undefined, String(empty));
}
assert.equal(cleanPurchasePriceChf(24990.4), 24990);
assert.equal(cleanPurchasePriceChf("25000"), 25000);

// Step 1's brand, model and title, the same for «Weiter» and the draft snapshot.
const makes = [{ id: "m-audi", name: "Audi" }];
const models = [
  { id: "m-a4", name: "A4" },
  { id: "m-a6", name: "A6" },
];
const variants = [{ id: "v-40", name: "40 TDI" }];
const decoded: Draft = { provider_model_id: "m-a4", variant_text: "A4 40 TDI quattro" };
const titleOf = (values: Parameters<typeof vehicleStepTitleFields>[0]["values"], data: Draft = decoded) =>
  vehicleStepTitleFields({ values, makes, models, variants, data }).title;
// A catalog variant wins.
assert.equal(titleOf({ make_id: "m-audi", model_id: "m-a4", variant_id: "v-40" }), "Audi A4 40 TDI");
// Otherwise the decoded trim, without a leading repeat of the model.
assert.equal(titleOf({ make_id: "m-audi", model_id: "m-a4" }), "Audi A4 40 TDI quattro");
// A corrected model drops the decoded trim.
assert.equal(titleOf({ make_id: "m-audi", model_id: "m-a6" }), "Audi A6");
// The suffix is sanitized and joined with " | ".
const withSuffix = vehicleStepTitleFields({
  values: { make_id: "m-audi", model_id: "m-a6", title_suffix: "  Frisch ab MFK | " },
  makes,
  models,
  variants,
  data: {},
});
assert.deepEqual([withSuffix.titleSuffix, withSuffix.title], ["Frisch ab MFK", "Audi A6 | Frisch ab MFK"]);
// Catalogs not loaded (yet): the names already in the data.
assert.deepEqual(
  vehicleStepTitleFields({ values: { make_id: "m-audi", model_id: "m-a4" }, makes: [], models: [], variants: [], data: { brand: "Audi", model: "A4" } }),
  { makeName: "Audi", modelName: "A4", titleSuffix: "", title: "Audi A4" }
);
// No names at all: the stored title, which already holds its suffix.
assert.equal(
  vehicleStepTitleFields({ values: { title_suffix: "MFK" }, makes: [], models: [], variants: [], data: { title: "Audi A4 | MFK" } }).title,
  "Audi A4 | MFK"
);
assert.equal(joinModelAndVariant("AMG G 63", "G 63 4MATIC"), "AMG G 63 4MATIC");

// A draft restored with its listing row: the row holds the last «Weiter», the
// draft is autosaved after every change.
assert.equal(isDraftNewerThanRow("2026-03-01T10:05:00.000Z", "2026-03-01T10:00:00.000Z"), true);
assert.equal(isDraftNewerThanRow("2026-03-01T10:00:00.000Z", "2026-03-01T10:00:00.000Z"), false);
assert.equal(isDraftNewerThanRow("2026-03-01T09:00:00.000Z", "2026-03-01T10:00:00.000Z"), false);
for (const [a, b] of [[undefined, "2026-03-01T10:00:00.000Z"], ["2026-03-01T10:05:00.000Z", null], ["not a date", "2026-03-01T10:00:00.000Z"]]) {
  assert.equal(isDraftNewerThanRow(a, b), false, `${a} vs ${b}`);
}
const rowTakeover = { enabled: true, price_per_month_chf: 450, remaining_months: 24, deposit_chf: 0, pickup_canton_code: "ZH" };
const row = {
  id: "row-1",
  status: "pending",
  payment_status: "paid",
  deal_type: "direct_purchase",
  financing_type: "cash",
  leasing_offer: { enabled: false, lease_takeover_offer: rowTakeover },
  brand: "Audi",
  model: "A4",
  mileage_km: 47000,
  purchase_price_chf: null,
  price_per_month_chf: 450,
  remaining_months: 24,
  price_plan: "standard",
  images: [] as string[],
  updated_at: "2026-03-01T10:00:00.000Z",
};
// The seller's later work, autosaved without «Weiter»: takeover off and a
// Kaufpreis, another plan, two photos, km corrected.
const draftWork: Draft = {
  id: "row-1",
  status: "draft",
  payment_status: null,
  deal_type: "direct_purchase",
  financing_type: "cash",
  leasing_offer: null,
  brand: "Audi",
  model: "A4",
  km: 48000,
  purchase_price_chf: 25000,
  price_per_month_chf: undefined,
  price_plan: "extended",
  plan_choice_v2: true,
  premium: false,
  images: ["https://img.test/p1.jpg", "https://img.test/p2.jpg"],
  furthest_step: 5,
};
const restoreWith = (draftUpdatedAt: unknown, listing: Record<string, unknown> = row, draft: Draft = draftWork) => {
  const prev = { ...createEmptyListingData(), ...draft } as ListingData;
  return { ...prev, ...restoredListingPatch({ draft, draftUpdatedAt, listing, prev }) } as Draft;
};
// Saved drafts are JSON: the monthly price the Direktkauf cleared is simply missing.
const savedDraft = JSON.parse(JSON.stringify(draftWork)) as Draft;
assert.equal("price_per_month_chf" in savedDraft, false);
const newer = restoreWith("2026-03-01T10:05:00.000Z", row, savedDraft);
assert.deepEqual(newer.images, draftWork.images);
assert.equal(newer.km, 48000);
assert.equal(newer.purchase_price_chf, 25000);
assert.equal(newer.leasing_offer, null);
assert.equal(newer.price_per_month_chf, undefined); // stays cleared, not the row's 450
assert.equal(newer.price_plan, "extended");
// A key the wizard doesn't start with says nothing when missing: the row's value stays.
assert.equal(restoreWith("2026-03-01T10:05:00.000Z", { ...row, title: "Audi A4 | MFK" }, savedDraft).title, "Audi A4 | MFK");
// The row's own state always comes from the row.
assert.deepEqual([newer.id, newer.status, newer.payment_status, newer.original_price_plan], ["row-1", "pending", "paid", "standard"]);
// An older draft, or one without a usable date, gives way to the row as before.
for (const stamp of ["2026-03-01T09:55:00.000Z", undefined]) {
  const older = restoreWith(stamp);
  assert.deepEqual(older.images, []);
  assert.equal(older.km, 47000);
  assert.equal(older.price_plan, "standard");
  assert.deepEqual(older.leasing_offer, row.leasing_offer);
  assert.deepEqual(older, { ...createEmptyListingData(), ...draftWork, ...toWizardPatchFromListing(row, { ...createEmptyListingData(), ...draftWork } as ListingData) });
}
// What the row patch derives stays: a Rechner listing without a donation choice keeps its free path.
const rechner = restoreWith("2026-03-01T10:05:00.000Z", { ...row, created_via: "rechner", payment_status: null }, { ...draftWork, donation_enabled: true, donation_choice_v2: undefined });
assert.deepEqual([rechner.created_via, rechner.donation_enabled, rechner.donation_choice_v2], ["rechner", false, true]);

console.log("test-wizard-resume: all checks passed");
