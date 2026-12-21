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
import { cleanPurchasePriceChf } from "../src/components/buyauto/create-listing/step2/directPurchaseFinancingSchema";
import {
  changesSellerFields,
  listingRowFields,
  listingRowVersion,
  planChangesThroughPayment,
  restoredFromDraftAndRow,
  rowAlignment,
  rowAlignmentAfterSave,
  rowOwnState,
  toWizardPatchFromListing,
  withRowOwnState,
} from "../src/components/buyauto/create-listing/listingRowPatch";
import { isKnownDraftVersion, rememberDraftVersion } from "../src/services/listingDraftVersions";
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

// A draft restored with its listing row. The row holds the last «Weiter»; the
// draft knows the row version it was saved against.
const row = {
  id: "row-1",
  status: "draft",
  payment_status: null,
  deal_type: "direct_purchase",
  financing_type: "cash",
  leasing_offer: { enabled: false, lease_takeover_offer: { enabled: true, price_per_month_chf: 450, remaining_months: 24 } },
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
const v1 = listingRowVersion(row);
// The version follows the seller fields only, not status, payment or timestamps.
assert.equal(listingRowVersion({ ...row }), v1);
assert.equal(listingRowVersion({ ...row, status: "archived", payment_status: "paid", updated_at: "2026-04-01T00:00:00.000Z" }), v1);
for (const change of [{ mileage_km: 48000 }, { images: ["https://img.test/a.jpg"] }, { price_plan: "extended" }, { description: "Neu" }]) {
  assert.notEqual(listingRowVersion({ ...row, ...change }), v1, JSON.stringify(change));
}
// The seller's later work, autosaved without «Weiter»: takeover off with a
// Kaufpreis, another plan, two photos, km corrected. Saved as JSON.
const work = JSON.parse(
  JSON.stringify({
    ...createEmptyListingData(),
    id: "row-1",
    status: "draft",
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
    images: ["https://img.test/p1.jpg", "https://img.test/p2.jpg"],
    furthest_step: 5,
    listing_row_version: v1,
  })
) as Draft;
const restoreWith = (draft: Draft, listing: Record<string, unknown> = row) => {
  const prev = { ...createEmptyListingData(), ...draft } as ListingData;
  return { ...prev, ...restoredFromDraftAndRow({ draft, listing, prev }) } as Draft;
};
// The row is still the version the draft was saved against: the draft's work comes back.
const current = restoreWith(work);
assert.deepEqual(current.images, work.images);
assert.deepEqual([current.km, current.purchase_price_chf, current.leasing_offer, current.price_plan], [48000, 25000, null, "extended"]);
assert.equal(current.price_per_month_chf, undefined); // cleared in the draft, not the row's 450
assert.deepEqual([current.id, current.status, current.original_price_plan, current.listing_row_version], ["row-1", "draft", "standard", v1]);
// Lifecycle updates (archive sweep, payment state) don't change the version.
assert.deepEqual(restoreWith(work, { ...row, status: "archived", updated_at: "2026-04-01T00:00:00.000Z" }).images, work.images);
assert.equal(restoreWith(work, { ...row, payment_status: "paid" }).payment_status, "paid");
// The row's payment as it is, NULL included: a draft saved while the listing
// was paid doesn't keep 'paid' once the listing was refunded and set back to draft.
const savedWhilePaid = { ...work, status: "published", payment_status: "paid" } as Draft;
assert.deepEqual(
  [restoreWith(savedWhilePaid).status, restoreWith(savedWhilePaid).payment_status],
  ["draft", null]
);
// Only a row read without the column leaves the wizard's.
const withoutKeys = (record: Record<string, unknown>, ...keys: string[]) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
const rowWithoutPayment = withoutKeys(row, "payment_status");
assert.equal(toWizardPatchFromListing(rowWithoutPayment, { ...createEmptyListingData(), payment_status: "paid" } as ListingData).payment_status, "paid");
assert.equal(toWizardPatchFromListing(row, { ...createEmptyListingData(), payment_status: "paid" } as ListingData).payment_status, null);
// Anyone changed the row since (another device's «Weiter», «Bearbeiten», an admin): the row wins, as before.
const edited = { ...row, description: "Telefonnummer entfernt", mileage_km: 47500 };
const stale = restoreWith(work, edited);
assert.deepEqual([stale.km, stale.description, stale.price_plan], [47500, "Telefonnummer entfernt", "standard"]);
assert.deepEqual(stale.images, []);
assert.equal(stale.listing_row_version, listingRowVersion(edited));
assert.deepEqual(stale, restoreWith({ ...work, listing_row_version: "other" }, edited));
// Drafts saved before the version existed: the row wins, as before.
const undated = restoreWith({ ...work, listing_row_version: undefined });
assert.deepEqual([undated.km, undated.price_plan, undated.images], [47000, "standard", []]);
const prevUndated = { ...createEmptyListingData(), ...work, listing_row_version: undefined } as ListingData;
assert.deepEqual(undated, { ...prevUndated, ...toWizardPatchFromListing(row, prevUndated), ...rowAlignment(row) });
// Step 1's «Weiter» on the row: row and draft both written with km 48000 and the new version.
const rowAfterStep1 = { ...row, mileage_km: 48000 };
const step1Draft = { ...work, km: 48000, listing_row_version: listingRowVersion(rowAfterStep1) } as Draft;
assert.equal(restoreWith(step1Draft, rowAfterStep1).km, 48000);
// What the row patch derives stays: a Rechner listing without a donation choice keeps its free path.
const rechnerRow = { ...row, created_via: "rechner" };
const rechner = restoreWith({ ...work, donation_enabled: true, listing_row_version: listingRowVersion(rechnerRow) }, rechnerRow);
assert.deepEqual([rechner.created_via, rechner.donation_enabled, rechner.donation_choice_v2], ["rechner", false, true]);
// The restore records the row's fields with its version.
assert.deepEqual(current.listing_row_fields, listingRowFields(row));
assert.deepEqual(rowAlignment(row), { listing_row_version: v1, listing_row_fields: listingRowFields(row) });

// A save that writes some columns gets the whole row back. It takes the new
// version only when the others are as this tab knew them.
const known = rowAlignment(row) as Draft;
const afterPlan = { ...row, price_plan: "extended" };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: afterPlan, payload: { id: "row-1", price_plan: "extended" } }), rowAlignment(afterPlan));
// Another device changed km meanwhile: keep the old version, so a restore lets the row win.
const otherDevice = { ...afterPlan, mileage_km: 48000 };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: otherDevice, payload: { id: "row-1", price_plan: "extended" } }), known);
// ...unless this save wrote km itself (Step 1 writes mileage_km).
assert.deepEqual(rowAlignmentAfterSave({ known, saved: otherDevice, payload: { id: "row-1", price_plan: "extended", mileage_km: 48000 } }), rowAlignment(otherDevice));
// The first plan saved on a row records the plan choice with it.
const noPlan = { ...row, price_plan: null };
assert.deepEqual(rowAlignmentAfterSave({ known: rowAlignment(noPlan) as Draft, saved: afterPlan, payload: { id: "row-1", price_plan: "extended" } }), rowAlignment(afterPlan));
// A key sent as null is written: clearing a field is this tab's own change.
const cleared = { ...row, remaining_months: null };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: cleared, payload: { id: "row-1", remaining_months: null } }), rowAlignment(cleared));
// No earlier alignment (the row was just created): take it.
assert.deepEqual(rowAlignmentAfterSave({ known: {}, saved: otherDevice, payload: { id: "row-1" } }), rowAlignment(otherDevice));
// An insert (no id) is a new row with only this tab's work, even when the tab
// still knew the fields of an earlier row that is gone.
assert.deepEqual(rowAlignmentAfterSave({ known, saved: { ...otherDevice, id: "row-2" }, payload: { price_plan: "extended" } }), rowAlignment({ ...otherDevice, id: "row-2" }));
// A key left undefined isn't sent, so it isn't written: another device's description stays a change.
const otherDescription = { ...afterPlan, description: "Von einem anderen Gerät" };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: otherDescription, payload: { id: "row-1", price_plan: "extended", description: undefined } }), known);
assert.deepEqual(rowAlignmentAfterSave({ known, saved: otherDescription, payload: { id: "row-1", price_plan: "extended", description: "Von einem anderen Gerät" } }), rowAlignment(otherDescription));
// The contract-end trigger dates the contract again in a save that changes the months or the offer.
const datedRow = { ...row, contract_end_date: "2028-12-01" };
const knownDated = rowAlignment(datedRow) as Draft;
const redated = { ...datedRow, remaining_months: 18, contract_end_date: "2028-06-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownDated, saved: redated, payload: { id: "row-1", remaining_months: 18 } }), rowAlignment(redated));
const offer18 = { enabled: false, lease_takeover_offer: { enabled: true, price_per_month_chf: 450, remaining_months: 18 } };
const offerRedated = { ...datedRow, leasing_offer: offer18, contract_end_date: "2028-06-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownDated, saved: offerRedated, payload: { id: "row-1", leasing_offer: offer18 } }), rowAlignment(offerRedated));
// A set contract end that moved in a save that changed no months came from elsewhere.
const redatedElsewhere = { ...datedRow, price_plan: "extended", contract_end_date: "2028-06-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownDated, saved: redatedElsewhere, payload: { id: "row-1", price_plan: "extended" } }), knownDated);
// Months or an offer written as this tab knew them move no date either: a
// Leasingübernahme's Step 1 and Step 4 send the leasing_offer: null its row
// already holds, while another device picked another day.
const takeoverRow = { ...datedRow, deal_type: "lease_takeover", financing_type: null, leasing_offer: null, price_per_month_chf: 450 };
const knownTakeover = rowAlignment(takeoverRow) as Draft;
const photos = ["https://img.test/p3.jpg"];
const dayElsewhere = { ...takeoverRow, images: photos, contract_end_date: "2028-12-20" };
const step4Payload = { id: "row-1", images: photos, cover_image_index: 0, deal_type: "lease_takeover", financing_type: null, leasing_offer: null, purchase_price_chf: null };
assert.deepEqual(rowAlignmentAfterSave({ known: knownTakeover, saved: dayElsewhere, payload: step4Payload }), knownTakeover);
assert.deepEqual(rowAlignmentAfterSave({ known: knownTakeover, saved: { ...takeoverRow, images: photos }, payload: step4Payload }), rowAlignment({ ...takeoverRow, images: photos }));
assert.deepEqual(rowAlignmentAfterSave({ known: knownDated, saved: { ...datedRow, contract_end_date: "2028-12-20" }, payload: { id: "row-1", remaining_months: 24 } }), knownDated);
// Another device saved other months since, and this tab's save sends the
// months it knew: the trigger dates the contract again, to the 1st of the
// month of the save (Zurich) plus the months. That date is the save's own.
const knownLastMonth = rowAlignment({ ...row, contract_end_date: "2028-11-01" }) as Draft;
const ownRedate = { ...row, price_per_month_chf: 470, contract_end_date: "2028-12-01" };
const monthsPayload = { id: "row-1", remaining_months: 24, price_per_month_chf: 470 };
const inDecember = new Date("2026-12-02T10:00:00Z");
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: ownRedate, payload: monthsPayload, now: inDecember }), rowAlignment(ownRedate));
// Not a date this save set: another month's anchor, a picked day, a save that sends no months.
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: ownRedate, payload: monthsPayload, now: new Date("2026-11-20T10:00:00Z") }), knownLastMonth);
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: { ...ownRedate, contract_end_date: "2028-12-20" }, payload: monthsPayload, now: inDecember }), knownLastMonth);
const planElsewhereDated = { ...row, price_plan: "extended", contract_end_date: "2028-12-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: planElsewhereDated, payload: { id: "row-1", price_plan: "extended" }, now: inDecember }), knownLastMonth);
// The month is Zurich's (00:30 on 1 December there), with an hour's slack for the clocks.
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: ownRedate, payload: monthsPayload, now: new Date("2026-11-30T23:30:00Z") }), rowAlignment(ownRedate));
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: ownRedate, payload: monthsPayload, now: new Date("2026-11-30T22:30:00Z") }), rowAlignment(ownRedate));
assert.deepEqual(rowAlignmentAfterSave({ known: knownLastMonth, saved: ownRedate, payload: monthsPayload, now: new Date("2026-11-30T21:00:00Z") }), knownLastMonth);
// The slack goes back too: a save the database ran just before the turn of
// the month, its reply handled just after (or a clock running ahead).
const knownOctober = rowAlignment({ ...row, contract_end_date: "2028-10-01" }) as Draft;
const novemberRedate = { ...ownRedate, contract_end_date: "2028-11-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownOctober, saved: novemberRedate, payload: monthsPayload, now: new Date("2026-11-30T23:00:01Z") }), rowAlignment(novemberRedate));
assert.deepEqual(rowAlignmentAfterSave({ known: knownOctober, saved: novemberRedate, payload: monthsPayload, now: new Date("2026-12-01T01:00:00Z") }), knownOctober);
// Back by an hour, not more: 00:59 in Zurich still reaches November, 01:00:01 doesn't.
assert.deepEqual(rowAlignmentAfterSave({ known: knownOctober, saved: novemberRedate, payload: monthsPayload, now: new Date("2026-11-30T23:59:00Z") }), rowAlignment(novemberRedate));
assert.deepEqual(rowAlignmentAfterSave({ known: knownOctober, saved: novemberRedate, payload: monthsPayload, now: new Date("2026-12-01T00:00:01Z") }), knownOctober);
// More than 1200 months date the contract 1200 months on, as the trigger does.
const knownLong = rowAlignment({ ...row, remaining_months: 1500, contract_end_date: "2126-11-01" }) as Draft;
const longRedate = { ...ownRedate, remaining_months: 1500, contract_end_date: "2126-12-01" };
const longPayload = { ...monthsPayload, remaining_months: 1500 };
assert.deepEqual(rowAlignmentAfterSave({ known: knownLong, saved: longRedate, payload: longPayload, now: inDecember }), rowAlignment(longRedate));
assert.deepEqual(rowAlignmentAfterSave({ known: knownLong, saved: { ...longRedate, contract_end_date: "2151-12-01" }, payload: longPayload, now: inDecember }), knownLong);
// The months can come from the takeover offer (a Direktkauf's), as a number or as text.
const offerOnly = { ...row, remaining_months: null, leasing_offer: offer18 };
const knownOffer = rowAlignment({ ...offerOnly, contract_end_date: "2028-05-01" }) as Draft;
const offerOwnRedate = { ...offerOnly, contract_end_date: "2028-06-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownOffer, saved: offerOwnRedate, payload: { id: "row-1", leasing_offer: offer18 }, now: inDecember }), rowAlignment(offerOwnRedate));
const offerText = { ...offer18, lease_takeover_offer: { ...offer18.lease_takeover_offer, remaining_months: "18" } };
const knownOfferText = rowAlignment({ ...offerOnly, leasing_offer: offerText, contract_end_date: "2028-05-01" }) as Draft;
const offerTextRedate = { ...offerOnly, leasing_offer: offerText, contract_end_date: "2028-06-01" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownOfferText, saved: offerTextRedate, payload: { id: "row-1", leasing_offer: offerText }, now: inDecember }), rowAlignment(offerTextRedate));
// A row with months but no contract end yet (an older row) gets one on any save.
const firstDated = { ...afterPlan, contract_end_date: "2028-03-01" };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: firstDated, payload: { id: "row-1", price_plan: "extended" } }), rowAlignment(firstDated));
// The catalog trigger fills an empty vehicle id on any save...
const filledIds = { ...afterPlan, make_id: "m-audi", model_id: "m-a4" };
assert.deepEqual(rowAlignmentAfterSave({ known, saved: filledIds, payload: { id: "row-1", price_plan: "extended" } }), rowAlignment(filledIds));
// ...and never overwrites a set one: a changed id came from elsewhere, even in a save that wrote the names.
const knownIds = rowAlignment({ ...row, make_id: "m-audi", model_id: "m-a4" }) as Draft;
const otherModel = { ...row, model: "A6", make_id: "m-audi", model_id: "m-a6" };
assert.deepEqual(rowAlignmentAfterSave({ known: knownIds, saved: otherModel, payload: { id: "row-1", brand: "Audi", model: "A6" } }), knownIds);
assert.deepEqual(rowAlignmentAfterSave({ known: knownIds, saved: otherModel, payload: { id: "row-1", brand: "Audi", model: "A6", model_id: "m-a6" } }), rowAlignment(otherModel));
assert.deepEqual(rowAlignmentAfterSave({ known: knownIds, saved: { ...row, brand: "BMW", make_id: "m-bmw", model_id: "m-a4" }, payload: { id: "row-1", brand: "BMW" } }), knownIds);
// It never fills variant_id: a variant picked on another device stays a change.
assert.deepEqual(rowAlignmentAfterSave({ known, saved: { ...afterPlan, variant_id: "v-40" }, payload: { id: "row-1", price_plan: "extended" } }), known);

