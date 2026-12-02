import { z } from "zod";

import { normalizeContractEndDate } from "@/lib/buyauto/contractEndDate";
import {
  cleanLeasingOfferFields,
  cleanLessorName,
  leasingOfferIssues,
  type LeasingOfferField,
  type LeasingOfferInput,
} from "@/lib/buyauto/leasingExample";
import type { ListingData } from "@/lib/buyauto/types";

/**
 * Step 2 (Direktkauf, with an optional Leasingübernahme or garage leasing
 * offer): the form's schema, its values from the wizard data and the helpers
 * both use. Moved here unchanged from DirectPurchaseFinancingDetails.tsx so
 * that the wizard's resume check (wizardResume.ts) applies exactly the rules
 * the form applies. Free of React and Supabase, so tests can import it.
 */

export type DirectPurchaseFinancingForm = {
  purchase_price_chf?: number;

  lease_takeover_enabled: boolean;
  lease_takeover_price_per_month_chf?: number;
  lease_takeover_remaining_months?: number;
  /** Vertragsende picked in the takeover offer, "yyyy-MM-dd" ("" = none). */
  lease_takeover_contract_end_date?: string;
  lease_takeover_deposit_chf?: number;
  lease_takeover_remaining_km?: number;
  lease_takeover_pickup_canton_code?: string;

  // Garage leasing offer: the lessor's Rechnungsbeispiel, copied from its offer.
  leasing_enabled: boolean;
  lessor_name?: string;
  interest_rate_pct?: number;
  leasing_term_months?: number;
  leasing_km_per_year?: number;
  leasing_monthly_rate_chf?: number;
  leasing_first_rate_chf?: number;
  leasing_residual_chf?: number;
  leasing_deposit_chf?: number;
  leasing_vollkasko?: string;
  /** Form only: the figures are the lessor's for the current price. */
  leasing_confirmed: boolean;
};

export function toNumberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return parsed;
}

/** The Kaufpreis as Step 2 saves it: whole francs, or none for an empty field (the form shows 0 then). */
export function cleanPurchasePriceChf(value: unknown): number | undefined {
  const raw = toNumberOrUndefined(value) ?? 0;
  return raw > 0 ? Math.round(raw) : undefined;
}

/**
 * A finite number, else undefined. Unlike toNumberOrUndefined, null and ""
 * stay undefined: a leasing field left empty in a draft must come back empty,
 * never as 0.
 */
function finiteOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function roundTwoDecimals(value: number | undefined): number | undefined {
  return value === undefined ? undefined : Math.round(value * 100) / 100;
}

/**
 * The leasing offer as the form holds it, in the stored field names. Empty
 * fields stay out instead of becoming 0. The Barzahlungspreis goes in only
 * with priceConfirmed: the garage confirmed the figures are the lessor's for it.
 */
export function leasingOfferInputFromValues(values: Partial<DirectPurchaseFinancingForm>, priceConfirmed: boolean): LeasingOfferInput {
  const term = finiteOrUndefined(values.leasing_term_months);
  const km = finiteOrUndefined(values.leasing_km_per_year);
  const price = finiteOrUndefined(values.purchase_price_chf);
  return {
    lessor_name: cleanLessorName(values.lessor_name),
    interest_rate_pct: roundTwoDecimals(finiteOrUndefined(values.interest_rate_pct)),
    min_term_months: term,
    max_term_months: term,
    km_options: km === undefined ? [] : [km],
    example_price_chf: priceConfirmed && price !== undefined && price > 0 ? Math.round(price) : undefined,
    example_first_rate_chf: roundTwoDecimals(finiteOrUndefined(values.leasing_first_rate_chf)),
    example_monthly_rate_chf: roundTwoDecimals(finiteOrUndefined(values.leasing_monthly_rate_chf)),
    example_residual_chf: roundTwoDecimals(finiteOrUndefined(values.leasing_residual_chf)),
    example_deposit_chf: roundTwoDecimals(finiteOrUndefined(values.leasing_deposit_chf)),
    vollkasko: values.leasing_vollkasko || undefined,
  };
}

/**
 * The enabled leasing offer to store, or null while it is incomplete or not
 * confirmed. The caller adds a takeover offer. The save path checks it again
 * (createListingService).
 */
export function completeLeasingOffer(values: Partial<DirectPurchaseFinancingForm>) {
  const input = leasingOfferInputFromValues(values, values.leasing_confirmed === true);
  if (leasingOfferIssues(input).length > 0) return null;
  return { enabled: true, ...cleanLeasingOfferFields(input) };
}

/**
 * The financing keys the autosave and the draft snapshot write to the wizard.
 * A leasing offer is kept as typed, complete or not, so nothing is lost when the
 * garage steps back. Only the save path writes an offer to the listing, and it
 * refuses an incomplete one (createListingService); Step 1 leaves an unchanged
 * Direktkauf's financing alone (Step1Form), so a half-typed offer can't block it.
 * The cash and takeover keys are the same as before.
 */
