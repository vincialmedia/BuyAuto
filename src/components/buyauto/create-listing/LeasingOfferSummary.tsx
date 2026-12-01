import { formatChf, formatChfRappen, formatPercent, formatSwissInt } from "@/lib/buyauto/format";
import {
  leasingExampleQuote,
  leasingExampleSentences,
  leasingTermsForListing,
  leasingTermsFromOffer,
} from "@/lib/buyauto/leasingExample";

function formatAmount(value: number): string {
  return Number.isInteger(value) ? formatChf(value) : formatChfRappen(value);
}

/**
 * The garage's leasing offer in its own previews (Step 5 and the summary after
 * publishing): the Rechnungsbeispiel exactly as buyers will see it, or why no
 * rate is shown.
 */
export function LeasingOfferSummary({ offer, priceChf }: { offer: unknown; priceChf: number | null | undefined }) {
  const terms = leasingTermsFromOffer(offer);
  const shown = leasingTermsForListing(offer, priceChf);
  const example = shown ? leasingExampleQuote(shown) : null;

  return (
    <div className="bg-neutral-50 rounded-2xl p-5 border border-neutral-100">
      <div className="flex justify-between items-baseline gap-3 mb-4">
        <h4 className="font-semibold text-neutral-900 text-sm">Leasing-Konditionen</h4>
        {example && (
          <span className="text-sm font-medium text-neutral-900 text-right">
            {formatChfRappen(example.monthlyRateChf)} / Monat{example.firstRateChf !== null ? " ab dem 2. Monat" : ""}
          </span>
        )}
      </div>

      {shown && example ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Leasinggesellschaft</span>
              <span className="text-neutral-900 text-right">{shown.lessorName}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Effektiver Jahreszins</span>
              <span className="text-neutral-900">{formatPercent(shown.effectiveRatePct)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Laufzeit</span>
              <span className="text-neutral-900">{shown.termMonths} Monate</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Fahrleistung</span>
              <span className="text-neutral-900">{formatSwissInt(shown.kmPerYear)} km pro Jahr</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Restwert</span>
              <span className="text-neutral-900">{formatAmount(shown.residualChf)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-neutral-500">Kaution</span>
              <span className="text-neutral-900">{shown.depositChf > 0 ? formatAmount(shown.depositChf) : "Keine"}</span>
            </div>
          </div>

          <div className="space-y-1 text-xs text-neutral-600 leading-relaxed">
            {leasingExampleSentences(example).map((sentence) => (
              <p key={sentence}>{sentence}</p>
            ))}
          </div>
        </div>
      ) : terms ? (
        <p className="text-sm text-neutral-600">
          Das Rechnungsbeispiel gilt für den Barzahlungspreis von {formatChf(terms.priceChf)}. Für den aktuellen Preis zeigt
          BuyAuto keine Leasingrate, bis du unter «Verkaufsart &amp; Finanzierung» die Werte der Leasinggesellschaft für
          den neuen Preis einträgst.
        </p>
      ) : (
        <p className="text-sm text-neutral-600">
          Die Angaben sind unvollständig, deshalb zeigt BuyAuto keine Leasingrate. Ergänze das Rechnungsbeispiel der
          Leasinggesellschaft unter «Verkaufsart &amp; Finanzierung».
        </p>
      )}
    </div>
  );
}