// changesSellerFields: only keys the incoming data carries, empty and missing alike.
assert.equal(changesSellerFields({ km: 48000, description: "" }, { km: 48000, description: null } as never), false);
assert.equal(changesSellerFields({ km: 48000 }, { km: 47000 }), true);
assert.equal(changesSellerFields({ km: 48000, price_per_month_chf: 0 }, { km: 48000 }), false); // missing from the draft: no change
assert.equal(changesSellerFields({ title: "Audi A4" }, { title: "Audi A4 40 TDI" }, DERIVED_STEP_KEYS), false);
assert.equal(changesSellerFields({ furthest_step: 2 } as never, { furthest_step: 5 } as never), false);

// Known draft versions: a later run of the wizard restores nothing from a
// version this page saved or restored itself.
const savedHere = { id: "draft-1", updated_at: "2026-03-01T10:00:00.123+00:00" };
assert.equal(isKnownDraftVersion(savedHere), false);
rememberDraftVersion(savedHere);
assert.equal(isKnownDraftVersion(savedHere), true);
// A save from elsewhere is a new version; versions are per draft.
assert.equal(isKnownDraftVersion({ ...savedHere, updated_at: "2026-03-01T10:00:04.456+00:00" }), false);
assert.equal(isKnownDraftVersion({ ...savedHere, id: "draft-2" }), false);
// Without an id or a version there is nothing to remember.
rememberDraftVersion({ id: "draft-3", updated_at: "" });
assert.equal(isKnownDraftVersion({ id: "draft-3", updated_at: "" }), false);
rememberDraftVersion({ id: undefined as never, updated_at: "2026-03-01T10:00:00.123+00:00" });
assert.equal(isKnownDraftVersion({ id: undefined as never, updated_at: "2026-03-01T10:00:00.123+00:00" }), false);
// The newest 50 per draft stay known.
for (let i = 0; i < 60; i++) rememberDraftVersion({ id: "draft-4", updated_at: `v${i}` });
rememberDraftVersion({ id: "draft-4", updated_at: "v59" });
assert.deepEqual(
  ["v9", "v10", "v59"].map((v) => isKnownDraftVersion({ id: "draft-4", updated_at: v })),
  [false, true, true]
);

