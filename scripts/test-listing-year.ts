/**
 * The Baujahr rule of listings_year_check in the app: private listings from
 * 1990, garage listings from 1900 (migration 20261217115523).
 * `npx tsx scripts/test-listing-year.ts`. Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  currentYearMax,
  YEAR_MAX_DB,
  YEAR_MIN,
  YEAR_MIN_GARAGE,
  baujahrOptions,
  yearMinFor,
  zYear,
  zYearFor,
} from "../src/lib/buyauto/listingContract";
import { vehicleStepSchemaFor } from "../src/components/buyauto/create-listing/step1/vehicleStepSchema";
import {
  computeResumeStep,
  createEmptyListingData,
  isWizardStepComplete,
  wizardSellerType,
} from "../src/components/buyauto/create-listing/wizardResume";
import { listingRowVersion, toWizardPatchFromListing } from "../src/components/buyauto/create-listing/listingRowPatch";
import type { ListingData } from "../src/lib/buyauto/types";

// ── yearMinFor: 1900 only for exactly "garage", like coalesce(seller_type = 'garage', false) ──
assert.equal(YEAR_MIN, 1990);
assert.equal(YEAR_MIN_GARAGE, 1900);
assert.equal(yearMinFor("garage"), 1900);
assert.equal(yearMinFor("private"), 1990);
assert.equal(yearMinFor(null), 1990);
assert.equal(yearMinFor(undefined), 1990);
assert.equal(yearMinFor(""), 1990);
assert.equal(yearMinFor("Garage"), 1990);
assert.equal(yearMinFor(" garage"), 1990);

// The constants are the numbers of the migration that set the CHECK.
const migration = fs
  .readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "20261217115523_listings_year_check_allow_older_garage_cars.sql"),
    "utf8"
  )
  .replace(/\r\n/g, "\n");
assert.ok(migration.includes(`year <= ${YEAR_MAX_DB}\n`));
assert.ok(
  migration.includes(`(year >= ${YEAR_MIN} or (coalesce(seller_type = 'garage', false) and year >= ${YEAR_MIN_GARAGE}))`)
);

// ── The Baujahr dropdown: newest year first, down to the seller's floor ──
const oldPrivateOptions = (currentYear: number) => Array.from({ length: currentYear - 1989 }, (_, i) => currentYear - i);
for (const currentYear of [2026, 2027, new Date().getFullYear()]) {
  // The private list is the one the form offered before.
  assert.deepEqual(baujahrOptions(yearMinFor("private"), currentYear), oldPrivateOptions(currentYear));
}
const garageOptions = baujahrOptions(yearMinFor("garage"), 2026);
assert.equal(garageOptions[0], 2026);
assert.equal(garageOptions[garageOptions.length - 1], 1900);
assert.equal(garageOptions.length, 127);
assert.ok(garageOptions.includes(1975));
assert.ok(!garageOptions.includes(1899));
assert.ok(!baujahrOptions(yearMinFor("private"), 2026).includes(1975));
assert.deepEqual(baujahrOptions(2027, 2026), []);

// ── zYear keeps the private floor; zYearFor("garage") goes back to 1900 ──
assert.equal(zYear.safeParse(1990).success, true);
assert.equal(zYear.safeParse(1989).success, false);
assert.equal(zYearFor("private").safeParse(1975).success, false);
assert.equal(zYearFor("garage").safeParse(1975).success, true);

// ── Step 1's schema ──
// Values that pass for every seller; only the year changes below.
const valid = {
  vin: "",
  make_id: "make-1",
  model_id: "model-1",
  variant_id: "",
  year: 2020,
  km: 98000,
  fuel: "Benzin",
  gearbox: "Manuell",
  body: "Coupe",
  location: "Zürich",
  canton_code: "ZH",
  power_hp: 210,
  drivetrain: "Heckantrieb",
  first_registration: null,
  description: "",
  title_suffix: "",
};
assert.equal(vehicleStepSchemaFor("garage").safeParse(valid).success, true);
assert.equal(vehicleStepSchemaFor("private").safeParse(valid).success, true);

/** The schema's messages for the year field (empty when the year passes). */
const yearIssues = (sellerType: string | null | undefined, year: number): string[] => {
  const result = vehicleStepSchemaFor(sellerType).safeParse({ ...valid, year });
  if (result.success) return [];
  return result.error.issues.filter((issue) => issue.path.join(".") === "year").map((issue) => issue.message);
};

// Garage 1975 passes, private 1975 fails with the same text as before.
assert.deepEqual(yearIssues("garage", 1975), []);
assert.deepEqual(yearIssues("private", 1975), ["Baujahr muss mindestens 1990 sein"]);
// The floors.
assert.deepEqual(yearIssues("garage", 1900), []);
assert.deepEqual(yearIssues("garage", 1899), ["Baujahr muss mindestens 1900 sein"]);
assert.deepEqual(yearIssues("private", 1990), []);
assert.deepEqual(yearIssues("private", 1989), ["Baujahr muss mindestens 1990 sein"]);
// The ceiling is the same for both: next model year at most, never above 2030.
assert.deepEqual(yearIssues("garage", currentYearMax()), []);
assert.deepEqual(yearIssues("private", currentYearMax()), []);
assert.deepEqual(yearIssues("garage", 2031), ["Baujahr kann nicht in der Zukunft liegen"]);
assert.deepEqual(yearIssues("private", 2031), ["Baujahr kann nicht in der Zukunft liegen"]);
// No seller type, or anything but "garage": the private rule.
assert.deepEqual(yearIssues(null, 1975), ["Baujahr muss mindestens 1990 sein"]);
assert.deepEqual(yearIssues(undefined, 1975), ["Baujahr muss mindestens 1990 sein"]);
assert.deepEqual(yearIssues("Garage", 1975), ["Baujahr muss mindestens 1990 sein"]);
// Same fields in the same order, so the missing-fields toast lists them as before.
assert.deepEqual(Object.keys(vehicleStepSchemaFor("garage").shape), Object.keys(vehicleStepSchemaFor("private").shape));

