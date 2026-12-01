import { useMemo } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue } from "react-hook-form";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";

import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

import { LeasingCard } from "@/components/buyauto/detail/LeasingCalculator";
import { formatChf, formatPercent, parseSwissNumber } from "@/lib/buyauto/format";
import {
  LESSOR_NAME_MAX_LENGTH,
  VOLLKASKO_LABEL,
  VOLLKASKO_OPTIONS,
  leasingRateCheck,
  leasingTermsFromOffer,
} from "@/lib/buyauto/leasingExample";

/** The leasing fields of the offer form; the values come straight from the lessor's offer. */
export interface GarageLeasingOfferFormValues {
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
  /** Form only: the garage confirms the figures are the lessor's for this price. */
  leasing_confirmed: boolean;
}

export interface GarageLeasingOfferSectionProps<T extends GarageLeasingOfferFormValues> {
  register: UseFormRegister<T>;
  setValue: UseFormSetValue<T>;
  errors: FieldErrors<T>;

  hasMounted: boolean;
  leasingEnabled: boolean;

  purchasePriceChf: number;

  /** The offer as the form holds it right now, for the preview and the figures check. */
  previewOffer: unknown;
  vollkasko: string | undefined;
  confirmed: boolean;
}

const inputClass =
  "bg-white border border-neutral-200/40 hover:border-neutral-300 focus:border-red-500 transition-colors shadow-sm";

function FieldError({ error }: { error: unknown }) {
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" ? <p className="text-sm text-red-500 font-light">{message}</p> : null;
}

/**
 * A number field that takes the figures the way a lessor's offer prints them
 * ("3'336.12", "CHF 13'455", "3,99 %"): a text input, read with parseSwissNumber.
 * An empty or unreadable field is NaN, which the form treats as not filled in.
 * CHF goes in front (as in the takeover fields), other units behind.
 */
function NumberField(props: {
  id: string;
  label: string;
  hint?: string;
  register: UseFormRegister<any>;
  error: unknown;
  prefix?: string;
  suffix?: string;
}) {
  const { id, label, hint, register, error, prefix, suffix } = props;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {label}
      </Label>
      <div className="relative">
        {prefix ? (
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-neutral-500 font-medium">{prefix}</span>
        ) : null}
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          {...register(id, { setValueAs: parseSwissNumber })}
          className={cn(inputClass, prefix && "pl-12", suffix && "pr-24")}
        />
        {suffix ? (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-neutral-500">{suffix}</span>
        ) : null}
      </div>
      {hint ? <p className="text-xs text-neutral-500">{hint}</p> : null}
      <FieldError error={error} />
    </div>
  );
}

