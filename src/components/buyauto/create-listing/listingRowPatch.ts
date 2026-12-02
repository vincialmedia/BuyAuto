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
    // listings.price_plan is only ever written by Step 3's submit (it has no
    // DB default), so a non-null value is a genuine user choice — mark it as
    // such so Step 3 doesn't replace it with the Verlängert default.
    ...(listing?.price_plan ? { plan_choice_v2: true } : {}),
    // Edit-mode anchors: the server row's plan and payment state, kept
    // separately from price_plan (which the user may change in Step 3). Step 5
    // compares against original_price_plan to decide between «Änderungen
    // speichern» (no expiry change) and the paid plan-change flow.
    original_price_plan: (listing?.price_plan ?? (prev as any)?.original_price_plan ?? null) as any,
    payment_status: (listing?.payment_status ?? (prev as any)?.payment_status ?? null) as any,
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
 * The fields a seller edits in the wizard steps, as toWizardPatchFromListing
 * reads them from the row. Not the row's own state (id, status, payment, the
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

/**
 * True when the draft was saved after the listing row. The app writes both
 * timestamps: the draft's on every autosave, the row's on every «Weiter» and
 * edit. A missing or unreadable one counts as not newer.
 */
export function isDraftNewerThanRow(draftUpdatedAt: unknown, rowUpdatedAt: unknown): boolean {
  const draftTime = typeof draftUpdatedAt === "string" ? Date.parse(draftUpdatedAt) : Number.NaN;
  const rowTime = typeof rowUpdatedAt === "string" ? Date.parse(rowUpdatedAt) : Number.NaN;
  return Number.isFinite(draftTime) && Number.isFinite(rowTime) && draftTime > rowTime;
}

/**
 * A draft restored together with its listing row. The row holds what the last
 * «Weiter» saved. A draft saved after it holds the seller's newer work (a
 * photo, a price, a plan changed without «Weiter»), which wins over the row,
 * except for the row's own state. An older draft gives way to the row.
 */
export function restoredListingPatch(params: {
  draft: Partial<ListingData>;
  draftUpdatedAt: unknown;
  listing: unknown;
  prev: ListingData;
}): Partial<ListingData> {
  const { draft, draftUpdatedAt, listing, prev } = params;
  const fromRow = toWizardPatchFromListing(listing, prev);
  const rowUpdatedAt = listing && typeof listing === "object" ? (listing as { updated_at?: unknown }).updated_at : undefined;
  if (!isDraftNewerThanRow(draftUpdatedAt, rowUpdatedAt)) return fromRow;
  const record = draft as Record<string, unknown>;
  const fromDraft = Object.fromEntries(
    SELLER_FIELDS.filter((key) => key in record || PRESET_KEYS.has(key)).map((key) => [key, record[key]])
  );
  return { ...fromRow, ...fromDraft };
}
