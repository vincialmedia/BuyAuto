import { useId, useMemo, useState } from "react";
import { Calculator, Minus, Plus } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { LEASING_AD_RULES } from "@/lib/buyauto/facts";
import { formatChf, formatChfRappen, formatPercent, formatSwissInt } from "@/lib/buyauto/format";
// Single source of truth for the leasing numbers. Never copy the math inline here.
import {
  downPaymentAtStep,
  leasingCalculatorModel,
  leasingExampleQuote,
  quoteWithDownPayment,
  VOLLKASKO_LABEL,
  type LeasingTerms,
} from "@/lib/buyauto/leasingExample";

function formatAmount(value: number): string {
  return Number.isInteger(value) ? formatChf(value) : formatChfRappen(value);
}

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-neutral-900 break-words">{value}</dd>
      {note ? <dd className="text-xs text-neutral-500">{note}</dd> : null}
    </div>
  );
}

function StepButton(props: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="h-9 w-9 shrink-0 rounded-full border border-neutral-200 bg-white text-neutral-700 flex items-center justify-center shadow-sm transition-colors hover:border-neutral-300 hover:text-neutral-900 disabled:opacity-40 disabled:cursor-not-allowed"
    >
      {props.children}
    </button>
  );
}

export interface LeasingCardProps {
  terms: LeasingTerms;
  /** With the Anzahlung slider (listing page). Off for previews and summaries. */
  interactive?: boolean;
  className?: string;
}

/**
 * The leasing offer of a listing: one big rate, the lessor's example as a short
 * fact list right next to it (everything a leasing ad has to state), and on the
 * listing page a slider for a higher Anzahlung. Term, km, Restwert and the
 * lessor's rate stay as in the example, so no BuyAuto assumption enters a
 * result. Server-rendered, explanation included (collapsed).
 */
