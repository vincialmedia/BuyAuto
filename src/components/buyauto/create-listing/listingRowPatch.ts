/**
 * The wizard data from a listing row, and a draft restored together with its
 * row. Free of React and network imports so scripts/test-wizard-resume.ts can
 * run it.
 */
import type { DealType, ListingData } from "@/lib/buyauto/types";
import { createEmptyListingData } from "./wizardResume";

export const toWizardPatchFromListing = (listing: any, prev: ListingData): Partial<ListingData> => {
  const dealType: DealType = (listing?.deal_type ?? prev.deal_type ?? "direct_purchase") as DealType;

  const financingType =
    dealType === "direct_purchase"
      ? ((listing?.financing_type ?? prev.financing_type ?? "cash") as any)
      : null;

  const leasingOffer = dealType === "direct_purchase" ? (listing?.leasing_offer ?? null) : null;

  const toNumberOrNull = (value: unknown): number | null => {
    const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    return Number.isFinite(n) ? n : null;
  };

  return {
    id: listing?.id ?? prev.id,
    deal_type: dealType,
    financing_type: financingType,
    leasing_offer: leasingOffer,

    brand: listing?.brand ?? prev.brand,
    model: listing?.model ?? prev.model,
    year: toNumberOrNull(listing?.year) ?? prev.year,
    km: toNumberOrNull(listing?.mileage_km) ?? prev.km,
    remaining_km: listing?.remaining_km ?? (prev as any)?.remaining_km,

    purchase_price_chf:
      toNumberOrNull(listing?.purchase_price_chf) ??
      (typeof (prev as any)?.purchase_price_chf === "number" ? (prev as any).purchase_price_chf : null),

    fuel: listing?.fuel ?? prev.fuel,
    gearbox: listing?.gearbox ?? prev.gearbox,
    body: listing?.body ?? prev.body,
    description: listing?.description ?? prev.description,

    price_per_month_chf: toNumberOrNull(listing?.price_per_month_chf) ?? prev.price_per_month_chf,
    remaining_months: toNumberOrNull(listing?.remaining_months) ?? prev.remaining_months,
    deposit_chf: toNumberOrNull(listing?.deposit_chf) ?? prev.deposit_chf,
    contract_end_date:
      typeof listing?.contract_end_date === "string"
        ? listing.contract_end_date
        : typeof (prev as any)?.contract_end_date === "string"
          ? (prev as any).contract_end_date
          : null,

    location: listing?.location ?? prev.location,
    canton_code: listing?.canton_code ?? (prev as any)?.canton_code,
    title: listing?.title ?? (prev as any)?.title,
    title_suffix: (listing as any)?.title_suffix ?? (prev as any)?.title_suffix ?? null,

    price_plan: (listing?.price_plan ?? prev.price_plan) as any,
    // listings.price_plan has no DB default. A private listing gets it on
    // purpose: from the Step 2 and Step 3 saves, the checkout and the payment,
    // or from an admin. (A garage publish stores the wizard's default, but
    // garages never see Step 3.) So a non-null value counts as chosen: marked
    // as such, Step 3 doesn't replace it with the Verlängert default.
    ...(listing?.price_plan ? { plan_choice_v2: true } : {}),
    // Edit-mode anchors: the server row's plan and payment state, kept
    // separately from price_plan (which the user may change in Step 3). Step 5
    // compares against original_price_plan to decide between «Änderungen
    // speichern» (no expiry change) and the paid plan-change flow.
    original_price_plan: (listing?.price_plan ?? (prev as any)?.original_price_plan ?? null) as any,
    // The row's payment as it is, NULL included: a listing set back to draft
    // after a refund starts its next payment from NULL, and a page or draft
    // from before must not keep its 'paid'. Only a row read without the column
    // leaves the wizard's.
    payment_status: (listing && typeof listing === "object" && "payment_status" in listing
      ? (listing.payment_status ?? null)
      : ((prev as any)?.payment_status ?? null)) as any,
    // A Rechner listing reopened via «Bearbeiten» before payment keeps its
    // free path: the row stores no donation choice, so Step 3 would otherwise
    // preselect CHF 1 again. A choice already in the wizard (draft) wins.
    ...(listing?.created_via === "rechner" &&
    listing?.payment_status !== "paid" &&
    (prev as any)?.donation_choice_v2 !== true
      ? { created_via: "rechner" as const, donation_enabled: false, donation_choice_v2: true }
      : listing?.created_via === "rechner"
        ? { created_via: "rechner" as const }
        : {}),
    // The row's premium is server state, not the seller's boost choice: the
    // premium-authority trigger keeps it false until the webhook grants it, so
    // taking it here would wipe the boost choice saved in the wizard draft.
    premium: typeof prev.premium === "boolean" ? prev.premium : Boolean(listing?.premium),

    images: Array.isArray(listing?.images) ? (listing.images as string[]) : prev.images,
    cover_image_index: toNumberOrNull(listing?.cover_image_index) ?? prev.cover_image_index,

    status: listing?.status ?? (prev as any)?.status,

    vin: listing?.vin ?? (prev as any)?.vin,
    tg_nr: (listing as any)?.tg_nr ?? (prev as any)?.tg_nr,
    make_id: listing?.make_id ?? (prev as any)?.make_id,
    model_id: listing?.model_id ?? (prev as any)?.model_id,
    variant_id: listing?.variant_id ?? (prev as any)?.variant_id,
    power_hp: toNumberOrNull(listing?.power_hp) ?? (prev as any)?.power_hp,
    drivetrain: listing?.drivetrain ?? (prev as any)?.drivetrain,
    first_registration: listing?.first_registration ?? (prev as any)?.first_registration,
  };
};

