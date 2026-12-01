import { useMemo } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue } from "react-hook-form";

import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { LEASING_MAX_EFFECTIVE_RATE } from "@/lib/buyauto/facts";
import { formatChf, formatPercent, formatSwissInt } from "@/lib/buyauto/format";
import { estimateRestwert } from "@/lib/buyauto/leasingMath";
import {
  LEASING_DOWN_PAYMENT_MAX_PCT,
  LEASING_KM_OPTIONS,
  LEASING_RESIDUAL_MAX_PCT,
  LEASING_RESIDUAL_MIN_PCT,
  LEASING_TERM_MAX_MONTHS,
  LEASING_TERM_MIN_MONTHS,
  LESSOR_NAME_MAX_LENGTH,
  leasingExampleForOffer,
  leasingExampleSentences,
} from "@/lib/buyauto/leasingExample";

export interface GarageLeasingOfferFormValues {
  leasing_enabled: boolean;
  lessor_name?: string;
  interest_rate_pct?: number;
  down_payment_pct?: number;
  no_down_payment: boolean;
  min_term_months?: number;
  max_term_months?: number;
  example_residual_pct?: number;
  vollkasko_required: boolean;
}

export interface ListingInputsForRestwert {
  year: number | null;
  mileageKm: number | null;
}

export interface GarageLeasingOfferSectionProps<T extends GarageLeasingOfferFormValues> {
  register: UseFormRegister<T>;
  setValue: UseFormSetValue<T>;
  errors: FieldErrors<T>;

  hasMounted: boolean;
  leasingEnabled: boolean;

  purchasePriceChf: number;
  listingInputs: ListingInputsForRestwert;

  /** The offer as the form holds it right now, for the preview of the Rechnungsbeispiel. */
  previewOffer: unknown;
  /** Longest term entered (the example's term), or null while it is not a valid term. */
  exampleTermMonths: number | null;
  vollkaskoRequired: boolean;
}

const EXAMPLE_KM_PER_YEAR = LEASING_KM_OPTIONS[0];

const inputClass =
  "bg-white border border-neutral-200/40 hover:border-neutral-300 focus:border-red-500 transition-colors shadow-sm";

function FieldError({ error }: { error: unknown }) {
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" ? <p className="text-sm text-red-500 font-light">{message}</p> : null;
}

