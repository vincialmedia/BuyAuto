import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/router";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useWizard } from "../ListingWizard";
import {
  attributionFieldsFromWizard,
  createOrUpdateListing,
  vehicleCoreFieldsFromWizard,
  type ListingUpdatePayload,
} from "@/services/createListingService";
import { updateListingDraft } from "@/services/listingDraftService";
import { contractEndDateForListingWrite, normalizeContractEndDate } from "@/lib/buyauto/contractEndDate";
import {
  cleanLeasingOfferFields,
  cleanLessorName,
  leasingOfferIssues,
  type LeasingOfferField,
  type LeasingOfferInput,
} from "@/lib/buyauto/leasingExample";
import type { LeasingOffer } from "@/lib/buyauto/types";

import { LeaseTakeoverOfferSection, type LeaseTakeoverOfferFormValues } from "./LeaseTakeoverOfferSection";
import { GarageLeasingOfferSection, type GarageLeasingOfferFormValues } from "./GarageLeasingOfferSection";

type DirectPurchaseFinancingForm = {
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

function toNumberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return parsed;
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
function leasingOfferInputFromValues(values: Partial<DirectPurchaseFinancingForm>, priceConfirmed: boolean): LeasingOfferInput {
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
function completeLeasingOffer(values: Partial<DirectPurchaseFinancingForm>) {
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
function wizardFinancingPatch(values: Partial<DirectPurchaseFinancingForm>, leaseTakeoverOffer: Record<string, unknown> | undefined) {
  if (values.leasing_enabled) {
    const typed = Object.fromEntries(
      Object.entries(leasingOfferInputFromValues(values, values.leasing_confirmed === true)).filter(([, v]) => v !== undefined)
    );
    const offer = completeLeasingOffer(values) ?? { enabled: true, ...typed };
    return { financing_type: "leasing", leasing_offer: { ...offer, lease_takeover_offer: leaseTakeoverOffer } };
  }
  return {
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

function getMileageKmFromWizardData(data: unknown): number | null {
  const anyData = data as any;
  const kmNum = Number(anyData?.km ?? anyData?.mileage ?? anyData?.mileage_km);
  if (!Number.isFinite(kmNum) || kmNum < 0) return null;
  return kmNum;
}

function getErrorDetailsForToast(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === "string") return error;

  if (typeof error === "object") {
    const anyErr = error as any;

    const message = typeof anyErr?.message === "string" ? anyErr.message : null;
    const details = typeof anyErr?.details === "string" ? anyErr.details : null;
    const hint = typeof anyErr?.hint === "string" ? anyErr.hint : null;
    const code = typeof anyErr?.code === "string" ? anyErr.code : null;

    const parts = [message, details, hint, code ? `Code: ${code}` : null].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  }

  return null;
}

function focusFirstInvalidField<T extends Record<string, any>>(errors: FieldErrors<T>) {
  const firstKey = Object.keys(errors ?? {})[0];
  if (!firstKey) return;

  const byName = document.querySelector(`[name="${firstKey}"]`) as HTMLElement | null;
  const byId = document.getElementById(firstKey);

  const el = byName ?? byId;
  if (!el) return;

  if (typeof (el as any).focus === "function") {
    (el as any).focus();
  }

  if (typeof (el as any).scrollIntoView === "function") {
    (el as any).scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function normalizeCantonCode(value: unknown): string | null {
  const v = String(value ?? "").trim().toUpperCase();
  if (!v) return null;
  if (v.length !== 2) return null;
  return v;
}

const directPurchaseFinancingSchema = z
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

export function DirectPurchaseFinancingDetails() {
  const { data, updateData, nextStep, prevStep, draftId, persistDraft, registerDraftSnapshotter } = useWizard();
  const { user, profile, profileLoading } = useAuth();
  const { toast } = useToast();
  const router = useRouter();

  const isGarage = profile?.role === "garage";
  const isEditingExistingListing = typeof router.query.edit === "string" && router.query.edit.length > 0;
  const nextLabel = isGarage ? "Weiter zu Fotos" : "Weiter zu Plan-Auswahl";

  const existingOffer = useMemo(() => {
    const anyData = data as unknown as { leasing_offer?: any | null };
    return anyData.leasing_offer ?? null;
  }, [data]);

  const existingTakeover = existingOffer?.lease_takeover_offer ?? null;

  // A Leasing offer is garage-only. The initial value is still derived purely
  // from the listing data (the profile may not be resolved when the form
  // initializes); the effect below strips it once a non-garage role is known.
  const leasingEnabledInitial =
    data.deal_type === "direct_purchase" &&
    data.financing_type === "leasing" &&
    existingOffer?.enabled === true;

  const [hasMounted, setHasMounted] = useState(false);
  const [isUpdatingListing, setIsUpdatingListing] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    setHasMounted(true);
  }, []);

  const step1CantonCode = useMemo(() => normalizeCantonCode((data as any)?.canton_code), [data]);

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
    setValue,
    trigger,
    clearErrors,
    getValues,
  } = useForm<DirectPurchaseFinancingForm>({
    resolver: zodResolver(directPurchaseFinancingSchema),
    defaultValues: {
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
    },
    mode: "onBlur",
  });

  const leasingEnabled = Boolean(watch("leasing_enabled"));
  const leaseTakeoverEnabled = Boolean(watch("lease_takeover_enabled"));

  // The leasing offer as typed so far, for the Rechnungsbeispiel preview and its check.
  const watchedPurchasePrice = watch("purchase_price_chf");
  const watchedLessorName = watch("lessor_name");
  const watchedInterestRatePct = watch("interest_rate_pct");
  const watchedTermMonths = watch("leasing_term_months");
  const watchedKmPerYear = watch("leasing_km_per_year");
  const watchedMonthlyRateChf = watch("leasing_monthly_rate_chf");
  const watchedFirstRateChf = watch("leasing_first_rate_chf");
  const watchedResidualChf = watch("leasing_residual_chf");
  const watchedDepositChf = watch("leasing_deposit_chf");
  const watchedVollkasko = watch("leasing_vollkasko");
  const watchedConfirmed = watch("leasing_confirmed") === true;
  const previewLeasingOffer = useMemo(
    () =>
      leasingEnabled
        ? {
            enabled: true,
            ...leasingOfferInputFromValues(
              {
                purchase_price_chf: watchedPurchasePrice,
                lessor_name: watchedLessorName,
                interest_rate_pct: watchedInterestRatePct,
                leasing_term_months: watchedTermMonths,
                leasing_km_per_year: watchedKmPerYear,
                leasing_monthly_rate_chf: watchedMonthlyRateChf,
                leasing_first_rate_chf: watchedFirstRateChf,
                leasing_residual_chf: watchedResidualChf,
                leasing_deposit_chf: watchedDepositChf,
                leasing_vollkasko: watchedVollkasko,
              },
              true
            ),
          }
        : null,
    [
      leasingEnabled,
      watchedDepositChf,
      watchedFirstRateChf,
      watchedInterestRatePct,
      watchedKmPerYear,
      watchedLessorName,
      watchedMonthlyRateChf,
      watchedPurchasePrice,
      watchedResidualChf,
      watchedTermMonths,
      watchedVollkasko,
    ]
  );

  // A new price needs the lessor's figures for that price: the confirmation goes.
  const lastPurchasePriceRef = useRef(watchedPurchasePrice);
  useEffect(() => {
    if (lastPurchasePriceRef.current === watchedPurchasePrice) return;
    lastPurchasePriceRef.current = watchedPurchasePrice;
    if (getValues("leasing_confirmed")) setValue("leasing_confirmed", false, { shouldValidate: false });
  }, [getValues, setValue, watchedPurchasePrice]);

  useEffect(() => {
    if (!hasMounted) return;

    let t: ReturnType<typeof setTimeout> | null = null;

    const subscription = watch((values) => {
      if (t) clearTimeout(t);

      t = setTimeout(() => {
        const leaseTakeoverEnabledNow = Boolean((values as any)?.lease_takeover_enabled);

        const takeoverPickupCanton = step1CantonCode ?? "XX";

        const purchasePriceChfRaw = toNumberOrUndefined((values as any)?.purchase_price_chf) ?? 0;
        const purchasePriceChfClean = purchasePriceChfRaw > 0 ? Math.round(purchasePriceChfRaw) : undefined;

        const leaseTakeoverOffer =
          leaseTakeoverEnabledNow === true
            ? {
                enabled: true,
                price_per_month_chf: Math.round(toNumberOrUndefined((values as any)?.lease_takeover_price_per_month_chf) ?? 0),
                remaining_months: Math.floor(toNumberOrUndefined((values as any)?.lease_takeover_remaining_months) ?? 0),
                deposit_chf: Math.round(toNumberOrUndefined((values as any)?.lease_takeover_deposit_chf) ?? 0),
                remaining_km: toNumberOrUndefined((values as any)?.lease_takeover_remaining_km),
                pickup_canton_code: takeoverPickupCanton,
              }
            : undefined;

        const financingPatch = wizardFinancingPatch(values as Partial<DirectPurchaseFinancingForm>, leaseTakeoverOffer);

        updateData({
          deal_type: "direct_purchase",
          ...financingPatch,
          purchase_price_chf: purchasePriceChfClean,
          contract_end_date: leaseTakeoverEnabledNow
            ? normalizeContractEndDate(values?.lease_takeover_contract_end_date)
            : null,
        } as any);
      }, 250);
    });

    return () => {
      subscription.unsubscribe();
      if (t) clearTimeout(t);
    };
  }, [hasMounted, step1CantonCode, updateData, watch]);

  useEffect(() => {
    registerDraftSnapshotter(() => {
      const values = getValues();

      const leaseTakeoverEnabledNow = Boolean(values.lease_takeover_enabled);

      const purchasePriceChf =
        typeof values.purchase_price_chf === "number" && Number.isFinite(values.purchase_price_chf)
          ? values.purchase_price_chf
          : undefined;

      const takeoverPickupCanton = step1CantonCode ?? "XX";

      const leaseTakeoverOffer =
        leaseTakeoverEnabledNow === true
          ? {
              enabled: true,
              price_per_month_chf: Math.round(toNumberOrUndefined(values.lease_takeover_price_per_month_chf) ?? 0),
              remaining_months: Math.floor(toNumberOrUndefined(values.lease_takeover_remaining_months) ?? 0),
              deposit_chf: Math.round(toNumberOrUndefined(values.lease_takeover_deposit_chf) ?? 0),
              remaining_km: toNumberOrUndefined(values.lease_takeover_remaining_km),
              pickup_canton_code: takeoverPickupCanton,
            }
          : undefined;

      const financingPatch = wizardFinancingPatch(values, leaseTakeoverOffer);

      return {
        deal_type: "direct_purchase",
        ...financingPatch,
        purchase_price_chf: purchasePriceChf,
        contract_end_date: leaseTakeoverEnabledNow
          ? normalizeContractEndDate(values.lease_takeover_contract_end_date)
          : null,
      } as any;
    });

    return () => {
      registerDraftSnapshotter(() => ({}));
    };
  }, [getValues, registerDraftSnapshotter, step1CantonCode]);

  // Mutual exclusivity: a Direktkauf can add EITHER a Leasing offer OR a
  // Leasingübernahme offer, never both. Detect which switch just turned on (rising
  // edge) and turn the other off. Setting a flag false re-runs this effect but nothing
  // "rises" on that pass, so there's no loop.
  const prevLeasingEnabled = useRef(leasingEnabled);
  const prevLeaseTakeoverEnabled = useRef(leaseTakeoverEnabled);
  useEffect(() => {
    const leasingRose = leasingEnabled && !prevLeasingEnabled.current;
    const takeoverRose = leaseTakeoverEnabled && !prevLeaseTakeoverEnabled.current;

    if (leasingRose && leaseTakeoverEnabled) {
      setValue("lease_takeover_enabled", false, { shouldValidate: false });
    } else if (takeoverRose && leasingEnabled) {
      setValue("leasing_enabled", false, { shouldValidate: false });
    }

    prevLeasingEnabled.current = leasingEnabled;
    prevLeaseTakeoverEnabled.current = leaseTakeoverEnabled;
  }, [leasingEnabled, leaseTakeoverEnabled, setValue]);

  // Leasing offers are garage-only. Private sellers never see the section, but
  // a draft or listing loaded from before this restriction can still carry
  // leasing_enabled=true — turn it off so the hidden section can neither block
  // validation nor publish a leasing offer.
  useEffect(() => {
    if (profileLoading || isGarage) return;
    // A signed-in user with no resolved profile (fetch failed, still settling)
    // must not be treated as non-garage: stripping here plus the autosave that
    // follows would silently destroy a garage listing's leasing offer. Guests
    // have no garage role in this session, so stripping is safe for them.
    if (user && !profile) return;
    if (getValues("leasing_enabled")) {
      setValue("leasing_enabled", false, { shouldValidate: false });
    }
  }, [getValues, isGarage, profile, profileLoading, setValue, user]);

  useEffect(() => {
    if (leaseTakeoverEnabled) return;

    clearErrors([
      "lease_takeover_price_per_month_chf",
      "lease_takeover_remaining_months",
      "lease_takeover_deposit_chf",
      "lease_takeover_remaining_km",
      "lease_takeover_pickup_canton_code",
    ] as any);

    setValue("lease_takeover_price_per_month_chf", 0, { shouldValidate: false });
    setValue("lease_takeover_remaining_months", 0, { shouldValidate: false });
    setValue("lease_takeover_deposit_chf", 0, { shouldValidate: false });
    setValue("lease_takeover_remaining_km", 0, { shouldValidate: false });
    setValue("lease_takeover_pickup_canton_code", "", { shouldValidate: false });
    if (getValues("lease_takeover_contract_end_date")) {
      setValue("lease_takeover_contract_end_date", "", { shouldValidate: false });
    }

    const currentOffer = (data as any)?.leasing_offer;
    if (currentOffer?.lease_takeover_offer) {
      const nextOffer = { ...currentOffer };
      delete nextOffer.lease_takeover_offer;

      // The contract end date belongs to the takeover offer and goes with it.
      if (!leasingEnabled) {
        updateData({ leasing_offer: null, contract_end_date: null });
      } else {
        updateData({ leasing_offer: nextOffer, contract_end_date: null });
      }
    }
  }, [clearErrors, data, getValues, leaseTakeoverEnabled, leasingEnabled, setValue, updateData]);

  useEffect(() => {
    if (leasingEnabled) return;

    clearErrors([
      "lessor_name",
      "interest_rate_pct",
      "leasing_term_months",
      "leasing_km_per_year",
      "leasing_monthly_rate_chf",
      "leasing_first_rate_chf",
      "leasing_residual_chf",
      "leasing_deposit_chf",
      "leasing_vollkasko",
      "leasing_confirmed",
    ] as any);
  }, [clearErrors, leasingEnabled]);

  const purchasePriceChf = toNumberOrUndefined(watch("purchase_price_chf")) ?? 0;

  const onSubmit = async (formData: DirectPurchaseFinancingForm) => {
    setSubmitAttempted(true);
    setSubmitError(null);

    setIsUpdatingListing(true);
    try {
      const purchasePriceChfRaw = typeof formData.purchase_price_chf === "number" ? formData.purchase_price_chf : 0;
      const purchasePriceChfClean = purchasePriceChfRaw > 0 ? Math.round(purchasePriceChfRaw) : null;

      const takeoverPickupCanton = step1CantonCode ?? "XX";

      const leaseTakeoverOffer =
        formData.lease_takeover_enabled === true
          ? {
              enabled: true,
              price_per_month_chf: Math.round(Number(formData.lease_takeover_price_per_month_chf)),
              remaining_months: Math.floor(Number(formData.lease_takeover_remaining_months)),
              deposit_chf: Math.round(Number(formData.lease_takeover_deposit_chf)),
              remaining_km:
                typeof formData.lease_takeover_remaining_km === "number" && Number.isFinite(formData.lease_takeover_remaining_km)
                  ? Math.round(Number(formData.lease_takeover_remaining_km))
                  : undefined,
              pickup_canton_code: takeoverPickupCanton,
            }
          : undefined;

      // The schema above already checked the leasing offer and its confirmation.
      const completeOffer = leasingEnabled ? completeLeasingOffer(formData) : null;
      if (leasingEnabled && !completeOffer) {
        throw new Error("Leasing-Angebot: Bitte prüfe die Angaben aus der Offerte.");
      }
      const leasingOffer =
        leasingEnabled && completeOffer
          ? ({ ...completeOffer, lease_takeover_offer: leaseTakeoverOffer } as LeasingOffer)
          : leaseTakeoverOffer
            ? {
                enabled: false,
                interest_rate_pct: 0,
                down_payment_pct: 0,
                no_down_payment: false,
                min_term_months: 0,
                max_term_months: 0,
                lease_takeover_offer: leaseTakeoverOffer,
              }
            : null;

      // Vertragsende of the takeover offer: kept in wizard state (guests and
      // garages save it only at Step 5) and sent with this save.
      const contractEndDate =
        formData.lease_takeover_enabled === true
          ? normalizeContractEndDate(formData.lease_takeover_contract_end_date)
          : null;

      const financingPatch: Partial<typeof data> = {
        deal_type: "direct_purchase",
        financing_type: leasingEnabled ? "leasing" : "cash",
        leasing_offer: leasingOffer,
        purchase_price_chf: purchasePriceChfClean ?? undefined,
        price_per_month_chf: undefined,
        contract_end_date: contractEndDate,
      };

      if (!user) {
        // Deferred login: the financing details live in wizard state (mirrored
        // to localStorage) — server writes happen after sign-in at Step 5.
        updateData(financingPatch);
        nextStep();
        return;
      }

      if (isGarage && !isEditingExistingListing) {
        updateData({ ...financingPatch, id: undefined } as any);

        const nextDraftData = {
          ...data,
          ...financingPatch,
        };
        (nextDraftData as any).id = undefined;

        await persistDraft(nextDraftData);

        toast({
          title: "Gespeichert",
          description: "Finanzierungsdetails wurden als Entwurf gespeichert.",
        });

        nextStep();
        return;
      }

      const payload: ListingUpdatePayload = {
        id: data.id,
        deal_type: "direct_purchase",
        financing_type: leasingEnabled ? "leasing" : "cash",
        leasing_offer: leasingOffer,

        brand: data.brand,
        model: data.model,
        year: data.year,
        mileage_km: getMileageKmFromWizardData(data),
        remaining_km: data.remaining_km ?? null,
        fuel: data.fuel,
        gearbox: data.gearbox,
        body: data.body,
        description: data.description,
        location: data.location,
        canton_code: data.canton_code,
        title: data.title,
        // Only persist a plan the user actually chose (Step 3 sets the
        // plan_choice_v2 marker). Writing the scaffold default here made
        // resumed drafts skip the Verlängert default in Step 3, because
        // toWizardPatchFromListing treats any stored plan as a real choice.
        price_plan: (data as any).plan_choice_v2 ? data.price_plan : undefined,
        // premium is a paid entitlement and is never written from the client —
        // see ListingUpdatePayload in createListingService.
        images: data.images,
        cover_image_index: data.cover_image_index,

        // Carry the Step-1 technical fields so this INSERT never drops them (U4).
        ...vehicleCoreFieldsFromWizard(data),
        ...attributionFieldsFromWizard(data),

        purchase_price_chf: purchasePriceChfClean,
        price_per_month_chf: null,
        contract_end_date: contractEndDateForListingWrite({
          deal_type: "direct_purchase",
          leasing_offer: leasingOffer,
          contract_end_date: contractEndDate,
        }),
      };

      const saved = await createOrUpdateListing(payload, user);
      const nextListingId = saved?.id ?? data.id;

      const financingPatchWithId: Partial<typeof data> = {
        ...financingPatch,
        id: nextListingId,
      };

      updateData(financingPatchWithId);

      if (draftId) {
        try {
          await updateListingDraft({
            user,
            draftId,
            data: {
              ...data,
              ...financingPatchWithId,
            },
          });
        } catch {
          // ignore
        }
      }

      toast({
        title: "Gespeichert",
        description: "Finanzierungsdetails wurden gespeichert.",
      });

      nextStep();
    } catch (error) {
      const details = getErrorDetailsForToast(error);
      setSubmitError(details ?? "Unbekannter Fehler.");

      console.error("Error submitting Step 2 (direct purchase):", {
        message: (error as any)?.message,
        code: (error as any)?.code,
        details: (error as any)?.details,
        hint: (error as any)?.hint,
        error,
      });

      toast({
        title: "Fehler beim Speichern",
        description: details
          ? `Finanzierungsdetails konnten nicht gespeichert werden: ${details}`
          : "Finanzierungsdetails konnten nicht gespeichert werden. Bitte prüfe die Angaben und versuche es erneut.",
        variant: "destructive",
      });
    } finally {
      setIsUpdatingListing(false);
    }
  };

  if (profileLoading) {
    return <div className="text-sm text-neutral-600">Lade Profil...</div>;
  }

  return (
    <div className="space-y-8">
      {submitError && (
        <Alert variant="destructive">
          <AlertTitle>Fehler beim Speichern</AlertTitle>
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      )}

      {submitAttempted && Object.keys(errors ?? {}).length > 0 && (
        <Alert variant="destructive">
          <AlertTitle>Bitte prüfe die Angaben</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5 space-y-1">
              {Object.entries(errors ?? {}).map(([key, value]) => {
                const msg = (value as any)?.message as string | undefined;
                if (!msg) return null;
                return <li key={key}>{msg}</li>;
              })}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <form
        onSubmit={handleSubmit(onSubmit, (formErrors) => {
          setSubmitAttempted(true);
          setSubmitError(null);

          focusFirstInvalidField(formErrors);
          toast({
            title: "Bitte prüfe die Angaben",
            description: "Einige Pflichtfelder sind noch nicht korrekt ausgefüllt.",
            variant: "destructive",
          });
        })}
        className="space-y-6"
      >
        <div className="space-y-2">
          <Label htmlFor="purchase_price_chf" className="text-sm font-medium text-neutral-700">
            Direktkauf Preis (CHF) {leaseTakeoverEnabled ? "" : "*"}
          </Label>
          <div className="relative">
            <Input
              id="purchase_price_chf"
              type="text"
              inputMode="numeric"
              {...register("purchase_price_chf", { valueAsNumber: true })}
              placeholder="z.B. 25'900"
              className="bg-white border border-neutral-200/40 hover:border-neutral-300 focus:border-red-500 transition-colors shadow-sm pr-16"
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, "");
                setValue("purchase_price_chf", raw ? parseInt(raw, 10) : (0 as unknown as number), { shouldValidate: true });
                e.target.value = raw;
              }}
              onBlur={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, "");
                if (raw) {
                  e.target.value = new Intl.NumberFormat("de-CH").format(parseInt(raw, 10));
                }
                void trigger("purchase_price_chf");
              }}
              onFocus={(e) => {
                e.target.value = e.target.value.replace(/[^0-9]/g, "");
              }}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-neutral-500 font-light">CHF</span>
          </div>
          {(errors as any)?.purchase_price_chf && <p className="text-sm text-red-500 font-light">{(errors as any).purchase_price_chf.message}</p>}
        </div>

        <LeaseTakeoverOfferSection<LeaseTakeoverOfferFormValues & DirectPurchaseFinancingForm>
          register={register as any}
          setValue={setValue as any}
          watch={watch as any}
          errors={errors as any}
        />

        {isGarage && (
          <GarageLeasingOfferSection<GarageLeasingOfferFormValues & DirectPurchaseFinancingForm>
            register={register as any}
            setValue={setValue as any}
            errors={errors as any}
            hasMounted={hasMounted}
            leasingEnabled={leasingEnabled}
            purchasePriceChf={purchasePriceChf}
            previewOffer={previewLeasingOffer}
            vollkasko={watchedVollkasko}
            confirmed={watchedConfirmed}
          />
        )}

        <div className="flex items-center justify-between pt-2">
          <Button type="button" variant="outline" onClick={prevStep} className="rounded-2xl">
            Zurück
          </Button>
          <Button type="submit" className="rounded-2xl" disabled={isUpdatingListing}>
            {isUpdatingListing ? "Speichern..." : nextLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}