/**
 * A paid listing changes its plan only through the payment: Step 5 sends the
 * plan change to /api/billing/prepare, and the payment's fulfillment writes the
 * new plan. A step save before that leaves the row's plan alone; otherwise
 * prepare finds the listing on the new plan already and refuses the change.
 * Free plans count too: their publish marks the listing paid.
 */
export const planChangesThroughPayment = (data: unknown): boolean =>
  (data as { payment_status?: unknown } | null | undefined)?.payment_status === "paid";

/**
 * The row's own state that Step 5 decides on and that changes without any
 * seller field: the status (archived or set back to draft in the dashboard,
 * published on another device) and the payment. «Bearbeiten» reads it again on
 * every load, also when it keeps the seller's unsaved work because the seller
 * fields are as the page last matched them. Taken as toWizardPatchFromListing
 * takes it. A paid row also brings the plan it was paid on, which Step 5
 * compares a plan picked on Step 3 with: when the payment happened since the
 * page loaded (another tab or device), the page still holds the plan from
 * before it.
 */
export type RowOwnState = { status?: unknown; payment_status?: unknown; original_price_plan?: unknown };

export const rowOwnState = (listing: unknown, prev: ListingData): RowOwnState => {
  const patch = toWizardPatchFromListing(listing, prev) as RowOwnState;
  return {
    status: patch.status,
    payment_status: patch.payment_status,
    original_price_plan:
      patch.payment_status === "paid" ? patch.original_price_plan : (prev as RowOwnState).original_price_plan,
  };
};

/** `prev` with the row's own state, or `prev` itself when it already holds it (no re-render). */
export const withRowOwnState = <T extends ListingData>(prev: T, listing: unknown): T => {
  const own = rowOwnState(listing, prev);
  const page = prev as T & RowOwnState;
  const same = (Object.keys(own) as (keyof RowOwnState)[]).every((key) => page[key] === own[key]);
  return same ? prev : { ...prev, ...own };
};

/**
 * The fields a seller edits in the wizard steps, as toWizardPatchFromListing
 * reads them from a row. Not the row's own state (id, status, payment, the
 * plan it was paid for) and not what the patch derives from it (the Rechner
 * donation default, premium).
 */
const SELLER_FIELDS = [
  "deal_type",
  "financing_type",
  "leasing_offer",
  "brand",
  "model",
  "year",
  "km",
  "remaining_km",
  "purchase_price_chf",
  "fuel",
  "gearbox",
  "body",
  "description",
  "price_per_month_chf",
  "remaining_months",
  "deposit_chf",
  "contract_end_date",
  "location",
  "canton_code",
  "title",
  "title_suffix",
  "price_plan",
  "plan_choice_v2",
  "images",
  "cover_image_index",
  "vin",
  "tg_nr",
  "make_id",
  "model_id",
  "variant_id",
  "power_hp",
  "drivetrain",
  "first_registration",
] as const;

