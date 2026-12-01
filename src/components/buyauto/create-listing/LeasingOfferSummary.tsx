import { LeasingCard } from "@/components/buyauto/detail/LeasingCalculator";
import { formatChf } from "@/lib/buyauto/format";
import { leasingTermsForListing, leasingTermsFromOffer } from "@/lib/buyauto/leasingExample";

/**
 * The garage's leasing offer in its own previews (Step 5 and the summary after
 * publishing): the card exactly as buyers see it, or in one line why no rate shows.
 */
export function LeasingOfferSummary({ offer, priceChf }: { offer: unknown; priceChf: number | null | undefined }) {
  const terms = leasingTermsFromOffer(offer);
  const shown = leasingTermsForListing(offer, priceChf);

  if (shown) return <LeasingCard terms={shown} className="rounded-2xl p-5 sm:p-6 shadow-none" />;

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      {terms
        ? `Keine Leasingrate sichtbar: Die Werte gelten für ${formatChf(terms.priceChf)}. Trag unter «Verkaufsart & Finanzierung» die Werte für den neuen Preis ein.`
        : "Keine Leasingrate sichtbar: Das Rechnungsbeispiel ist unvollständig. Ergänze es unter «Verkaufsart & Finanzierung»."}
    </div>
  );
}