export function GarageLeasingOfferSection<T extends GarageLeasingOfferFormValues>(props: GarageLeasingOfferSectionProps<T>) {
  const {
    register,
    setValue,
    errors,
    hasMounted,
    leasingEnabled,
    purchasePriceChf,
    listingInputs,
    previewOffer,
    exampleTermMonths,
    vollkaskoRequired,
  } = props;

  const anyErrors = errors as Record<string, unknown>;

  // BuyAuto's rough estimate for the example, only as a starting point next to the input.
  const restwertEstimate = useMemo(() => {
    if (!hasMounted || !leasingEnabled) return null;
    if (!purchasePriceChf || purchasePriceChf <= 0) return null;
    if (!listingInputs.year || listingInputs.mileageKm === null) return null;
    if (exampleTermMonths === null) return null;

    return estimateRestwert({
      priceChf: purchasePriceChf,
      year: listingInputs.year,
      mileageKm: listingInputs.mileageKm,
      termMonths: exampleTermMonths,
      kmPerYear: EXAMPLE_KM_PER_YEAR,
      currentYear: new Date().getFullYear(),
    });
  }, [exampleTermMonths, hasMounted, leasingEnabled, listingInputs, purchasePriceChf]);

  const example = useMemo(
    () => (hasMounted && leasingEnabled ? leasingExampleForOffer(previewOffer, purchasePriceChf) : null),
    [hasMounted, leasingEnabled, previewOffer, purchasePriceChf]
  );

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-neutral-200/60 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-neutral-900">Leasing anbieten</p>
          <p className="text-sm text-neutral-600">
            Käufer sehen auf der Detailseite ein Rechnungsbeispiel und einen Leasingrechner.
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            Trage die Werte aus der Offerte deiner Leasinggesellschaft für dieses Auto ein.
          </p>
        </div>
        <Switch checked={leasingEnabled} onCheckedChange={(checked) => setValue("leasing_enabled" as any, checked as any)} />
      </div>

      {leasingEnabled && (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="lessor_name" className="text-sm font-medium text-neutral-700">
              Leasinggesellschaft *
            </Label>
            <Input
              id="lessor_name"
              type="text"
              maxLength={LESSOR_NAME_MAX_LENGTH}
              autoComplete="organization"
              placeholder="Firma wie in der Offerte"
              {...register("lessor_name" as any)}
              className={inputClass}
            />
            <p className="text-xs text-neutral-500">Der Name steht im Rechnungsbeispiel, das Käufer sehen.</p>
            <FieldError error={anyErrors.lessor_name} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="interest_rate_pct" className="text-sm font-medium text-neutral-700">
              Effektiver Jahreszins (%) *
            </Label>
            <Input
              id="interest_rate_pct"
              type="number"
              step="0.01"
              min="0.01"
              max={LEASING_MAX_EFFECTIVE_RATE.pct}
              {...register("interest_rate_pct" as any, { valueAsNumber: true })}
              className={inputClass}
            />
            <p className="text-xs text-neutral-500">
              Aus der Offerte, höchstens {formatPercent(LEASING_MAX_EFFECTIVE_RATE.pct, 0)} (gesetzlicher Höchstzinssatz).
            </p>
            <FieldError error={anyErrors.interest_rate_pct} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="down_payment_pct" className="text-sm font-medium text-neutral-700">
              Mindestanzahlung (%) *
            </Label>
            <Input
              id="down_payment_pct"
              type="number"
              step="1"
              min="0"
              max={LEASING_DOWN_PAYMENT_MAX_PCT}
              {...register("down_payment_pct" as any, { valueAsNumber: true })}
              className={inputClass}
            />
            <p className="text-xs text-neutral-500">
              Wird mit der ersten Monatsrate bezahlt. 0 heisst keine Anzahlung; im Rechner können Käufer mehr wählen.
            </p>
            <FieldError error={anyErrors.down_payment_pct} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="min_term_months" className="text-sm font-medium text-neutral-700">
              Mindestlaufzeit (Monate) *
            </Label>
            <Input
              id="min_term_months"
              type="number"
              step="1"
              min={LEASING_TERM_MIN_MONTHS}
              max={LEASING_TERM_MAX_MONTHS}
              {...register("min_term_months" as any, { valueAsNumber: true })}
              className={inputClass}
            />
            <FieldError error={anyErrors.min_term_months} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="max_term_months" className="text-sm font-medium text-neutral-700">
              Maximallaufzeit (Monate) *
            </Label>
            <Input
              id="max_term_months"
              type="number"
              step="1"
              min={LEASING_TERM_MIN_MONTHS}
              max={LEASING_TERM_MAX_MONTHS}
              {...register("max_term_months" as any, { valueAsNumber: true })}
              className={inputClass}
            />
            <p className="text-xs text-neutral-500">
              Zwischen {LEASING_TERM_MIN_MONTHS} und {LEASING_TERM_MAX_MONTHS} Monaten. Das Rechnungsbeispiel rechnet mit der Maximallaufzeit.
            </p>
            <FieldError error={anyErrors.max_term_months} />
          </div>

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="example_residual_pct" className="text-sm font-medium text-neutral-700">
              Restwert im Rechnungsbeispiel (% vom Kaufpreis) *
            </Label>
            <Input
              id="example_residual_pct"
              type="number"
              step="0.01"
              min={LEASING_RESIDUAL_MIN_PCT}
              max={LEASING_RESIDUAL_MAX_PCT}
              {...register("example_residual_pct" as any, { valueAsNumber: true })}
              className={`${inputClass} md:max-w-xs`}
            />
            <p className="text-xs text-neutral-500">
              Der Restwert aus der Offerte deiner Leasinggesellschaft
              {exampleTermMonths !== null
                ? ` für ${exampleTermMonths} Monate und ${formatSwissInt(EXAMPLE_KM_PER_YEAR)} km pro Jahr`
                : ` für die Maximallaufzeit und ${formatSwissInt(EXAMPLE_KM_PER_YEAR)} km pro Jahr`}
              .
            </p>
            {restwertEstimate && (
              <p className="text-xs text-neutral-500">
                Grobe Schätzung von BuyAuto für dieses Auto: {formatPercent(restwertEstimate.residualPct * 100, 0)} (
                {formatChf(restwertEstimate.restwertChf)}). Massgebend ist die Offerte.
              </p>
            )}
            <FieldError error={anyErrors.example_residual_pct} />
          </div>

          <div className="md:col-span-2 flex items-start gap-3">
            <Checkbox
              id="vollkasko_required"
              checked={vollkaskoRequired}
              onCheckedChange={(checked) =>
                setValue("vollkasko_required" as any, (checked === true) as any, { shouldDirty: true })
              }
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="vollkasko_required" className="text-sm font-medium text-neutral-700">
                Vollkaskoversicherung obligatorisch
              </Label>
              <p className="text-xs text-neutral-500">
                Ankreuzen, wenn deine Leasinggesellschaft sie verlangt. Das Rechnungsbeispiel weist dann darauf hin.
              </p>
            </div>
          </div>

          <div className="md:col-span-2 rounded-2xl border border-red-200/60 bg-gradient-to-br from-red-50/50 via-white to-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-neutral-900">So sehen Käufer das Rechnungsbeispiel</p>
            {example ? (
              <div className="mt-3 space-y-2 text-sm text-neutral-800 leading-relaxed">
                {leasingExampleSentences(example).map((sentence) => (
                  <p key={sentence}>{sentence}</p>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-neutral-500">
                Sobald alle Felder gültig ausgefüllt sind, erscheint hier das Rechnungsbeispiel.
              </p>
            )}
            <p className="mt-3 text-xs text-neutral-500">
              Vergleiche Rate und 1. grosse Rate mit der Offerte. Weichen sie ab, prüfe Anzahlung, Laufzeit und Restwert.
              Die Anzahlung wird mit der ersten Monatsrate fällig; zusammen sind sie die 1. grosse Rate.
            </p>
          </div>

          <div className="md:col-span-2">
            <p className="text-xs text-neutral-500">
              Kilometer im Rechner: {LEASING_KM_OPTIONS.map((km) => formatSwissInt(km)).join(", ")} km pro Jahr.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
