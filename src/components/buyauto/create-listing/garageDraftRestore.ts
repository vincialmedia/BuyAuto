/**
 * How the listing wizard opens a garage's ?edit= and ?draft= URLs
 * (ListingWizard's loader). Free of React and network imports so
 * scripts/test-wizard-garage-draft.ts can run it.
 *
 * A garage listing lives in one of two places. A new one lives in its draft
 * until Step 5 creates the row. An existing one lives in its row, and every
 * step saves to it with «Weiter»; the steps tell the two apart by ?edit= in
 * the URL. A garage draft is therefore restored without a row id, and a draft
 * that carries one belongs to an existing listing (it was saved while that
 * listing was edited). Restored as a new listing, it would make the next save
 * insert a second row for the same car.
 */

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/**
 * True when a garage's URL names the listing to edit. The page then opens from
 * the listing row, and a ?draft= next to it is not read. Same test as
 * isEditingExistingListing in the wizard's steps.
 */
export function garageOpensListingFromRow(isGarage: boolean, editQuery: unknown): boolean {
  return isGarage && isNonEmptyString(editQuery);
}

/** The id of the listing a draft was saved for, or null for a new listing's draft. */
export function draftListingId(draftData: unknown): string | null {
  const id = (draftData as { id?: unknown } | null | undefined)?.id;
  return isNonEmptyString(id) ? id : null;
}

type Query = Record<string, string | string[] | undefined>;

/** The query of the edit page for `listingId`: ?edit= in place of ?draft=, the rest kept except `dropKeys`. */
export function editListingQuery(query: Query, listingId: string, dropKeys: readonly string[] = []): Query {
  const next: Query = { ...query, edit: listingId };
  delete next.draft;
  for (const key of dropKeys) delete next[key];
  return next;
}

/** The query without ?edit= (an edit page whose listing is gone, so its ?draft= opens alone); the rest kept. */
export function withoutEditQuery(query: Query): Query {
  const next: Query = { ...query };
  delete next.edit;
  return next;
}