// ── Whose rule the wizard applies ──
const PRIVATE = { isGarage: false };
const GARAGE = { isGarage: true };
// A new listing: the account (the insert takes seller_type from the owner's role).
assert.equal(wizardSellerType({}, GARAGE), "garage");
assert.equal(wizardSellerType({}, PRIVATE), "private");
// A seller_type in the data of a new listing (a draft, localStorage) doesn't count.
assert.equal(wizardSellerType({ seller_type: "garage" }, PRIVATE), "private");
assert.equal(wizardSellerType({ seller_type: "private" }, GARAGE), "garage");
// Editing a loaded row (data.id): the row's own seller_type, which listings_year_check judges it by.
const editing = (isGarage: boolean) => ({ isGarage, isEditingExistingListing: true });
const row = (seller_type: "private" | "garage" | null): Partial<ListingData> => ({ id: "row-1", seller_type });
assert.equal(wizardSellerType(row("garage"), editing(true)), "garage");
assert.equal(wizardSellerType(row("garage"), editing(false)), "garage");
assert.equal(wizardSellerType(row("private"), editing(true)), "private");
assert.equal(wizardSellerType(row("private"), editing(false)), "private");
// Editing a row whose seller_type the wizard doesn't know: the account.
assert.equal(wizardSellerType(row(null), editing(true)), "garage");
assert.equal(wizardSellerType(row(null), editing(false)), "private");
// ?edit= before a row is loaded (no id): a seller_type in the data doesn't count, the account does.
assert.equal(wizardSellerType({ seller_type: "garage" }, editing(false)), "private");
assert.equal(wizardSellerType({ seller_type: "private" }, editing(true)), "garage");
assert.equal(wizardSellerType({ id: "", seller_type: "garage" }, editing(false)), "private");
assert.equal(wizardSellerType({}, editing(false)), "private");
// A loaded row without ?edit= (a draft's row): the account, as before.
assert.equal(wizardSellerType(row("garage"), PRIVATE), "private");
assert.equal(wizardSellerType(row("private"), GARAGE), "garage");

// An edit reads the seller type from the row…
const prev = createEmptyListingData();
assert.equal(toWizardPatchFromListing({ id: "row-1", year: 1975, seller_type: "garage" }, prev).seller_type, "garage");
assert.equal(toWizardPatchFromListing({ id: "row-1", year: 2015, seller_type: "private" }, prev).seller_type, "private");
// …and a row without one doesn't keep the seller type of the data it replaces.
assert.equal(toWizardPatchFromListing({ id: "row-2", year: 2015 }, { ...prev, seller_type: "garage" }).seller_type, null);
// …but it isn't a seller field: the row version a restore compares stays the same.
assert.equal(
  listingRowVersion({ id: "row-1", year: 1975, seller_type: "garage" }),
  listingRowVersion({ id: "row-1", year: 1975, seller_type: "private" })
);

// ── The resume check applies the same rule as the form ──
const classic: Partial<ListingData> = {
  ...createEmptyListingData(),
  make_id: "make-1",
  model_id: "model-1",
  variant_id: "",
  brand: "Porsche",
  model: "911",
  title: "Porsche 911",
  year: 1975,
  km: 98000,
  fuel: "Benzin",
  gearbox: "Manuell",
  body: "Coupe",
  location: "Zürich",
  canton_code: "ZH",
  power_hp: 210,
  drivetrain: "Heckantrieb",
  first_registration: "1975-05",
  description: "",
};
assert.equal(isWizardStepComplete(1, classic, GARAGE), true);
assert.equal(isWizardStepComplete(1, classic, PRIVATE), false);
assert.equal(isWizardStepComplete(1, { ...classic, year: 1990 }, PRIVATE), true);
assert.equal(isWizardStepComplete(1, { ...classic, year: 1899 }, GARAGE), false);
assert.equal(isWizardStepComplete(1, { ...classic, id: "row-1", seller_type: "garage" }, editing(false)), true);
assert.equal(isWizardStepComplete(1, { ...classic, id: "row-1", seller_type: "private" }, editing(true)), false);
assert.equal(isWizardStepComplete(1, { ...classic, seller_type: "garage" }, editing(false)), false);
// A private draft with a pre-1990 year reopens at Step 1, a garage draft where it stopped.
assert.equal(computeResumeStep({ ...classic, furthest_step: 2 }, PRIVATE), 1);
assert.equal(computeResumeStep({ ...classic, furthest_step: 2 }, GARAGE), 2);

console.log("listing year: all tests passed");