/**
 * Keys every wizard starts with (createEmptyListingData). A saved draft lacks
 * one only when the wizard cleared it (JSON drops undefined), e.g. the monthly
 * price a Direktkauf clears.
 */
const PRESET_KEYS: ReadonlySet<string> = new Set(Object.keys(createEmptyListingData()));

/** Empty, null and missing alike; objects with sorted keys. */
function canonical(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return null;
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, canonical(item)] as const)
        .filter(([, item]) => item !== null)
        .sort(([a], [b]) => a.localeCompare(b))
    );
  }
  return value;
}

/**
 * True when `incoming` changes a seller field of `base`. Only keys `incoming`
 * carries count (a key a draft's JSON lacks changes nothing), minus `ignore`.
 */
export function changesSellerFields(
  base: Partial<ListingData>,
  incoming: Partial<ListingData>,
  ignore: readonly string[] = []
): boolean {
  const left = base as Record<string, unknown>;
  const right = incoming as Record<string, unknown>;
  return SELLER_FIELDS.some(
    (key) =>
      key in right && !ignore.includes(key) && JSON.stringify(canonical(left[key])) !== JSON.stringify(canonical(right[key]))
  );
}

/** cyrb53: a short, stable hash of a string (not for security). */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The version of a listing row's content: a fingerprint of the seller fields
 * the wizard reads from it. Changes whenever anyone changes those (a «Weiter»
 * in another tab or device, an edit through «Bearbeiten», an admin), not on
 * status, payment or timestamp updates.
 */
export function listingRowVersion(listing: unknown): string {
  const fields = toWizardPatchFromListing(listing, createEmptyListingData()) as Record<string, unknown>;
  return hash53(JSON.stringify(SELLER_FIELDS.map((key) => [key, canonical(fields[key])])));
}

/** Per seller field, a fingerprint of its value in the row. */
export function listingRowFields(listing: unknown): Record<string, string> {
  const fields = toWizardPatchFromListing(listing, createEmptyListingData()) as Record<string, unknown>;
  return Object.fromEntries(SELLER_FIELDS.map((key) => [key, hash53(JSON.stringify(canonical(fields[key])))]));
}

type RowAlignment = Pick<ListingData, "listing_row_version" | "listing_row_fields">;

/** What the wizard data records about a row it now matches (a restore, or a save of all its fields). */
export function rowAlignment(listing: unknown): RowAlignment {
  return { listing_row_version: listingRowVersion(listing), listing_row_fields: listingRowFields(listing) };
}

// The listing column a step's payload writes, as the wizard field it fills.
const PAYLOAD_FIELD: Record<string, string> = { mileage_km: "km" };

// What the database's triggers move in a save besides the columns it writes.
// The contract-end trigger dates the contract again when the save changes the
// months (the row's own or a takeover offer's), and dates one that has none on
// any save. The catalog trigger fills an empty make_id or model_id on any save
// and never overwrites a set one; it never fills variant_id.
const MOVED_BY_TRIGGERS: ReadonlyArray<{ field: string; whenChanged: readonly string[] }> = [
  { field: "contract_end_date", whenChanged: ["remaining_months", "leasing_offer"] },
  { field: "make_id", whenChanged: [] },
  { field: "model_id", whenChanged: [] },
];

/**
 * The months the contract-end trigger reads (listing_stored_remaining_months):
 * remaining_months, else the takeover offer's months when they are a plain
 * number of up to four digits, rounded. Null when there are none.
 */
function storedRemainingMonths(source: unknown): number | null {
  const record = (source ?? {}) as {
    remaining_months?: unknown;
    leasing_offer?: { lease_takeover_offer?: { remaining_months?: unknown } | null } | null;
  };
  if (typeof record.remaining_months === "number" && Number.isFinite(record.remaining_months)) return record.remaining_months;
  const offerMonths = record.leasing_offer?.lease_takeover_offer?.remaining_months;
  if (typeof offerMonths !== "number" && typeof offerMonths !== "string") return null;
  const text = String(offerMonths);
  return /^\s*\d{1,4}(\.\d+)?\s*$/.test(text) ? Math.round(Number(text)) : null;
}