export function LeasingCard({ terms, interactive = false, className }: LeasingCardProps) {
  const headingId = useId();
  const sliderLabelId = useId();
  const example = useMemo(() => leasingExampleQuote(terms), [terms]);
  const model = useMemo(() => (interactive ? leasingCalculatorModel(terms) : null), [interactive, terms]);
  // The slider runs over steps; step 0 is the example's Anzahlung, Rappen included.
  const [step, setStep] = useState(0);

  const quote = model ? quoteWithDownPayment(terms, model, downPaymentAtStep(model, step)) : example;
  const isExample = quote.downPaymentChf === example.downPaymentChf;
  const setStepClamped = (next: number) => setStep(model ? Math.min(model.stepCount, Math.max(0, next)) : 0);

  return (
    <section
      aria-labelledby={headingId}
      className={cn("bg-white rounded-3xl border border-neutral-200/60 shadow-sm p-6 sm:p-8", className)}
    >
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-neutral-100 rounded-2xl flex items-center justify-center">
          <Calculator className="w-5 h-5 text-neutral-700" />
        </div>
        <h2 id={headingId} className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900">
          Leasing
        </h2>
      </div>

      <div className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-4xl sm:text-5xl font-bold tracking-tight tabular-nums text-neutral-900">
          {formatChfRappen(quote.monthlyRateChf)}
        </span>
        <span className="text-base text-neutral-500">
          pro Monat{quote.firstRateChf !== null ? ", ab dem 2. Monat" : ""}
        </span>
      </div>

      <ul className="mt-4 flex flex-wrap gap-2 text-sm">
        <li className="rounded-full bg-neutral-100 px-3 py-1.5 font-medium text-neutral-800">{quote.termMonths} Monate</li>
        <li className="rounded-full bg-neutral-100 px-3 py-1.5 font-medium text-neutral-800">
          {formatSwissInt(quote.kmPerYear)} km pro Jahr
        </li>
        <li className="rounded-full bg-neutral-900 px-3 py-1.5 font-semibold text-white">
          Effektiver Jahreszins {formatPercent(quote.effectiveRatePct)}
        </li>
      </ul>

      {model && (
        <div className="mt-6 rounded-2xl bg-neutral-50 border border-neutral-200/60 p-4 sm:p-5">
          <div className="flex items-baseline justify-between gap-3">
            <span id={sliderLabelId} className="text-sm font-medium text-neutral-900">
              Anzahlung
            </span>
            <output aria-live="polite" className="text-lg font-semibold tabular-nums text-neutral-900">
              {formatAmount(quote.downPaymentChf)}
            </output>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <StepButton label="Weniger Anzahlung" disabled={step <= 0} onClick={() => setStepClamped(step - 1)}>
              <Minus className="h-4 w-4" />
            </StepButton>
            <Slider
              className="flex-1"
              value={[Math.min(model.stepCount, Math.max(0, step))]}
              min={0}
              max={model.stepCount}
              step={1}
              onValueChange={(v) => setStepClamped(v[0] ?? 0)}
              thumbAriaLabelledBy={sliderLabelId}
              thumbAriaValueText={formatAmount(quote.downPaymentChf)}
            />
            <StepButton label="Mehr Anzahlung" disabled={step >= model.stepCount} onClick={() => setStepClamped(step + 1)}>
              <Plus className="h-4 w-4" />
            </StepButton>
          </div>
          <div className="mt-1.5 hidden sm:flex justify-between px-12 text-xs text-neutral-500 tabular-nums">
            <span>{formatAmount(model.minDownPaymentChf)}</span>
            <span>{formatAmount(model.maxDownPaymentChf)}</span>
          </div>
        </div>
      )}

      <div className="mt-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {isExample ? "Rechnungsbeispiel" : "Deine Berechnung"}
          </p>
          {!isExample && (
            <button
              type="button"
              onClick={() => setStepClamped(0)}
              className="text-xs font-medium text-neutral-700 underline underline-offset-4 hover:text-neutral-900"
            >
              Zum Rechnungsbeispiel
            </button>
          )}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4">
          <Fact label="Barzahlungspreis" value={formatAmount(terms.priceChf)} />
          {quote.firstRateChf !== null && (
            <Fact label="1. grosse Rate" value={formatChfRappen(quote.firstRateChf)} note="Anzahlung und 1. Monatsrate" />
          )}
          <Fact label="Restwert" value={formatAmount(quote.residualChf)} />
          <Fact label="Kaution" value={quote.depositChf > 0 ? formatAmount(quote.depositChf) : "Keine"} />
          <Fact label="Vollkasko" value={VOLLKASKO_LABEL[quote.vollkasko]} />
          <Fact label="Leasinggesellschaft" value={quote.lessorName} />
        </dl>
      </div>

      <div className="mt-6 space-y-1 text-xs leading-relaxed text-neutral-600">
        <p>{LEASING_AD_RULES.overindebtednessNotice}</p>
        <p>Unverbindlich. Die Offerte erstellt die Leasinggesellschaft.</p>
      </div>

      {model && (
        <details className="mt-3 text-xs text-neutral-600">
          <summary className="cursor-pointer select-none font-medium text-neutral-700 hover:text-neutral-900">
            So wird gerechnet
          </summary>
          <p className="mt-2 leading-relaxed">
            Laufzeit, Fahrleistung, Restwert und Zins bleiben wie im Rechnungsbeispiel der Leasinggesellschaft; du
            wählst nur die Anzahlung. Anzahlung, Raten und der Restwert am Vertragsende ergeben zusammen, auf heute abgezinst, den
            Barzahlungspreis, wie im Rechnungsbeispiel. Zahlst du mehr an, sinkt die Rate entsprechend. Abgezinst wird
            mit dem Zins, der in den Zahlen des Rechnungsbeispiels steckt; die Rate ist auf den Rappen aufgerundet.
          </p>
        </details>
      )}
    </section>
  );
}

export interface LeasingCalculatorProps {
  terms: LeasingTerms;
}

/** The listing page's leasing card, with the Anzahlung slider. */
export function LeasingCalculator({ terms }: LeasingCalculatorProps) {
  return <LeasingCard terms={terms} interactive />;
}