export function wizardFinancingPatch(values: Partial<DirectPurchaseFinancingForm>, leaseTakeoverOffer: Record<string, unknown> | undefined) {
  // A Direktkauf has no monthly price of its own; «Weiter» clears it too. A
  // value left from a Leasingübernahme row would make Step 5 publish one.
  if (values.leasing_enabled) {
    const typed = Object.fromEntries(
      Object.entries(leasingOfferInputFromValues(values, values.leasing_confirmed === true)).filter(([, v]) => v !== undefined)
    );
    const offer = completeLeasingOffer(values) ?? { enabled: true, ...typed };
    return {
      financing_type: "leasing",
      leasing_offer: { ...offer, lease_takeover_offer: leaseTakeoverOffer },
      price_per_month_chf: undefined,
    };
  }
  return {
    price_per_month_chf: undefined,
    financing_type: "cash",
    leasing_offer: leaseTakeoverOffer
      ? {
          enabled: false,
          interest_rate_pct: 0,
          down_payment_pct: 0,
          no_down_payment: false,
          min_term_months: 0,
          max_term_months: 0,
          lease_takeover_offer: leaseTakeoverOffer,
        }
      : null,
  };
}

/**
 * The form's leasing fields from the wizard's offer, complete or as typed so
 * far. Only offers of this form (they carry lessor_name); an older offer starts
 * empty. The confirmation carries over only while the price is the one the
 * figures were confirmed for.
 */
function leasingFormDefaults(offer: unknown, currentPriceChf: number | undefined): Partial<DirectPurchaseFinancingForm> & { leasing_confirmed: boolean } {
  const o = offer && typeof offer === "object" ? (offer as Record<string, unknown>) : null;
  if (!o || o.enabled !== true || !("lessor_name" in o)) return { lessor_name: "", leasing_confirmed: false };
  const minTerm = finiteOrUndefined(o.min_term_months);
  const maxTerm = finiteOrUndefined(o.max_term_months);
  const firstRate = finiteOrUndefined(o.example_first_rate_chf);
  const examplePrice = finiteOrUndefined(o.example_price_chf);
  return {
    lessor_name: typeof o.lessor_name === "string" ? o.lessor_name : "",
    interest_rate_pct: finiteOrUndefined(o.interest_rate_pct),
    leasing_term_months: minTerm !== undefined && minTerm === maxTerm ? minTerm : undefined,
    leasing_km_per_year: Array.isArray(o.km_options) ? finiteOrUndefined(o.km_options[0]) : undefined,
    leasing_monthly_rate_chf: finiteOrUndefined(o.example_monthly_rate_chf),
    leasing_first_rate_chf: firstRate !== undefined && firstRate > 0 ? firstRate : undefined,
    leasing_residual_chf: finiteOrUndefined(o.example_residual_chf),
    leasing_deposit_chf: finiteOrUndefined(o.example_deposit_chf),
    leasing_vollkasko: typeof o.vollkasko === "string" ? o.vollkasko : undefined,
    leasing_confirmed:
      examplePrice !== undefined && currentPriceChf !== undefined && examplePrice === Math.round(currentPriceChf),
  };
}

/** Where each offer check shows its message in this form (the price has its own field). */
const LEASING_FORM_FIELD: Record<LeasingOfferField, keyof DirectPurchaseFinancingForm | null> = {
  lessor_name: "lessor_name",
  interest_rate_pct: "interest_rate_pct",
  term_months: "leasing_term_months",
  km_per_year: "leasing_km_per_year",
  monthly_rate_chf: "leasing_monthly_rate_chf",
  first_rate_chf: "leasing_first_rate_chf",
  residual_chf: "leasing_residual_chf",
  deposit_chf: "leasing_deposit_chf",
  vollkasko: "leasing_vollkasko",
  price_chf: null,
};

/** Empty number inputs give NaN (valueAsNumber); read them as not filled in. */
const optionalNumber = z.preprocess(
  (value) => (typeof value === "number" && Number.isNaN(value) ? undefined : value),
  z.number().optional()
);