/** The contract end the trigger sets in a save at `at`: the 1st of that month in Zurich plus the months (0 to 1200). */
function triggerContractEnd(months: number, at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit" }).formatToParts(at);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const total = year * 12 + month - 1 + Math.min(Math.max(0, months), 1200);
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

// The device's clock and the database's can differ a little at the turn of a month.
const CLOCK_SLACK_MS = 60 * 60 * 1000;

/**
 * After a save to the row: the version this tab may now claim. A save writes
 * only some columns and gets the whole row back, which can hold another tab's
 * or device's newer values in the others. Only when every field it didn't
 * write is still as this tab last knew it does the tab take the new version;
 * otherwise it keeps the old one, so a later restore lets the row win. What
 * the save wrote: its payload as the listing service sends it (a key left
 * undefined isn't sent) and what the triggers move with it. A new row (an
 * insert, no id) holds only this tab's work.
 */
export function rowAlignmentAfterSave(params: {
  known: Partial<ListingData>;
  saved: unknown;
  /** As createOrUpdateListing writes it: effectiveListingPayload(payload). */
  payload: Record<string, unknown>;
  /** When the save ran (tests); now by default. */
  now?: Date;
}): RowAlignment {
  const next = rowAlignment(params.saved);
  const knownFields = params.known.listing_row_fields;
  if (!params.payload.id || !knownFields || typeof knownFields !== "object") return next;
  const written = new Set(
    Object.entries(params.payload)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => PAYLOAD_FIELD[key] ?? key)
  );
  if (written.has("price_plan")) written.add("plan_choice_v2");
  const empty = hash53(JSON.stringify(canonical(null)));
  // A key written with the value this tab already knew changes nothing the
  // trigger looks at (e.g. a takeover's leasing_offer: null).
  const changed = (key: string) => written.has(key) && next.listing_row_fields?.[key] !== knownFields[key];
  for (const { field, whenChanged } of MOVED_BY_TRIGGERS) {
    if (knownFields[field] === empty || whenChanged.some(changed)) written.add(field);
  }
  // A save that sends months also dates the contract again when the row had
  // other months before it (another device saved some since), even if they
  // are the months this tab knew. That date is the 1st of the month of the
  // save plus the months saved; a day picked on another device isn't.
  if (!written.has("contract_end_date") && storedRemainingMonths(params.payload) !== null) {
    const months = storedRemainingMonths(params.saved);
    const end = (params.saved as { contract_end_date?: unknown } | null)?.contract_end_date;
    const at = (params.now ?? new Date()).getTime();
    if (
      months !== null &&
      typeof end === "string" &&
      [at - CLOCK_SLACK_MS, at, at + CLOCK_SLACK_MS].some((time) => triggerContractEnd(months, new Date(time)) === end)
    ) {
      written.add("contract_end_date");
    }
  }
  const othersAsKnown = SELLER_FIELDS.every(
    (key) => written.has(key) || next.listing_row_fields?.[key] === knownFields[key]
  );
  return othersAsKnown
    ? next
    : { listing_row_version: params.known.listing_row_version, listing_row_fields: knownFields };
}

/**
 * A draft restored together with its listing row. The row holds what the last
 * «Weiter» saved. The draft knows the row version it was last saved against
 * (listing_row_version): while the row still has that version, the draft's
 * seller fields are the newer work (photos, prices, a plan changed without
 * «Weiter» since) and win. A changed row wins, as it always did. The row's own
 * state always comes from the row. Returns the patch to apply over `prev`.
 */
export function restoredFromDraftAndRow(params: {
  draft: Partial<ListingData>;
  listing: unknown;
  prev: ListingData;
}): Partial<ListingData> {
  const { draft, listing, prev } = params;
  const aligned = rowAlignment(listing);
  const fromRow = toWizardPatchFromListing(listing, prev);
  const record = draft as Record<string, unknown>;
  if (record.listing_row_version !== aligned.listing_row_version) return { ...fromRow, ...aligned };
  const fromDraft = Object.fromEntries(
    SELLER_FIELDS.filter((key) => key in record || PRESET_KEYS.has(key)).map((key) => [key, record[key]])
  );
  return { ...fromRow, ...fromDraft, ...aligned };
}
