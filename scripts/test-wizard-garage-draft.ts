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

// The source without its comment lines, so a line kept only in a comment does not count.
const withoutCommentLines = (source: string) => source.replace(/^[ \t]*\/\/.*$/gm, "");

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
  const moveToEdit = beforeHeld.match(
    /if \(linked\.listing\) \{([\s\S]*?)await router\.replace\(\s+\{ pathname: router\.pathname, query: editListingQuery\(router\.query, editedListingId, RECHNER_SEED_PARAMS\) \},\s+undefined,\s+\{ shallow: true \}\s+\);\s+(\/\/[^\n]*\s+)*return;\s+\}/
  );
  assert.ok(moveToEdit, "a garage draft saved while editing opens the listing's edit page and is not restored");
  // The step on screen is unmounted before the move, also on a later run (a
  // first load that failed), so it is mounted again with the listing.
  assert.match(
    moveToEdit[1],
    /\bsetIsLoadingFromQuery\(true\);\s+$/,
    "the open step is unmounted right before the move to the edit page"
  );
  // Only a run whose page still shows the URL it started with moves it: after
  // another run's move it would replace to the URL already shown, and no run
  // would end «Lade Entwurf...».
  assert.match(
    moveToEdit[1],
    /^\s+(\/\/[^\n]*\s+)*if \(pageMovedOn\(\)\) return;\s+(\/\/[^\n]*\s+)*setIsLoadingFromQuery\(true\);/,
    "a loader run whose page has moved on does not move it to the edit page"
  );
  assert.ok(beforeHeld.includes("if (!linked.gone) throw"), "a listing that could not be checked is not restored as a new one");
  assert.match(
    wizard,
    /if \(!linked\.gone\) throw new Error\([^)]*\);\s+\}\s+setDraftIdSynced\(draft\.id\);/,
    "a draft whose listing is confirmed gone is restored as a new listing"
  );
  // A later run that finds a draft while the seller already works on
  // something new stops before this and moves nothing. The check comes
  // before the reads: input typed while they run is not seen.
  const keepsNewWork = wizard.indexOf("draft.id !== draftIdRef.current && workInProgress()", draftRead);
  assert.ok(keepsNewWork > draftRead && keepsNewWork < restore, "work in progress is decided before the draft is looked at");

  // A garage draft that is restored is a new listing: no row id, no row state.
  const garageRestore = wizard.slice(wizard.indexOf("if (isGarage) {", draftHeld), wizard.indexOf("} else {", draftHeld));
  assert.ok(
    garageRestore.includes("const { id: _id, status: _status, ...rest } = draftDataRaw ?? {};") &&
      garageRestore.includes("...WITHOUT_ROW"),
    "a restored garage draft carries no listing id and no status"
  );
  // Nor the status the page held before (a run after an edit page).
  assert.ok(
    withoutCommentLines(garageRestore).includes("...WITHOUT_ROW, status: undefined }));"),
    "a restored garage draft drops the status the page held"
  );

  // A garage's edit page whose listing is gone, with a draft next to it: the
  // page drops ?edit= and the draft opens alone (the ?draft= branch above then
  // restores it as a new listing). Only a listing confirmed gone: a failed
  // check keeps the edit page as it was. When the page opens, and on a later
  // run (a tab return) only while the page holds neither that listing nor new
  // work: a page that edited the listing holds the row's id and status and its
  // own draft, which the ?draft= branch above would not restore (it returns
  // for the page's own draft), so the page would leave edit mode with a
  // deleted row's status. A page that loaded nothing (a failed check, or runs
  // that overlapped) still gets the draft on the next run.
  // A first read that failed and a second that finds the row: the row opens,
  // not an empty edit page (whose Step 2 «Weiter» would insert a second row).
  const editBody = wizard.slice(editBranch);
  const dropEdit = editBody.match(
    /^if \(typeof editQuery === "string" && editQuery\.length > 0\) \{\s+let listing = await getListingByIdForOwner\(editQuery, user\);\s+(\/\/[^\n]*\s+)*const opensDraftInstead = !laterRun \|\| \(dataRef\.current\.id !== editQuery && !workInProgress\(\)\);\s+if \(opensDraftInstead && !listing && opensFromListingRow && typeof draftQuery === "string" && draftQuery\.length > 0\) \{\s+const linked = await readLinkedListing\(editQuery\);\s+if \(linked\.gone\) \{([\s\S]*?)await router\.replace\(\{ pathname: router\.pathname, query: withoutEditQuery\(router\.query\) \}, undefined, \{\s+shallow: true,\s+\}\);\s+(\/\/[^\n]*\s+)*return;\s+\}/
  );
  assert.ok(
    dropEdit,
    "a garage's edit page of a deleted listing opens the draft next to it, unless a later run finds the listing or new work on the page"
  );
  assert.match(
    editBody.slice(dropEdit[0].length),
    /^\s+(\/\/[^\n]*\s+)*listing = linked\.listing as typeof listing;\s+\}/,
    "a row the second read finds opens, not an empty edit page"
  );
  assert.match(dropEdit[2], /\bsetIsLoadingFromQuery\(true\);\s+$/, "the page shows the loading state before it drops ?edit=");
  assert.match(
    dropEdit[2],
    /^\s+(\/\/[^\n]*\s+)*if \(pageMovedOn\(\)\) return;\s+(\/\/[^\n]*\s+)*setIsLoadingFromQuery\(true\);/,
    "a loader run whose page has moved on does not drop ?edit="
  );
  // What a run started with is read before any await: laterRun, and the URL
  // its moves compare with the URL and account the page shows.
  assert.ok(
    /const run = async \(\) => \{\s+(\/\/[^\n]*\s+)*const laterRun = resumeAppliedRef\.current;\s+try \{\s+const draftQuery = router\.query\.draft;\s+const editQuery = router\.query\.edit;/.test(wizard),
    "a run reads laterRun and its URL when it starts"
  );
  assert.match(
    wizard,
    /const pageMovedOn = \(\) =>\s+shownQueryRef\.current\.draft !== draftQuery \|\|\s+shownQueryRef\.current\.edit !== editQuery \|\|\s+shownUserIdRef\.current !== \(user\?\.id \?\? null\);/,
    "a run's page has moved on when the shown ?draft=, ?edit= or account differ from the run's"
  );
  // Updated on every render, so a run that awaited sees what the page shows now.
  assert.match(
    wizard,
    /const shownQueryRef = useRef\(router\.query\);\s+shownQueryRef\.current = router\.query;\s+const shownUserIdRef = useRef\(user\?\.id \?\? null\);\s+shownUserIdRef\.current = user\?\.id \?\? null;/,
    "the page's URL and account are kept on every render"
  );
  assert.equal((withoutCommentLines(wizard).match(/pageMovedOn\(\)/g) ?? []).length, 2, "only the two moves ask whether the page moved on");
  assert.ok(!/loaderRunRef|runId/.test(withoutCommentLines(wizard)), "no run counter decides the moves any more");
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

  // A model of a garage's page load (the loader's first run): the URL rules
  // above, combined with the helpers, run until the page stays put. It covers
  // page loads, and later runs of a page that holds neither the listing nor
  // new work; a later run that holds its draft stops before these rules. It
  // leaves out the Rechner link's params, which the loader also drops. The
  // checks above pin parts of the loader as text; no test here runs it.
  // `rows`: what reading each listing of the garage gives; an id not listed
  // is confirmed gone. "check fails": not found, and the check failed too.
  // "row": the listing row is loaded and its id and status are kept.
  // "draft as new listing": the draft is restored without a row id.
  // "edit page as before": an edit page that restores no draft.
  // "nothing restored": an empty wizard; after a failed check of the draft's
  // listing, also with the «Entwurf konnte nicht geladen werden» toast.
  type Query = Record<string, string | string[] | undefined>;
  type Row = "found" | "check fails";
  type Opens = "row" | "draft as new listing" | "edit page as before" | "nothing restored";
  const garageLoad = (start: Query, draftData: unknown, rows: Record<string, Row>): { opens: Opens; url: Query } => {
    const read = (id: string): Row | "gone" => rows[id] ?? "gone";
    let url = start;
    for (let moves = 0; moves <= 2; moves += 1) {
      const edit = url.edit;
      const draft = url.draft;
      const hasDraft = typeof draft === "string" && draft.length > 0;
      if (garageOpensListingFromRow(true, edit)) {
        const row = read(edit as string);
        if (row === "found") return { opens: "row", url };
        if (!hasDraft || row === "check fails") return { opens: "edit page as before", url };
        url = withoutEditQuery(url);
        continue;
      }
      // No ?draft=, or a draft deleted since: there is nothing to restore.
      if (!hasDraft || draftData == null) return { opens: "nothing restored", url };
      const linked = draftListingId(draftData);
      if (linked && read(linked) === "found") {
        url = editListingQuery(url, linked);
        continue;
      }
      if (linked && read(linked) === "check fails") return { opens: "nothing restored", url };
      return { opens: "draft as new listing", url };
    }
    throw new Error("the page moved more than twice");
  };
  const savedWhileEditing = { id: "listing-1", status: "published", brand: "Audi", model: "A3" };
  const newListingDraft = { brand: "Audi", model: "A3" };
  const both = { edit: "listing-1", draft: "draft-1" };
  const listing1: Record<string, Row> = { "listing-1": "found" };
  // «Entwurf speichern» while editing, then a reload of ?edit=listing-1&draft=…
  // The row opens whatever the draft holds: it is not read on that page.
  for (const draftData of [savedWhileEditing, newListingDraft, { ...savedWhileEditing, id: "listing-2" }, null]) {
    assert.deepEqual(garageLoad(both, draftData, { ...listing1, "listing-2": "found" }), { opens: "row", url: both });
  }
  // The same draft opened from «Entwürfe» (?draft= alone): its listing's edit page.
  assert.deepEqual(garageLoad({ draft: "draft-1" }, savedWhileEditing, listing1), { opens: "row", url: { edit: "listing-1" } });
  // The listing was deleted since: the reload opens the draft as a new listing, not an empty edit page.
  assert.deepEqual(garageLoad(both, savedWhileEditing, {}), { opens: "draft as new listing", url: { draft: "draft-1" } });
  assert.deepEqual(garageLoad({ draft: "draft-1" }, savedWhileEditing, {}), {
    opens: "draft as new listing",
    url: { draft: "draft-1" },
  });
  // A check that fails moves nothing and restores nothing.
  assert.deepEqual(garageLoad(both, savedWhileEditing, { "listing-1": "check fails" }), { opens: "edit page as before", url: both });
  assert.deepEqual(garageLoad({ draft: "draft-1" }, savedWhileEditing, { "listing-1": "check fails" }), {
    opens: "nothing restored",
    url: { draft: "draft-1" },
  });
  // An edit page of a deleted listing without a draft: unchanged.
  assert.deepEqual(garageLoad({ edit: "listing-1" }, null, {}), { opens: "edit page as before", url: { edit: "listing-1" } });
  // An ordinary garage draft: a new listing, as before. A deleted one restores nothing.
  assert.equal(garageLoad({ draft: "draft-1" }, newListingDraft, {}).opens, "draft as new listing");
  assert.equal(garageLoad({ draft: "draft-1" }, null, listing1).opens, "nothing restored");
  // Checks of the model itself: a URL without ?draft= or ?edit= reads no draft.
  assert.deepEqual(garageLoad({}, savedWhileEditing, listing1), { opens: "nothing restored", url: {} });
  assert.deepEqual(garageLoad({ edit: "" }, savedWhileEditing, listing1), { opens: "nothing restored", url: { edit: "" } });

  console.log("test-wizard-garage-draft: all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