export const directPurchaseFinancingSchema = z
  .object({
    purchase_price_chf: z.number().optional(),

    lease_takeover_enabled: z.boolean().default(false),
    lease_takeover_price_per_month_chf: z.number().optional(),
    lease_takeover_remaining_months: z.number().optional(),
    lease_takeover_contract_end_date: z.string().optional(),
    lease_takeover_deposit_chf: z.number().optional(),
    lease_takeover_remaining_km: z.number().optional(),
    lease_takeover_pickup_canton_code: z.string().optional(),

    leasing_enabled: z.boolean().default(false),
    lessor_name: z.string().optional(),
    interest_rate_pct: optionalNumber,
    leasing_term_months: optionalNumber,
    leasing_km_per_year: optionalNumber,
    leasing_monthly_rate_chf: optionalNumber,
    leasing_first_rate_chf: optionalNumber,
    leasing_residual_chf: optionalNumber,
    leasing_deposit_chf: optionalNumber,
    leasing_vollkasko: z.string().optional(),
    leasing_confirmed: z.boolean().default(false),
  })
  .superRefine((values, ctx) => {
    if (!values.lease_takeover_enabled) {
      if (values.purchase_price_chf === undefined || !Number.isFinite(values.purchase_price_chf) || values.purchase_price_chf <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["purchase_price_chf"], message: "Kaufpreis ist erforderlich" });
      }
    } else {
      if (
        values.lease_takeover_price_per_month_chf === undefined ||
        !Number.isFinite(values.lease_takeover_price_per_month_chf) ||
        values.lease_takeover_price_per_month_chf <= 0
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lease_takeover_price_per_month_chf"], message: "Monatliche Rate ist erforderlich" });
      }

      if (
        values.lease_takeover_remaining_months === undefined ||
        !Number.isFinite(values.lease_takeover_remaining_months) ||
        values.lease_takeover_remaining_months <= 0
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lease_takeover_remaining_months"], message: "Restlaufzeit ist erforderlich" });
      }

      if (values.lease_takeover_deposit_chf === undefined || !Number.isFinite(values.lease_takeover_deposit_chf) || values.lease_takeover_deposit_chf < 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lease_takeover_deposit_chf"], message: "Kaution ist erforderlich" });
      }

      if (values.lease_takeover_remaining_km !== undefined) {
        const km = Number(values.lease_takeover_remaining_km);
        if (!Number.isFinite(km) || km < 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lease_takeover_remaining_km"], message: "Verbleibende KM muss mindestens 0 sein" });
        }
      }
    }

    if (!values.leasing_enabled) return;

    // The same checks as the save path and the listing page (leasingExample.ts).
    for (const issue of leasingOfferIssues(leasingOfferInputFromValues(values, true))) {
      const field = LEASING_FORM_FIELD[issue.field];
      if (field) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: issue.message });
    }
    if (values.leasing_confirmed !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["leasing_confirmed"],
        message: "Bitte bestätige, dass die Werte aus der Offerte für diesen Preis stammen",
      });
    }
  });

/**
 * The form's starting values for the wizard data (its defaultValues): the
 * stored offer and price, as the form shows them when Step 2 opens.
 */
export function directPurchaseFormDefaults(data: Partial<ListingData>): DirectPurchaseFinancingForm {
  const existingOffer = (data as unknown as { leasing_offer?: any | null }).leasing_offer ?? null;
  const existingTakeover = existingOffer?.lease_takeover_offer ?? null;
  // A Leasing offer is garage-only. The initial value is still derived purely
  // from the listing data (the profile may not be resolved when the form
  // initializes); the form strips it once a non-garage role is known.
  const leasingEnabledInitial =
    data.deal_type === "direct_purchase" && data.financing_type === "leasing" && existingOffer?.enabled === true;

  return {
    // The monthly-price fallback covers legacy rows where the purchase price
    // was mis-slotted into price_per_month_chf. With an enabled takeover
    // offer that column mirrors the offer's monthly rate instead — never a
    // Kaufpreis — so the fallback must not apply.
    purchase_price_chf:
      toNumberOrUndefined((data as unknown as { purchase_price_chf?: unknown }).purchase_price_chf) ??
      (existingTakeover?.enabled === true ? undefined : toNumberOrUndefined(data.price_per_month_chf)) ??
      0,

    lease_takeover_enabled: existingTakeover?.enabled === true,
    lease_takeover_price_per_month_chf: toNumberOrUndefined(existingTakeover?.price_per_month_chf) ?? 0,
    lease_takeover_remaining_months: toNumberOrUndefined(existingTakeover?.remaining_months) ?? 0,
    // Editing / resuming: show the stored contract end in the picker.
    lease_takeover_contract_end_date:
      existingTakeover?.enabled === true ? (normalizeContractEndDate(data.contract_end_date) ?? "") : "",
    lease_takeover_deposit_chf: toNumberOrUndefined(existingTakeover?.deposit_chf) ?? 0,
    lease_takeover_remaining_km: toNumberOrUndefined(existingTakeover?.remaining_km) ?? 0,
    // UI field removed; keep empty for backward compatibility, but we don't rely on it.
    lease_takeover_pickup_canton_code: "",

    // Every leasing figure comes from the lessor's offer: no defaults. A
    // half-typed offer comes back as typed (wizardFinancingPatch).
    leasing_enabled: leasingEnabledInitial,
    ...leasingFormDefaults(existingOffer, toNumberOrUndefined((data as unknown as { purchase_price_chf?: unknown }).purchase_price_chf)),
  };
}

/**
 * True when Step 2 would let the seller continue with this data: the schema
 * passes on the form's starting values, and an enabled leasing offer is
 * complete (the extra check in the form's submit). For anyone but a garage the
 * form switches the leasing offer off, so it is left out here as well.
 */
export function isDirectPurchaseStepComplete(data: Partial<ListingData>, options: { isGarage: boolean }): boolean {
  const values = directPurchaseFormDefaults(data);
  if (!options.isGarage) values.leasing_enabled = false;
  if (!directPurchaseFinancingSchema.safeParse(values).success) return false;
  return !values.leasing_enabled || completeLeasingOffer(values) !== null;
}
