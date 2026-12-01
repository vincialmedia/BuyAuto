import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatChf, formatChfRappen, formatPercent, formatSwissInt } from "@/lib/buyauto/format";
// Single source of truth for the leasing numbers: the same functions build the
// Rechnungsbeispiel on the card and the listing page. Never copy them inline here.
import {
  leasingExampleChoice,
  leasingExampleSentences,
  quoteLeasing,
  type LeasingChoice,
  type LeasingTerms,
} from "@/lib/buyauto/leasingExample";

export interface LeasingCalculatorProps {
  priceChf: number;
  terms: LeasingTerms;
}

function Row({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <dt className="text-neutral-600">{label}</dt>
        <dd className="font-medium text-neutral-900 text-right">{value}</dd>
      </div>
      {hint ? <div className="text-xs text-neutral-500">{hint}</div> : null}
    </div>
  );
}

export function LeasingCalculator({ priceChf, terms }: LeasingCalculatorProps) {
  const example = useMemo(() => leasingExampleChoice(terms), [terms]);
  const [choice, setChoice] = useState<LeasingChoice>(example);

  // quoteLeasing pulls every choice back into the offer (term range, km packages,
  // the Anzahlung range the Restwert leaves), so the sliders show quote values.
  const quote = useMemo(() => quoteLeasing(terms, priceChf, choice), [choice, priceChf, terms]);
  if (!quote) return null;

  const isExample =
    quote.termMonths === example.termMonths &&
    quote.kmPerYear === example.kmPerYear &&
    quote.downPaymentPct === example.downPaymentPct;

  const update = (patch: Partial<LeasingChoice>) => setChoice((current) => ({ ...current, ...patch }));

  return (
    <Card className="border-neutral-200/60 shadow-sm bg-white rounded-3xl overflow-hidden">
      <CardContent className="p-6">
        <div className="mb-5">
          <h3 className="text-lg font-semibold text-neutral-900 tracking-tight">Leasingrechner</h3>
          <p className="text-sm text-neutral-600 mt-1">
            Unverbindliche Berechnung auf Basis des Rechnungsbeispiels. Die verbindliche Offerte erstellt {quote.lessorName}.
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
              <span className="text-neutral-500"> (Anzahlung {formatChf(quote.downPaymentChf)} und erste Monatsrate)</span>
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="rounded-full bg-primary/10 px-4 py-2 text-sm font-semibold text-primary ring-1 ring-primary/25 cursor-default select-none">
              Effektiver Jahreszins {formatPercent(quote.effectiveRatePct)}
            </div>
            <div className="rounded-full bg-white px-4 py-2 text-sm font-medium text-neutral-800 ring-1 ring-neutral-200 cursor-default select-none">
              Restwert {formatChf(quote.residualChf)}
            </div>
          </div>

          <p className="text-xs text-neutral-500 mt-2">
            {isExample
              ? "Restwert laut Offerte der Leasinggesellschaft (Rechnungsbeispiel)."
              : "Restwert für diese Wahl geschätzt, ausgehend vom Restwert im Rechnungsbeispiel."}
          </p>

          <div className="mt-3">
            <Dialog>
              <DialogTrigger asChild>
                <button
                  type="button"
                  className="text-xs font-medium text-primary underline underline-offset-4 hover:text-primary/80 focus:outline-none focus:ring-2 focus:ring-primary/30 rounded-md"
                >
                  Wie wird die Rate berechnet?
                </button>
              </DialogTrigger>
              <DialogContent className="w-[calc(100vw-2rem)] max-w-[720px] max-h-[calc(100dvh-2rem)] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>So rechnet der Leasingrechner</DialogTitle>
                  <DialogDescription>
                    Die Rate ist so hoch, dass alle Zahlungen zusammen, auf heute abgezinst, den Kaufpreis ergeben.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-5">
                  <ul className="space-y-2 text-sm text-neutral-700 leading-relaxed list-disc pl-5">
                    <li>
                      Die Anzahlung zahlst du zusammen mit der ersten Rate. Danach ist jeden Monat zu Beginn die gleiche Rate fällig.
                    </li>
                    <li>
                      Am Ende der Laufzeit steht der Restwert. Im Rechnungsbeispiel stammt er aus der Offerte der
                      Leasinggesellschaft; für andere Laufzeiten und Kilometer schätzt BuyAuto ihn ausgehend davon.
                    </li>
                    <li>Abgezinst wird mit dem Monatszins, der zwölfmal angewendet den effektiven Jahreszins ergibt.</li>
                  </ul>

                  <div className="rounded-2xl border border-neutral-200/60 p-4">
                    <div className="text-sm font-semibold text-neutral-900">Deine Auswahl</div>
                    <dl className="mt-3 space-y-2 text-sm">
                      <Row label="Kaufpreis" value={formatChf(quote.priceChf)} />
                      <Row label="Anzahlung" value={formatChf(quote.downPaymentChf)} />
                      <Row label="Laufzeit" value={`${quote.termMonths} Monate`} />
                      <Row label="Kilometer pro Jahr" value={`${formatSwissInt(quote.kmPerYear)} km`} />
                      <Row label="Restwert" value={formatChf(quote.residualChf)} />
                      <Row label="Effektiver Jahreszins" value={formatPercent(quote.effectiveRatePct)} />
                      <Row label="Monatszins" value={formatPercent(quote.monthlyInterestRate * 100, 4)} />
                    </dl>
                  </div>

                  <div className="rounded-2xl border border-neutral-200/60 p-4">
                    <div className="text-sm font-semibold text-neutral-900">Rechenweg</div>
                    <dl className="mt-3 space-y-2 text-sm">
                      <Row
                        label="Restwert, auf heute abgezinst"
                        value={formatChfRappen(quote.residualPresentValueChf)}
                        hint={`Restwert ÷ (1 + Monatszins) hoch ${quote.termMonths}`}
                      />
                      <Row
                        label="Mit den Raten zu finanzieren"
                        value={formatChfRappen(quote.financedChf)}
                        hint="Kaufpreis − Anzahlung − abgezinster Restwert"
                      />
                      <Row
                        label={quote.firstRateChf !== null ? "Leasingrate ab dem 2. Monat" : "Leasingrate pro Monat"}
                        value={formatChfRappen(quote.monthlyRateChf)}
                        hint={`Der Betrag, der zu Beginn jedes der ${quote.termMonths} Monate gezahlt und auf heute abgezinst die Summe oben ergibt`}
                      />
                    </dl>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <div className="mt-6 space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-neutral-900">Laufzeit</p>
              <p className="text-sm text-neutral-600">{quote.termMonths} Monate</p>
            </div>
            {terms.maxTermMonths > terms.minTermMonths ? (
              <>
                <Slider
                  value={[quote.termMonths]}
                  min={terms.minTermMonths}
                  max={terms.maxTermMonths}
                  step={1}
                  onValueChange={(v) => update({ termMonths: Math.round(v[0] ?? quote.termMonths) })}
                  aria-label="Laufzeit in Monaten"
                />
                <p className="text-xs text-neutral-500">
                  {terms.minTermMonths} bis {terms.maxTermMonths} Monate
                </p>
              </>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-neutral-900">Anzahlung</p>
              <p className="text-sm text-neutral-600">
                {formatPercent(quote.downPaymentPct, 0)} ({formatChf(quote.downPaymentChf)})
              </p>
            </div>
            {quote.maxDownPaymentPct > quote.minDownPaymentPct ? (
              <>
                <Slider
                  value={[quote.downPaymentPct]}
                  min={quote.minDownPaymentPct}
                  max={quote.maxDownPaymentPct}
                  step={1}
                  onValueChange={(v) => update({ downPaymentPct: v[0] ?? quote.downPaymentPct })}
                  aria-label="Anzahlung in Prozent des Kaufpreises"
                />
                <p className="text-xs text-neutral-500">
                  {formatPercent(quote.minDownPaymentPct, 0)} bis {formatPercent(quote.maxDownPaymentPct, 0)} des Kaufpreises
                </p>
              </>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-neutral-900">Kilometer pro Jahr</p>
            <Select value={String(quote.kmPerYear)} onValueChange={(v) => update({ kmPerYear: Number(v) })}>
              <SelectTrigger className="bg-white border border-neutral-200/60" aria-label="Kilometer pro Jahr">
                <SelectValue placeholder="Kilometer pro Jahr wählen" />
              </SelectTrigger>
              <SelectContent>
                {terms.kmOptions.map((km) => (
                  <SelectItem key={km} value={String(km)}>
                    {formatSwissInt(km)} km pro Jahr
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="pt-2 space-y-1 text-xs text-neutral-500 leading-relaxed">
            {leasingExampleSentences(quote, isExample ? "Rechnungsbeispiel" : "Deine Berechnung").map((sentence) => (
              <p key={sentence}>{sentence}</p>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
