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
  assert.match(
    beforeHeld,
    /const editedListingId = isGarage \? draftListingId\(draft\.data\) : null;\s+if \(editedListingId\) \{\s+const linked = await readLinkedListing\(editedListingId\);/,
    "only a garage's draft is asked for the listing it was saved for, and that listing is read"
  );
  // The step on screen is unmounted before the move, also on a later run (a
  // first load that failed), so it is mounted again with the listing.
  assert.match(
    beforeHeld,
    /if \(linked\.listing\) \{\s+(\/\/[^\n]*\s+)*setIsLoadingFromQuery\(true\);\s+await router\.replace\(\s+\{ pathname: router\.pathname, query: editListingQuery\(router\.query, editedListingId, RECHNER_SEED_PARAMS\) \},\s+undefined,\s+\{ shallow: true \}\s+\);\s+(\/\/[^\n]*\s+)*return;\s+\}/,
    "a garage draft saved while editing opens the listing's edit page and is not restored"
  );
  assert.ok(beforeHeld.includes("if (!linked.gone) throw"), "a listing that could not be checked is not restored as a new one");
  assert.match(
    wizard,
    /if \(!linked\.gone\) throw new Error\([^)]*\);\s+\}\s+setDraftIdSynced\(draft\.id\);/,
    "a draft whose listing is confirmed gone is restored as a new listing"
  );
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

  // A garage's edit page whose listing is gone, with a draft next to it: the
  // page drops ?edit= and the draft opens alone (the ?draft= branch above then
  // restores it as a new listing). Only a listing confirmed gone: a failed
  // check keeps the edit page as it was. Only when the page opens: a later run
  // (a tab return) holds the row's id and status and its own draft, which the
  // ?draft= branch above would not restore (it returns for the page's own
  // draft), so the page would leave edit mode with a deleted row's status.
  const editBody = wizard.slice(editBranch);
  assert.match(
    editBody,
    /^if \(typeof editQuery === "string" && editQuery\.length > 0\) \{\s+const listing = await getListingByIdForOwner\(editQuery, user\);\s+(\/\/[^\n]*\s+)*if \(!laterRun && !listing && opensFromListingRow && typeof draftQuery === "string" && draftQuery\.length > 0\) \{\s+const linked = await readLinkedListing\(editQuery\);\s+if \(linked\.gone\) \{\s+setIsLoadingFromQuery\(true\);\s+await router\.replace\(\{ pathname: router\.pathname, query: withoutEditQuery\(router\.query\) \}, undefined, \{\s+shallow: true,\s+\}\);\s+(\/\/[^\n]*\s+)*return;\s+\}\s+\}/,
    "a garage's edit page of a deleted listing opens the draft next to it, on the first load only"
  );
  // laterRun is the value read at the start of the run, before any await.
  assert.ok(
    /const run = async \(\) => \{\s+(\/\/[^\n]*\s+)*const laterRun = resumeAppliedRef\.current;/.test(wizard),
    "laterRun is read when the run starts"
  );
  // Gone means the owner's row is confirmed missing; a failed read is not gone.
  assert.match(
    wizard,
    /const readLinkedListing = async \(listingId: unknown\): Promise<\{ listing: unknown; gone: boolean \}> => \{\s+if \(typeof listingId !== "string" \|\| listingId\.length === 0\) return \{ listing: null, gone: false \};\s+try \{\s+const listing = await getListingByIdForOwner\(listingId, user\);\s+if \(listing\) return \{ listing, gone: false \};\s+return \{ listing: null, gone: \(await checkOwnedListingExists\(listingId, user\)\) === false \};\s+\} catch \(e\) \{\s+console\.warn\([^)]*\);\s+return \{ listing: null, gone: false \};\s+\}\s+\};/,
    "only a listing the owner is confirmed not to have counts as gone"
  );

  const { draftListingId, editListingQuery, garageOpensListingFromRow, withoutEditQuery } = await import(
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

  // The draft page an edit page of a deleted listing opens: ?edit= dropped, the rest kept.
  assert.deepEqual(withoutEditQuery({ edit: "listing-1", draft: "draft-1" }), { draft: "draft-1" });
  assert.deepEqual(withoutEditQuery({ edit: "listing-1", draft: "draft-1", payment_success: "true" }), {
    draft: "draft-1",
    payment_success: "true",
  });
  assert.deepEqual(withoutEditQuery({ draft: "draft-1" }), { draft: "draft-1" });
  const editQuery = { edit: "listing-1", draft: "draft-1" };
  withoutEditQuery(editQuery);
  assert.deepEqual(editQuery, { edit: "listing-1", draft: "draft-1" }, "the router's query is not changed in place");

  // Every URL a garage can arrive with, as the loader combines its rules, run
  // until the page stays put. `owned` lists the garage's listings.
  // "row": the listing row is loaded and its id and status are kept.
  // "new listing": the draft is restored without a row id.
  // "edit page as before": an edit page without a draft next to it.
  type Query = Record<string, string | string[] | undefined>;
  const garageOpens = (
    start: Query,
    draftData: unknown,
    owned: string[]
  ): { opens: "row" | "new listing" | "edit page as before"; url: Query } => {
    let url = start;
    for (let moves = 0; moves <= 2; moves += 1) {
      const edit = url.edit;
      const draft = url.draft;
      const hasDraft = typeof draft === "string" && draft.length > 0;
      if (garageOpensListingFromRow(true, edit)) {
        if (owned.includes(edit as string)) return { opens: "row", url };
        if (!hasDraft) return { opens: "edit page as before", url };
        url = withoutEditQuery(url);
        continue;
      }
      const linked = draftListingId(draftData);
      if (linked && owned.includes(linked)) {
        url = editListingQuery(url, linked);
        continue;
      }
      return { opens: "new listing", url };
    }
    throw new Error("the page moved more than twice");
  };
  const savedWhileEditing = { id: "listing-1", status: "published", brand: "Audi", model: "A3" };
  const newListingDraft = { brand: "Audi", model: "A3" };
  const both = { edit: "listing-1", draft: "draft-1" };
  // «Entwurf speichern» while editing, then a reload of ?edit=listing-1&draft=…
  assert.deepEqual(garageOpens(both, savedWhileEditing, ["listing-1"]), { opens: "row", url: both }, "a reloaded garage edit keeps its listing");
  // The same URL with a draft that lost its id, belongs to another listing, or was deleted.
  assert.equal(garageOpens(both, newListingDraft, ["listing-1"]).opens, "row");
  assert.equal(garageOpens(both, { ...savedWhileEditing, id: "listing-2" }, ["listing-1", "listing-2"]).opens, "row");
  assert.equal(garageOpens(both, null, ["listing-1"]).opens, "row");
  // The same draft opened from «Entwürfe» (?draft= alone): its listing's edit page.
  assert.deepEqual(
    garageOpens({ draft: "draft-1" }, savedWhileEditing, ["listing-1"]),
    { opens: "row", url: { edit: "listing-1" } },
    "an edit draft is never restored as a new listing"
  );
  // The listing was deleted since: the reload opens the draft as a new listing, not an empty edit page.
  assert.deepEqual(
    garageOpens(both, savedWhileEditing, []),
    { opens: "new listing", url: { draft: "draft-1" } },
    "a reloaded edit of a deleted listing opens its draft"
  );
  assert.deepEqual(garageOpens({ draft: "draft-1" }, savedWhileEditing, []), {
    opens: "new listing",
    url: { draft: "draft-1" },
  });
  // An edit page of a deleted listing without a draft: unchanged.
  assert.equal(garageOpens({ edit: "listing-1" }, null, []).opens, "edit page as before");
  // An ordinary garage draft: a new listing, as before.
  assert.equal(garageOpens({ draft: "draft-1" }, newListingDraft, []).opens, "new listing");

  console.log("test-wizard-garage-draft: all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
