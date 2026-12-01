import { useMemo } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue } from "react-hook-form";

import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { LEASING_MAX_EFFECTIVE_RATE } from "@/lib/buyauto/facts";
import { formatChf, formatPercent, parseSwissNumber } from "@/lib/buyauto/format";
import {
  LEASING_TERM_MAX_MONTHS,
  LEASING_TERM_MIN_MONTHS,
  LESSOR_NAME_MAX_LENGTH,
  VOLLKASKO_OPTIONS,
  leasingExampleQuote,
  leasingExampleSentences,
  leasingRateCheck,
  leasingTermsFromOffer,
  type VollkaskoOption,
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

const VOLLKASKO_LABEL: Record<VollkaskoOption, string> = {
  required_not_included: "Obligatorisch, nicht in der Rate inbegriffen",
  not_included: "Nicht in der Rate inbegriffen",
  included: "In der Rate inbegriffen",
};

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
 */
function NumberField(props: {
  id: string;
  label: string;
  hint?: string;
  register: UseFormRegister<any>;
  error: unknown;
  suffix?: string;
}) {
  const { id, label, hint, register, error, suffix } = props;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          {...register(id, { setValueAs: parseSwissNumber })}
          className={suffix ? `${inputClass} pr-16` : inputClass}
        />
        {suffix ? (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-neutral-500 font-light">{suffix}</span>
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
  // How the rate entered relates to the figures (a rate below them is already a field error).
  const rateCheck = useMemo(() => (terms ? leasingRateCheck(terms) : null), [terms]);

  const priceLabel = purchasePriceChf > 0 ? formatChf(purchasePriceChf) : "dem Direktkaufpreis oben";

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-neutral-200/60 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-neutral-900">Leasing anbieten</p>
          <p className="text-sm text-neutral-600">
            Käufer sehen auf der Detailseite das Rechnungsbeispiel deiner Leasinggesellschaft und einen Rechner für eine
            höhere Anzahlung.
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            Übernimm die Werte aus der Offerte der Leasinggesellschaft für dieses Auto und diesen Preis.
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

          <NumberField
            id="interest_rate_pct"
            label="Effektiver Jahreszins (%) *"
            hint={`Höchstens ${formatPercent(LEASING_MAX_EFFECTIVE_RATE.pct, 0)} (gesetzlicher Höchstzinssatz, SR 221.214.111, ${LEASING_MAX_EFFECTIVE_RATE.source.stand}).`}
            register={anyRegister}
            error={anyErrors.interest_rate_pct}
          />

          <NumberField
            id="leasing_term_months"
            label="Laufzeit (Monate) *"
            hint={`Zwischen ${LEASING_TERM_MIN_MONTHS} und ${LEASING_TERM_MAX_MONTHS} Monaten.`}
            register={anyRegister}
            error={anyErrors.leasing_term_months}
          />

          <NumberField
            id="leasing_km_per_year"
            label="Fahrleistung (km pro Jahr) *"
            register={anyRegister}
            error={anyErrors.leasing_km_per_year}
            suffix="km"
          />

          <NumberField
            id="leasing_monthly_rate_chf"
            label="Leasingrate pro Monat *"
            hint="Bei einer 1. grossen Rate die Rate ab dem 2. Monat."
            register={anyRegister}
            error={anyErrors.leasing_monthly_rate_chf}
            suffix="CHF"
          />

          <NumberField
            id="leasing_first_rate_chf"
            label="1. grosse Rate (optional)"
            hint="Nur wenn die Offerte eine erhöhte erste Zahlung hat. Nennt sie eine Sonderzahlung oder Anzahlung zusätzlich zur ersten Monatsrate, trag beide zusammen ein."
            register={anyRegister}
            error={anyErrors.leasing_first_rate_chf}
            suffix="CHF"
          />

          <NumberField
            id="leasing_residual_chf"
            label="Restwert *"
            register={anyRegister}
            error={anyErrors.leasing_residual_chf}
            suffix="CHF"
          />

          <NumberField
            id="leasing_deposit_chf"
            label="Kaution *"
            hint="0, wenn die Offerte keine Kaution verlangt."
            register={anyRegister}
            error={anyErrors.leasing_deposit_chf}
            suffix="CHF"
          />

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="leasing_vollkasko" className="text-sm font-medium text-neutral-700">
              Vollkaskoversicherung *
            </Label>
            <Select
              value={vollkasko ?? ""}
              onValueChange={(value) => setValue("leasing_vollkasko" as any, value as any, { shouldDirty: true, shouldValidate: true })}
            >
              <SelectTrigger id="leasing_vollkasko" className="bg-white border border-neutral-200/60 md:max-w-md">
                <SelectValue placeholder="Wie steht es in der Offerte?" />
              </SelectTrigger>
              <SelectContent>
                {VOLLKASKO_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {VOLLKASKO_LABEL[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError error={anyErrors.leasing_vollkasko} />
          </div>

          <div className="md:col-span-2 flex items-start gap-3">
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
                Die Werte stammen aus der Offerte der Leasinggesellschaft für den Barzahlungspreis von {priceLabel}. *
              </Label>
              <p className="text-xs text-neutral-500">
                Änderst du später den Preis, zeigt BuyAuto keine Leasingrate mehr, bis du die Werte für den neuen Preis
                einträgst.
              </p>
              <FieldError error={anyErrors.leasing_confirmed} />
            </div>
          </div>

          <div className="md:col-span-2 rounded-2xl border border-red-200/60 bg-gradient-to-br from-red-50/50 via-white to-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-neutral-900">So sehen Käufer das Rechnungsbeispiel</p>
            {terms ? (
              <div className="mt-3 space-y-2 text-sm text-neutral-800 leading-relaxed">
                {leasingExampleSentences(leasingExampleQuote(terms)).map((sentence) => (
                  <p key={sentence}>{sentence}</p>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-neutral-500">
                Sobald alle Felder gültig ausgefüllt sind, erscheint hier das Rechnungsbeispiel.
              </p>
            )}

            {terms && rateCheck && !rateCheck.fits && rateCheck.fitsInArrears && (
              <p className="mt-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-700">
                Die Werte passen zu Raten, die jeweils am Monatsende fällig sind. Das Rechnungsbeispiel erscheint wie
                eingetragen, den Rechner für eine höhere Anzahlung zeigt BuyAuto dazu nicht.
              </p>
            )}
            {terms && rateCheck && !rateCheck.fits && !rateCheck.fitsInArrears && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {rateCheck.impliedPct !== null
                  ? `Kontrolle: Barzahlungspreis, Raten und Restwert ergeben einen effektiven Jahreszins von ${formatPercent(rateCheck.impliedPct)}, eingetragen sind ${formatPercent(terms.effectiveRatePct)}.`
                  : "Kontrolle: Zu diesen Werten passt kein Zinssatz."}{" "}
                Steht der Zins so in der Offerte, zum Beispiel wegen Gebühren, kannst du weiterfahren; den Rechner für eine
                höhere Anzahlung zeigt BuyAuto dann nicht. Sonst prüfe die Werte mit der Offerte.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
