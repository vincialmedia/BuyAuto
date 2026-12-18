import type { ListingData } from "@/lib/buyauto/types";
import type { SellerType } from "@/lib/buyauto/listingContract";
import { imagesSchema, planSelectionSchema } from "@/lib/buyauto/schemas";
import { vehicleStepDefaults, vehicleStepSchemaFor } from "./step1/vehicleStepSchema";
import { isDirectPurchaseStepComplete } from "./step2/directPurchaseFinancingSchema";
import { leaseTakeoverFinancingSchema, leaseTakeoverFormDefaults } from "./step2/leaseTakeoverFinancingTypes";

/**
 * Where a restored listing draft reopens, and how far the progress bar may
 * jump forward: the furthest step the seller reached, as long as every step
 * before it still passes the check that step applies before «Weiter». Free of
 * React and Supabase (scripts/test-wizard-resume.ts runs it).
 *
 * The checks per step:
 *   1 Fahrzeug   the form's schema for the seller (vehicleStepSchemaFor with
 *                wizardSellerType) on its starting values, plus what the
 *                submit adds: a location beyond blanks (except legacy
 *                takeovers), and brand, model and title, which the submit
 *                derives and Step 5 publishes.
 *   2 Angebot    the Step 2 form's schema (directPurchaseFinancingSchema, or
 *                leaseTakeoverFinancingSchema for an existing takeover
 *                listing) plus the leasing offer check of its submit.
 *   3 Plan       a plan Step 5 can publish that the seller chose in Step 3
 *                (plan_choice_v2) and planSelectionSchema accepts. Garages
 *                skip this step.
 *   4 Fotos      at least one photo (Step 4's own gate) that imagesSchema
 *                accepts.
 * planSelectionSchema and imagesSchema accept empty input, so on their own
 * they would let a draft without a plan choice or without photos through.
 */

export type WizardStep = 1 | 2 | 3 | 4 | 5;

export const createEmptyListingData = (): ListingData => ({
  id: undefined,
  deal_type: "direct_purchase",
  financing_type: "cash",
  brand: "",
  model: "",
  year: new Date().getFullYear(),
  km: 0,
  body: "",
  fuel: "",
  gearbox: "",
  price_per_month_chf: 0,
  remaining_months: 12,
  deposit_chf: 0,
  contract_end_date: null,
  location: "",
  description: "",
  price_plan: "standard",
  premium: false,
  duration_days: 30,
  plan_price: 0,
  images: [],
  cover_image_index: 0,

  purchase_price_chf: null,

  vin: "",
  power_hp: null,
  drivetrain: "",
  first_registration: null,
  make_id: null,
  model_id: null,
  variant_id: null,

  // The donation fields are deliberately ABSENT from the pristine wizard:
  // Step 3 preselects the CHF 1 donation only when no stored choice exists
  // (donation_enabled === undefined). Predefining them here would make every
  // wizard look like it already carries a "user chose off" decision and the
  // preselect would never activate.
});

export const hasAnyUserInput = (data: ListingData) => {
  const anyData = data as any;

  return Boolean(
    (data.brand && data.brand.trim().length > 0) ||
      (data.model && data.model.trim().length > 0) ||
      (data.body && data.body.trim().length > 0) ||
      (data.fuel && data.fuel.trim().length > 0) ||
      (data.gearbox && data.gearbox.trim().length > 0) ||
      (data.location && data.location.trim().length > 0) ||
      (data.description && data.description.trim().length > 0) ||
      (typeof data.km === "number" && data.km > 0) ||
      (typeof data.price_per_month_chf === "number" && data.price_per_month_chf > 0) ||
      (typeof data.deposit_chf === "number" && data.deposit_chf > 0) ||
      (typeof anyData?.purchase_price_chf === "number" && anyData.purchase_price_chf > 0) ||
      (data.price_plan && data.price_plan !== "standard") ||
      data.premium === true ||
      // donation_amount_chf is deliberately NOT checked: Step 3 preselects a
      // default amount, so it alone never proves the user typed anything.
      (anyData?.donation_enabled === true) ||
      (Array.isArray(data.images) && data.images.length > 0) ||
      (anyData?.leasing_offer?.enabled === true) ||
      (anyData?.leasing_offer?.lease_takeover_offer?.enabled === true)
  );
};

/** Who is listing: a garage account, and whether an existing listing (?edit=) is open. */
export interface WizardSellerOptions {
  isGarage: boolean;
  isEditingExistingListing?: boolean;
}

/**
 * The seller type whose Baujahr rule (yearMinFor) the wizard applies. An
 * existing listing that is edited, once its row is loaded (data.id), keeps
 * the row's seller_type: listings_year_check judges the row by it, and a
 * garage listing stays a garage listing. Otherwise the account decides, as
 * the database does for a new row: a garage account gets the garage rule;
 * guests, private accounts and admins the private rule. A seller_type in the
 * data outside such an edit (a draft, localStorage) is ignored.
 */
export function wizardSellerType(data: Partial<ListingData>, options: WizardSellerOptions): SellerType {
  const rowSellerType = data.seller_type;
  const editsLoadedRow = options.isEditingExistingListing === true && typeof data.id === "string" && data.id.length > 0;
  if (editsLoadedRow && (rowSellerType === "garage" || rowSellerType === "private")) {
    return rowSellerType;
  }
  return options.isGarage ? "garage" : "private";
}

