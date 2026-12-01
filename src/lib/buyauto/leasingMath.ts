/**
 * Leasing math. BuyAuto never invents a leasing figure: the Rechnungsbeispiel
 * shows the lessor's own numbers as the garage entered them (leasingExample.ts).
 * This module only checks those numbers and moves the rate when a buyer adds
 * to the Anzahlung in the calculator.
 *
 * Convention, checked against a published lessor example in
 * scripts/test-leasing-math.ts: the rate is paid at the start of each month,
 * the effective annual rate is the monthly rate compounded over twelve months,
 * and the price equals the present value of everything the lessee pays: the
 * Anzahlung (with the first rate), the monthly rates and the Restwert at the end.
 */

/** Present value of 1 franc paid after n months: vⁿ = (1 + i)⁻ⁿ. */
export function discountFactor(monthlyInterestRate: number, termMonths: number): number {
  if (!Number.isFinite(monthlyInterestRate) || !Number.isFinite(termMonths) || monthlyInterestRate < 0 || termMonths < 0) return NaN;
  return Math.pow(1 + monthlyInterestRate, -Math.floor(termMonths));
}

/** Present value of n payments of 1 franc at the start of each month: 1 + v + … + vⁿ⁻¹. */
export function annuityDueFactor(monthlyInterestRate: number, termMonths: number): number {
  if (!Number.isFinite(monthlyInterestRate) || !Number.isFinite(termMonths) || monthlyInterestRate < 0 || termMonths < 1) return NaN;
  const n = Math.floor(termMonths);
  const i = monthlyInterestRate;
  if (i === 0) return n;
  return ((1 - Math.pow(1 + i, -n)) * (1 + i)) / i;
}

/** Monthly interest rate from the effective annual rate in percent: (1 + eff)^(1/12) − 1. */
export function monthlyRateFromEffectivePct(effectivePct: number): number {
  if (!Number.isFinite(effectivePct) || effectivePct <= 0) return 0;
  return Math.pow(1 + effectivePct / 100, 1 / 12) - 1;
}

/** Effective annual rate in percent from a monthly interest rate: (1 + i)¹² − 1. */
export function effectivePctFromMonthlyRate(monthlyInterestRate: number): number {
  if (!Number.isFinite(monthlyInterestRate) || monthlyInterestRate < 0) return NaN;
  return (Math.pow(1 + monthlyInterestRate, 12) - 1) * 100;
}

/** Effective annual rate in percent from a nominal annual rate in percent, compounded monthly. */
export function effectivePctFromNominalPct(nominalPct: number): number {
  if (!Number.isFinite(nominalPct) || nominalPct <= 0) return 0;
  return effectivePctFromMonthlyRate(nominalPct / 1200);
}

/**
 * Monthly leasing rate, paid at the start of each month:
 *
 *   rate = (P − A − R·vⁿ) ÷ äₙ,   äₙ = 1 + v + … + vⁿ⁻¹,   v = 1 ÷ (1 + i)
 *
 * P price, A Anzahlung (paid together with the first rate), R Restwert,
 * n months, i monthly interest rate. With i = 0 the rate is (P − A − R) ÷ n.
 * Returns 0 when nothing is left to finance and NaN for invalid input.
 */
export function leasingRateInAdvance(args: {
  priceChf: number;
  downPaymentChf: number;
  residualChf: number;
  termMonths: number;
  monthlyInterestRate: number;
}): number {
  const { priceChf, downPaymentChf, residualChf, termMonths, monthlyInterestRate } = args;
  if (![priceChf, downPaymentChf, residualChf, termMonths, monthlyInterestRate].every(Number.isFinite)) return NaN;
  if (priceChf <= 0 || downPaymentChf < 0 || residualChf < 0 || termMonths < 1 || monthlyInterestRate < 0) return NaN;

  const n = Math.floor(termMonths);
  const financed = priceChf - downPaymentChf - residualChf * discountFactor(monthlyInterestRate, n);
  if (financed <= 0) return 0;

  return financed / annuityDueFactor(monthlyInterestRate, n);
}

/**
 * The monthly interest rate a lessor's example implies: the rate at which the
 * first payment (at signing), the further n − 1 monthly rates and the Restwert
 * after n months are worth exactly the price today. Null when the payments add
 * up to less than the price (no positive rate fits) or only an absurd rate fits.
 *
 * paymentsInAdvance false reads the same payments one month later each (paid at
 * the end of every month). That gives the lowest rate the figures can stand for,
 * for a lessor who calculates that way.
 */
export function impliedMonthlyRate(args: {
  priceChf: number;
  firstPaymentChf: number;
  monthlyRateChf: number;
  residualChf: number;
  termMonths: number;
  /** Payments at the start of each month (the convention above, default) or at the end. */
  paymentsInAdvance?: boolean;
}): number | null {
  const { priceChf, firstPaymentChf, monthlyRateChf, residualChf, termMonths } = args;
  if (![priceChf, firstPaymentChf, monthlyRateChf, residualChf, termMonths].every(Number.isFinite)) return null;
  if (priceChf <= 0 || firstPaymentChf <= 0 || monthlyRateChf <= 0 || residualChf < 0 || termMonths < 1) return null;

  const n = Math.floor(termMonths);
  const inAdvance = args.paymentsInAdvance !== false;
  const presentValue = (i: number) => {
    const payments = firstPaymentChf + monthlyRateChf * (annuityDueFactor(i, n) - 1);
    return (inAdvance ? payments : payments / (1 + i)) + residualChf * discountFactor(i, n);
  };

  if (presentValue(0) < priceChf) return null;
  if (presentValue(0) === priceChf) return 0;

  // presentValue falls as the rate rises; 5 % a month is far beyond any lawful lease.
  let low = 0;
  let high = 0.05;
  if (presentValue(high) > priceChf) return null;
  for (let step = 0; step < 100; step++) {
    const mid = (low + high) / 2;
    if (presentValue(mid) > priceChf) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
