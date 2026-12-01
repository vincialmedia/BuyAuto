import { formatChf, formatChfRappen, formatPercent } from "@/lib/buyauto/format";
import { leasingExample, leasingExampleSentences, leasingTermsFromOffer } from "@/lib/buyauto/leasingExample";

/**
 * The garage's leasing offer in its own previews (Step 5 and the summary after
 * publishing): the Rechnungsbeispiel exactly as buyers will see it, or what is
 * missing before BuyAuto shows a rate.
 */
export function LeasingOfferSummary({ offer, priceChf }: { offer: unknown; priceChf: number | null | undefined }) {
  const terms = leasingTermsFromOffer(offer);
  const example = terms && typeof priceChf === "number" ? leasingExample(terms, priceChf) : null;

  return (
    <div className="bg-neutral-50 rounded-2xl p-5 border border-neutral-100">
      <div className="flex justify-between items-baseline gap-3 mb-4">
        <h4 className="font-semibold text-neutral-900 text-sm">Leasing-Konditionen</h4>
        {example && (
          <span className="text-sm font-medium text-neutral-900">ab {formatChfRappen(example.monthlyRateChf)} / Monat</span>
        )}
      </div>

      {terms && example ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Leasinggesellschaft</span>
              <span className="text-neutral-900 text-right">{terms.lessorName}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Effektiver Jahreszins</span>
              <span className="text-neutral-900">{formatPercent(terms.effectiveRatePct)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Mindestanzahlung</span>
              <span className="text-neutral-900">
                {terms.minDownPaymentPct > 0 ? formatPercent(terms.minDownPaymentPct, 0) : "Keine"}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Laufzeit</span>
              <span className="text-neutral-900">
                {terms.minTermMonths === terms.maxTermMonths
                  ? `${terms.maxTermMonths} Monate`
                  : `${terms.minTermMonths}–${terms.maxTermMonths} Monate`}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Restwert im Beispiel</span>
              <span className="text-neutral-900">
                {formatChf(example.residualChf)} ({formatPercent(terms.exampleResidualPct)})
              </span>
            </div>
          </div>

          <div className="space-y-1 text-xs text-neutral-600 leading-relaxed">
            {leasingExampleSentences(example).map((sentence) => (
              <p key={sentence}>{sentence}</p>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-neutral-600">
          Die Angaben sind unvollständig. Ohne Leasinggesellschaft, effektiven Jahreszins und Restwert aus der Offerte zeigt
          BuyAuto keine Leasingrate. Ergänze sie unter «Verkaufsart &amp; Finanzierung».
        </p>
      )}
    </div>
  );
}
