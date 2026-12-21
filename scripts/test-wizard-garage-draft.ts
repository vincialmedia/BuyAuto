/**
 * How the wizard opens a garage's ?edit= and ?draft= URLs
 * (create-listing/garageDraftRestore.ts and its use in ListingWizard.tsx):
 * `npx tsx scripts/test-wizard-garage-draft.ts`. Exits non-zero on the first failure.
 *
 * The checks on the wizard read its source, as scripts/test-entities.ts does:
 * the component cannot be loaded outside a browser. They come first and the
 * helper is loaded after them, so a checkout without the fix stops at the
 * check that names the bug.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const WIZARD = path.join(__dirname, "..", "src", "components", "buyauto", "create-listing", "ListingWizard.tsx");

async function main() {
  const wizard = fs.readFileSync(WIZARD, "utf8");

  // With ?edit= in a garage's URL the ?draft= branch is not entered, so the
  // ?edit= branch below it loads the listing row.
  assert.ok(
    wizard.includes('if (typeof draftQuery === "string" && draftQuery.length > 0 && !opensFromListingRow) {'),
    "a garage's ?edit= page does not restore the ?draft= next to it"
  );
  assert.ok(
    wizard.includes("const opensFromListingRow = garageOpensListingFromRow(isGarage, editQuery);"),
    "the loader asks whether a garage's URL names the listing to edit"
  );
  const draftBranch = wizard.search(/if \(typeof draftQuery === "string" && draftQuery\.length > 0[^)]*\) \{/);
  const editBranch = wizard.indexOf('if (typeof editQuery === "string" && editQuery.length > 0) {');
  assert.ok(draftBranch > 0 && editBranch > draftBranch, "the ?edit= branch follows the ?draft= branch");

  // A garage draft that carries a listing id is sent to that listing's edit
  // page before the page takes the draft over.
  const draftRead = wizard.indexOf("const draft = await getListingDraftById({ user, draftId: draftQuery });");
  const restore = wizard.indexOf("if (draft) {", draftRead);
  const draftHeld = wizard.indexOf("setDraftIdSynced(draft.id);", draftRead);
  assert.ok(
    draftRead > draftBranch && restore > draftRead && draftHeld > restore && draftHeld < editBranch,
    "the ?draft= branch is found"
  );
  const beforeHeld = wizard.slice(restore, draftHeld);
  assert.ok(
    beforeHeld.includes("const editedListingId = isGarage ? draftListingId(draft.data) : null;"),
    "only a garage's draft is asked for the listing it was saved for"
  );
  assert.match(
    beforeHeld,
    /if \(linked\.listing\) \{\s+await router\.replace\(\s+\{ pathname: router\.pathname, query: editListingQuery\(router\.query, editedListingId, RECHNER_SEED_PARAMS\) \},\s+undefined,\s+\{ shallow: true \}\s+\);\s+(\/\/[^\n]*\s+)*return;\s+\}/,
    "a garage draft saved while editing opens the listing's edit page and is not restored"
  );
  assert.ok(beforeHeld.includes("if (!linked.gone) throw"), "a listing that could not be checked is not restored as a new one");
  // A later run that found a draft while the seller works on something new
  // stops before this: that work is never moved to an edit page.
  const keepsNewWork = wizard.indexOf("draft.id !== draftIdRef.current && workInProgress()", draftRead);
  assert.ok(keepsNewWork > draftRead && keepsNewWork < restore, "work in progress is decided before the draft is looked at");

  // A garage draft that is restored is a new listing: no row id, no row state.
  const garageRestore = wizard.slice(wizard.indexOf("if (isGarage) {", draftHeld), wizard.indexOf("} else {", draftHeld));
  assert.ok(
    garageRestore.includes("const { id: _id, status: _status, ...rest } = draftDataRaw ?? {};") &&
      garageRestore.includes("...WITHOUT_ROW"),
    "a restored garage draft carries no listing id and no status"
  );

  const { draftListingId, editListingQuery, garageOpensListingFromRow } = await import(
    "../src/components/buyauto/create-listing/garageDraftRestore"
  );

  // A garage's ?edit= URL opens from the listing row.
  assert.equal(garageOpensListingFromRow(true, "listing-1"), true);
  assert.equal(garageOpensListingFromRow(true, undefined), false);
  assert.equal(garageOpensListingFromRow(true, ""), false);
  // ?edit=a&edit=b is an edit page nowhere in the wizard.
  assert.equal(garageOpensListingFromRow(true, ["a", "b"]), false);
  // Private sellers: as before, their ?draft= is restored together with its row.
  assert.equal(garageOpensListingFromRow(false, "listing-1"), false);
  assert.equal(garageOpensListingFromRow(false, undefined), false);

  // The listing a draft was saved for.
  assert.equal(draftListingId({ id: "listing-1", status: "published", brand: "Audi" }), "listing-1");
  assert.equal(draftListingId({ brand: "Audi" }), null);
  assert.equal(draftListingId({ id: "" }), null);
  assert.equal(draftListingId({ id: null }), null);
  assert.equal(draftListingId({ id: 42 }), null);
  assert.equal(draftListingId({}), null);
  assert.equal(draftListingId(null), null);
  assert.equal(draftListingId(undefined), null);

  // The edit page such a draft opens: ?edit= in place of ?draft=, the rest kept.
  assert.deepEqual(editListingQuery({ draft: "draft-1" }, "listing-1"), { edit: "listing-1" });
  // The page's plan check reads ?payment_success= (src/pages/inserat-erstellen.tsx), so it stays.
  assert.deepEqual(editListingQuery({ draft: "draft-1", payment_success: "true" }, "listing-1"), {
    payment_success: "true",
    edit: "listing-1",
  });
  // Never the Rechner link's params again (the loader passes their names).
  assert.deepEqual(editListingQuery({ draft: "draft-1", src: "rechner", brand: "Audi" }, "listing-1", ["src", "brand"]), {
    edit: "listing-1",
  });
  const query = { draft: "draft-1" };
  editListingQuery(query, "listing-1");
  assert.deepEqual(query, { draft: "draft-1" }, "the router's query is not changed in place");

  // Every URL a garage can arrive with, as the loader combines the two rules.
  // "row": the listing row is loaded and its id and status are kept.
  // "edit page": the page moves to ?edit=<listing> and loads that row.
  // "new listing": the draft is restored without a row id.
  const garageOpens = (edit: unknown, draftData: unknown): "row" | "edit page" | "new listing" => {
    if (garageOpensListingFromRow(true, edit)) return "row";
    return draftListingId(draftData) ? "edit page" : "new listing";
  };
  const savedWhileEditing = { id: "listing-1", status: "published", brand: "Audi", model: "A3" };
  const newListingDraft = { brand: "Audi", model: "A3" };
  // «Entwurf speichern» while editing, then a reload of ?edit=listing-1&draft=…
  assert.equal(garageOpens("listing-1", savedWhileEditing), "row", "a reloaded garage edit keeps its listing");
  // The same URL with a draft that lost its id, belongs to another listing, or was deleted.
  assert.equal(garageOpens("listing-1", newListingDraft), "row");
  assert.equal(garageOpens("listing-1", { ...savedWhileEditing, id: "listing-2" }), "row");
  assert.equal(garageOpens("listing-1", null), "row");
  // The same draft opened from «Entwürfe» (?draft= alone).
  assert.equal(garageOpens(undefined, savedWhileEditing), "edit page", "an edit draft is never restored as a new listing");
  // An ordinary garage draft: a new listing, as before.
  assert.equal(garageOpens(undefined, newListingDraft), "new listing");

  console.log("test-wizard-garage-draft: all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
