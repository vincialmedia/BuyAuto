import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { formatChf, formatChfRappen, formatPercent } from "@/lib/buyauto/format";
// Single source of truth for the leasing numbers: the same module builds the
// Rechnungsbeispiel on the listing page. Never copy the math inline here.
import {
  downPaymentAtStep,
  leasingCalculatorModel,
  leasingExampleQuote,
  leasingExampleSentences,
  quoteWithDownPayment,
  type LeasingTerms,
} from "@/lib/buyauto/leasingExample";

export interface LeasingCalculatorProps {
  terms: LeasingTerms;
}

function formatAmount(value: number): string {
  return Number.isInteger(value) ? formatChf(value) : formatChfRappen(value);
}

/**
 * How the rate changes with a higher Anzahlung. Everything else (term, km,
 * Restwert, the lessor's rate) stays as in the lessor's Rechnungsbeispiel, so
 * no BuyAuto assumption enters the result. Server-rendered: the explanation and
 * the full details next to the rate are part of the page's HTML.
 */
export function LeasingCalculator({ terms }: LeasingCalculatorProps) {
  const example = useMemo(() => leasingExampleQuote(terms), [terms]);
  const model = useMemo(() => leasingCalculatorModel(terms), [terms]);
  // The slider runs over steps; step 0 is the example's Anzahlung, Rappen included.
  const [step, setStep] = useState(0);

  if (!model) return null;

  const quote = quoteWithDownPayment(terms, model, downPaymentAtStep(model, step));
  const isExample = quote.downPaymentChf === example.downPaymentChf;
  const downPaymentShare = (quote.downPaymentChf / terms.priceChf) * 100;

  return (
    <Card className="border-neutral-200/60 shadow-sm bg-white rounded-3xl overflow-hidden">
      <CardContent className="p-6">
        <div className="mb-5">
          <h3 className="text-lg font-semibold text-neutral-900 tracking-tight">Leasingrechner: mehr Anzahlung</h3>
          <p className="text-sm text-neutral-600 mt-1">
            So ändert sich die Rate, wenn du mehr anzahlst. Laufzeit, Fahrleistung und Restwert bleiben wie im
            Rechnungsbeispiel von {terms.lessorName}.
          </p>
        </div>

        <div className="rounded-2xl border border-neutral-200/60 bg-neutral-50 p-4">
          <div className="text-sm font-medium text-neutral-600">
            {quote.firstRateChf !== null ? "Leasingrate ab dem 2. Monat" : "Leasingrate pro Monat"}
          </div>
          <div className="mt-2 text-4xl sm:text-5xl font-bold tracking-tight text-neutral-900">
            {formatChfRappen(quote.monthlyRateChf)}
          </div>

          {quote.firstRateChf !== null && (
            <p className="text-sm text-neutral-600 mt-2">
              1. grosse Rate: <span className="font-medium text-neutral-900">{formatChfRappen(quote.firstRateChf)}</span>
              <span className="text-neutral-500"> (Anzahlung {formatAmount(quote.downPaymentChf)} und erste Monatsrate)</span>
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="rounded-full bg-primary/10 px-4 py-2 text-sm font-semibold text-primary ring-1 ring-primary/25 cursor-default select-none">
              Effektiver Jahreszins {formatPercent(quote.effectiveRatePct)}
            </div>
            <div className="rounded-full bg-white px-4 py-2 text-sm font-medium text-neutral-800 ring-1 ring-neutral-200 cursor-default select-none">
              Restwert {formatAmount(quote.residualChf)}
            </div>
          </div>

          <div className="mt-4 space-y-1 text-xs text-neutral-600 leading-relaxed">
            {leasingExampleSentences(quote, isExample ? "Rechnungsbeispiel" : "Deine Berechnung").map((sentence) => (
              <p key={sentence}>{sentence}</p>
            ))}
          </div>
        </div>

        <div className="mt-6 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-neutral-900">Anzahlung</p>
            <p className="text-sm text-neutral-600">
              {formatAmount(quote.downPaymentChf)} ({formatPercent(downPaymentShare, 0)} des Barzahlungspreises)
            </p>
          </div>
          <Slider
            value={[Math.min(model.stepCount, Math.max(0, step))]}
            min={0}
            max={model.stepCount}
            step={1}
            onValueChange={(v) => setStep(v[0] ?? 0)}
            aria-label="Anzahlung in Franken"
            thumbAriaValueText={formatAmount(quote.downPaymentChf)}
          />
          <p className="text-xs text-neutral-500">
            Anzahlung im Rechner: {formatAmount(model.minDownPaymentChf)} bis {formatAmount(model.maxDownPaymentChf)}.
          </p>
        </div>

        <div className="mt-5 space-y-2 text-xs text-neutral-600 leading-relaxed">
          <p>
            So rechnet der Rechner: Anzahlung, Raten und der Restwert am Vertragsende ergeben zusammen, auf heute
            abgezinst, den Barzahlungspreis, wie im Rechnungsbeispiel. Zahlst du mehr an, sinkt die Rate entsprechend.
            Abgezinst wird mit dem Zins, der in den Zahlen des Rechnungsbeispiels steckt; die Rate ist auf den Rappen
            aufgerundet.
          </p>
          <p>Unverbindlich. Die verbindliche Offerte erstellt die Leasinggesellschaft.</p>
        </div>
      </CardContent>
    </Card>
  );
}