/** The steps in order; garages skip the plan step. */
export function wizardSteps(isGarage: boolean): WizardStep[] {
  return isGarage ? [1, 2, 4, 5] : [1, 2, 3, 4, 5];
}

/** The furthest step stored with the draft, or null for a draft saved before it was stored. */
export function storedFurthestStep(data: Partial<ListingData>): WizardStep | null {
  const step = data.furthest_step;
  return typeof step === "number" && Number.isInteger(step) && step >= 1 && step <= 5 ? (step as WizardStep) : null;
}

// Plans Step 5 publishes; for any other value it asks for a plan first.
const PUBLISHABLE_PLANS: ReadonlySet<string> = new Set(["standard", "extended", "unlimited"]);

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;

function isVehicleStepComplete(data: Partial<ListingData>, sellerType: SellerType): boolean {
  if (!vehicleStepSchemaFor(sellerType).safeParse(vehicleStepDefaults(data)).success) return false;
  if (data.deal_type !== "lease_takeover" && !hasText(data.location)) return false;
  return hasText(data.brand) && hasText(data.model) && hasText(data.title);
}

function isOfferStepComplete(data: Partial<ListingData>, isGarage: boolean): boolean {
  // Step2_LeasingDetails shows the legacy takeover form only for an existing takeover listing.
  if (data.deal_type === "lease_takeover" && Boolean(data.id)) {
    return leaseTakeoverFinancingSchema.safeParse(leaseTakeoverFormDefaults(data)).success;
  }
  return isDirectPurchaseStepComplete(data, { isGarage });
}

function isPlanStepComplete(data: Partial<ListingData>): boolean {
  const plan = data.price_plan as string | undefined;
  if ((data as { plan_choice_v2?: unknown }).plan_choice_v2 !== true) return false;
  if (typeof plan !== "string" || !PUBLISHABLE_PLANS.has(plan)) return false;
  return planSelectionSchema.safeParse({
    price_plan: plan,
    premium: typeof data.premium === "boolean" ? data.premium : undefined,
  }).success;
}

function isPhotoStepComplete(data: Partial<ListingData>): boolean {
  const images = data.images;
  if (!Array.isArray(images) || images.length === 0) return false;
  return imagesSchema.safeParse({
    images,
    cover_image_index: typeof data.cover_image_index === "number" ? data.cover_image_index : undefined,
  }).success;
}

/** True when the seller could leave `step` with «Weiter» given this data. */
export function isWizardStepComplete(step: WizardStep, data: Partial<ListingData>, options: WizardSellerOptions): boolean {
  switch (step) {
    case 1:
      return isVehicleStepComplete(data, wizardSellerType(data, options));
    case 2:
      return isOfferStepComplete(data, options.isGarage);
    case 3:
      return options.isGarage || isPlanStepComplete(data);
    case 4:
      return isPhotoStepComplete(data);
    default:
      return true;
  }
}

/**
 * The step a restored draft opens at: the furthest step reached (stored with
 * the draft; for a draft saved before that, the last step), unless an earlier
 * step fails its check. The first step that fails wins.
 */
export function computeResumeStep(data: Partial<ListingData>, options: WizardSellerOptions): WizardStep {
  const reached = storedFurthestStep(data) ?? 5;
  for (const step of wizardSteps(options.isGarage)) {
    if (step >= reached) return step;
    if (!isWizardStepComplete(step, data, options)) return step;
  }
  return 5;
}

/**
 * The step a draft opens at when it is restored: computeResumeStep, except
 * that photos which stayed in another browser or on another device send the
 * seller to the photo step to add them again.
 */
export function resumeStepForRestore(
  data: Partial<ListingData>,
  options: WizardSellerOptions & { lostPhotos: number }
): WizardStep {
  const step = computeResumeStep(data, options);
  return options.lostPhotos > 0 && step > 4 ? 4 : step;
}

// Empty, null and missing count as the same; numbers also when typed as text.
function normalizeStepValue(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value.trim());
  if (Array.isArray(value)) return value.map(normalizeStepValue);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, normalizeStepValue(item)] as const)
        .filter(([, item]) => item !== null)
        .sort(([a], [b]) => a.localeCompare(b))
    );
  }
  return value;
}

/**
 * Step 1's names and title, derived from make, model, variant and suffix
 * (compared on their own) and from catalogs that can finish loading while
 * the step is open.
 */
export const DERIVED_STEP_KEYS = ["brand", "model", "title"] as const;

/**
 * True when the open step's values (its draft snapshot) differ from an
 * earlier snapshot of the same step. A step keeps its input in its own form
 * until «Weiter», so a progress-bar jump forward would drop a change. Covers
 * click-only controls (plan cards, switches, pickers) that fire no input
 * event. Both sides come from the same snapshot, so values the step shows
 * differently from how «Weiter» saves them compare equal.
 */
export function hasUnsavedStepInput(
  live: Partial<ListingData>,
  before: Partial<ListingData>,
  ignoreKeys: readonly string[] = []
): boolean {
  const liveRecord = live as Record<string, unknown>;
  const beforeRecord = before as Record<string, unknown>;
  return Array.from(new Set([...Object.keys(liveRecord), ...Object.keys(beforeRecord)]))
    .filter((key) => !ignoreKeys.includes(key))
    .some(
      (key) => JSON.stringify(normalizeStepValue(liveRecord[key])) !== JSON.stringify(normalizeStepValue(beforeRecord[key]))
    );
}