export function GarageLeasingOfferSection<T extends GarageLeasingOfferFormValues>(props: GarageLeasingOfferSectionProps<T>) {
  const { register, setValue, errors, hasMounted, leasingEnabled, purchasePriceChf, previewOffer, vollkasko, confirmed } = props;

  const anyErrors = errors as Record<string, unknown>;
  const anyRegister = register as unknown as UseFormRegister<any>;

  const terms = useMemo(
    () => (hasMounted && leasingEnabled ? leasingTermsFromOffer(previewOffer) : null),
    [hasMounted, leasingEnabled, previewOffer]
  );
  // A rate below what the figures imply is a field error; above them, only this note.
  const rateCheck = useMemo(() => (terms ? leasingRateCheck(terms) : null), [terms]);
  const rateNote =
    terms && rateCheck && !rateCheck.fits && !rateCheck.fitsInArrears
      ? rateCheck.impliedPct !== null
        ? `Kontrolle: Die Beträge ergeben ${formatPercent(rateCheck.impliedPct)} Zins, eingetragen sind ${formatPercent(terms.effectiveRatePct)}. Steht der Zins so in der Offerte, lass ihn so. Sonst prüf die 1. grosse Rate und die Beträge.`
        : "Kontrolle: Zu diesen Beträgen passt kein Zins. Steht der Zins so in der Offerte, lass ihn so. Sonst prüf die 1. grosse Rate und die Beträge."
      : null;

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-neutral-200/60 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-neutral-900">Leasing anbieten</p>
          <p className="text-sm text-neutral-600">Mit dem Rechnungsbeispiel aus der Offerte deiner Leasinggesellschaft.</p>
        </div>
        <Switch
          checked={leasingEnabled}
          onCheckedChange={(checked) => setValue("leasing_enabled" as any, checked as any)}
          aria-label="Leasing anbieten"
        />
      </div>

      {leasingEnabled && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-5">
            <div className="space-y-2">
              <Label htmlFor="lessor_name" className="text-sm font-medium text-neutral-700">
                Leasinggesellschaft *
              </Label>
              <Input
                id="lessor_name"
                type="text"
                maxLength={LESSOR_NAME_MAX_LENGTH}
                autoComplete="organization"
                {...register("lessor_name" as any)}
                className={inputClass}
              />
              <FieldError error={anyErrors.lessor_name} />
            </div>

            <NumberField
              id="interest_rate_pct"
              label="Effektiver Jahreszins *"
              suffix="%"
              register={anyRegister}
              error={anyErrors.interest_rate_pct}
            />
            <NumberField
              id="leasing_term_months"
              label="Laufzeit *"
              suffix="Monate"
              register={anyRegister}
              error={anyErrors.leasing_term_months}
            />
            <NumberField
              id="leasing_km_per_year"
              label="Fahrleistung *"
              suffix="km pro Jahr"
              register={anyRegister}
              error={anyErrors.leasing_km_per_year}
            />
            <NumberField
              id="leasing_monthly_rate_chf"
              label="Leasingrate pro Monat *"
              prefix="CHF"
              register={anyRegister}
              error={anyErrors.leasing_monthly_rate_chf}
            />
            <NumberField
              id="leasing_first_rate_chf"
              label="1. grosse Rate (optional)"
              hint="Inkl. 1. Monatsrate und Sonderzahlung"
              prefix="CHF"
              register={anyRegister}
              error={anyErrors.leasing_first_rate_chf}
            />
            <NumberField
              id="leasing_residual_chf"
              label="Restwert *"
              prefix="CHF"
              register={anyRegister}
              error={anyErrors.leasing_residual_chf}
            />
            <NumberField
              id="leasing_deposit_chf"
              label="Kaution *"
              prefix="CHF"
              register={anyRegister}
              error={anyErrors.leasing_deposit_chf}
            />
          </div>

          <div className="space-y-2">
            <Label id="leasing_vollkasko_label" className="text-sm font-medium text-neutral-700">
              Vollkasko *
            </Label>
            <RadioGroupPrimitive.Root
              aria-labelledby="leasing_vollkasko_label"
              value={vollkasko ?? ""}
              onValueChange={(value) =>
                setValue("leasing_vollkasko" as any, value as any, { shouldDirty: true, shouldValidate: true })
              }
              className="flex flex-wrap gap-2"
            >
              {VOLLKASKO_OPTIONS.map((option) => (
                <RadioGroupPrimitive.Item
                  key={option}
                  value={option}
                  className="rounded-full border border-neutral-200 bg-white px-4 py-2 text-sm font-medium text-neutral-700 shadow-sm transition-colors hover:border-neutral-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 data-[state=checked]:border-red-500 data-[state=checked]:bg-red-50 data-[state=checked]:text-red-700"
                >
                  {VOLLKASKO_LABEL[option]}
                </RadioGroupPrimitive.Item>
              ))}
            </RadioGroupPrimitive.Root>
            <FieldError error={anyErrors.leasing_vollkasko} />
          </div>

          <div className="flex items-start gap-3">
            <Checkbox
              id="leasing_confirmed"
              checked={confirmed}
              onCheckedChange={(checked) =>
                setValue("leasing_confirmed" as any, (checked === true) as any, { shouldDirty: true, shouldValidate: true })
              }
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="leasing_confirmed" className="text-sm font-medium text-neutral-700">
                Die Werte stammen aus der Offerte für {purchasePriceChf > 0 ? formatChf(purchasePriceChf) : "diesen Preis"}. *
              </Label>
              <FieldError error={anyErrors.leasing_confirmed} />
            </div>
          </div>

          {rateNote && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{rateNote}</p>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Vorschau für Käufer</p>
            {terms ? (
              <LeasingCard terms={terms} className="rounded-2xl bg-neutral-50/60" />
            ) : (
              <p className="rounded-2xl border border-dashed border-neutral-200 px-4 py-6 text-center text-sm text-neutral-500">
                Erscheint, sobald alle Werte ausgefüllt sind.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