// A paid listing's plan changes only through the payment (a free plan's
// publish marks the listing paid too); every other state saves it with the steps.
assert.equal(planChangesThroughPayment({ payment_status: "paid" }), true);
for (const paymentStatus of [null, undefined, "requires_payment", "pending", "refunded", "failed"]) {
  assert.equal(planChangesThroughPayment({ payment_status: paymentStatus }), false, String(paymentStatus));
}
assert.equal(planChangesThroughPayment(null), false);
assert.equal(planChangesThroughPayment(undefined), false);

// «Bearbeiten», a tab return that keeps the unsaved work: the row's status
// and payment still come in, and nothing else.
const editPage = {
  ...createEmptyListingData(),
  ...toWizardPatchFromListing({ ...row, status: "published", payment_status: "paid", price_plan: "standard" }, createEmptyListingData()),
  ...rowAlignment({ ...row, status: "published", payment_status: "paid", price_plan: "standard" }),
  price_plan: "extended",
  km: 61000,
} as ListingData;
assert.deepEqual(rowOwnState({ ...row, status: "draft", payment_status: "paid", price_plan: "standard" }, editPage), {
  status: "draft",
  payment_status: "paid",
  original_price_plan: "standard",
});
assert.deepEqual(rowOwnState({ ...row, status: "archived", payment_status: "refunded" }, editPage), {
  status: "archived",
  payment_status: "refunded",
  original_price_plan: "standard",
});
// Refunded and set back to draft: the payment starts again from NULL, the page's 'paid' doesn't stay.
assert.deepEqual(rowOwnState({ ...row, status: "draft", payment_status: null }, editPage), {
  status: "draft",
  payment_status: null,
  original_price_plan: "standard",
});
// A row read without them leaves the page's.
assert.deepEqual(rowOwnState({ ...withoutKeys(row, "status", "payment_status"), price_plan: "standard" }, editPage), {
  status: "published",
  payment_status: "paid",
  original_price_plan: "standard",
});
// Paid since the page loaded (another tab or device): Step 5 compares with the
// plan the row was paid on, not the one the page loaded with.
const unpaidPage = {
  ...createEmptyListingData(),
  ...toWizardPatchFromListing({ ...row, price_plan: "standard" }, createEmptyListingData()),
  price_plan: "extended",
} as ListingData;
assert.equal((unpaidPage as Draft).original_price_plan, "standard");
assert.deepEqual(rowOwnState({ ...row, status: "pending", payment_status: "paid", price_plan: "extended" }, unpaidPage), {
  status: "pending",
  payment_status: "paid",
  original_price_plan: "extended",
});
// Still unpaid: the page's anchor stays (Step 5 doesn't compare plans then).
assert.deepEqual(rowOwnState({ ...row, payment_status: "requires_payment", price_plan: "extended" }, unpaidPage), {
  status: "draft",
  payment_status: "requires_payment",
  original_price_plan: "standard",
});
// Merged into the page: a new object only when something changed (no re-render on every tab return).
const paidAgain = withRowOwnState(editPage, { ...row, status: "published", payment_status: "paid", price_plan: "standard" });
assert.equal(paidAgain, editPage);
const setBack = withRowOwnState(editPage, { ...row, status: "draft", payment_status: null, price_plan: "standard" });
assert.notEqual(setBack, editPage);
assert.deepEqual(
  [setBack.status, setBack.payment_status, setBack.original_price_plan, setBack.price_plan, setBack.km],
  ["draft", null, "standard", "extended", 61000]
);
// The status and payment aren't seller fields: such a row is still the version the page knows.
assert.equal(
  listingRowVersion({ ...row, status: "draft", payment_status: "paid", price_plan: "standard" }),
  (editPage as Draft).listing_row_version
);

console.log("test-wizard-resume: all checks passed");
