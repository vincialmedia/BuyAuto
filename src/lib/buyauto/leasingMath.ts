/**
 * Leasing math: the single source for every leasing number BuyAuto shows (search
 * card, listing page, calculator, the garage's offer form and its summaries).
 * Callers go through leasingExample.ts; never copy these formulas inline.
 *
 * Convention, checked against a published lessor example in
 * scripts/test-leasing-math.ts: the rate is paid at the start of each month,
 * the effective annual rate is the monthly rate compounded over twelve months,
 * and the price equals the present value of everything the lessee pays: the
 * Anzahlung (with the first rate), the monthly rates and the Restwert at the end.
 */

export interface RestwertEstimate {
  restwertChf: number;
  residualPct: number;
  basePct: number;
  ageAdj: number;
  kmAdj: number;
  endKm: number;
  typicalEndKm: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// BuyAuto's own residual curve. It has no published source: it only gives the
// garage a starting point in the offer form and moves the lessor's Restwert to
// other terms and km in the calculator. Terms outside 24–60 months use the end
// values, which is why the offer form only accepts terms inside this range.
function interpolateBaseResidualPct(termMonths: number): number {
  const points: Array<{ m: number; p: number }> = [
    { m: 24, p: 0.62 },
    { m: 36, p: 0.55 },
    { m: 48, p: 0.48 },
    { m: 60, p: 0.42 },
  ];

  const clamped = clamp(termMonths, points[0].m, points[points.length - 1].m);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (clamped >= a.m && clamped <= b.m) {
      const t = (clamped - a.m) / (b.m - a.m);
      return lerp(a.p, b.p, t);
    }
  }

  return points[points.length - 1].p;
}

/** −1 percentage point per 1'000 km driven above 15'000 km per year over the term, between −8 and +4 points. */
function kmResidualAdjustment(termMonths: number, kmPerYear: number): number {
  const deltaKm = (kmPerYear - 15000) * (termMonths / 12);
  return clamp(-deltaKm / 100000, -0.08, 0.04);
}

/** The residual curve over term and km per year (share of the price), without the car's age. */
export function residualCurveShare(termMonths: number, kmPerYear: number): number {
  return interpolateBaseResidualPct(termMonths) + kmResidualAdjustment(termMonths, kmPerYear);
}

/**
 * BuyAuto's estimate of the Restwert, shown to the garage as a starting point
 * next to the Restwert input. Never shown to buyers as a Restwert.
 */
export function estimateRestwert(args: {
  priceChf: number;
  year: number;
  mileageKm: number;
  termMonths: number;
  kmPerYear: number;
  currentYear: number;
}): RestwertEstimate {
  const { priceChf, year, mileageKm, termMonths, kmPerYear, currentYear } = args;

  const safePrice = Number.isFinite(priceChf) ? priceChf : 0;
  const safeYear = Number.isFinite(year) ? year : currentYear;
  const safeMileage = Number.isFinite(mileageKm) ? Math.max(0, mileageKm) : 0;
  const safeTermMonths = Number.isFinite(termMonths) ? Math.max(1, Math.floor(termMonths)) : 60;
  const safeKmPerYear = Number.isFinite(kmPerYear) ? Math.max(0, kmPerYear) : 15000;

  const ageYears = Math.max(0, currentYear - safeYear);
  const basePct = interpolateBaseResidualPct(safeTermMonths);

  const ageAdj = clamp(0.03 - 0.02 * ageYears, -0.15, 0.03);

  const endKm = safeMileage + safeKmPerYear * (safeTermMonths / 12);
  const typicalEndKm = safeMileage + 15000 * (safeTermMonths / 12);
  const kmAdj = kmResidualAdjustment(safeTermMonths, safeKmPerYear);

  const residualPct = clamp(basePct + ageAdj + kmAdj, 0.15, 0.7);
  const restwertChf = Math.round(safePrice * residualPct);

  return {
    restwertChf,
    residualPct,
    basePct,
    ageAdj,
    kmAdj,
    endKm,
    typicalEndKm,
  };
}

/**
 * Restwert share for a term and km per year, anchored on the Restwert the
 * lessor's offer gives for the Rechnungsbeispiel (anchorShare at anchorTermMonths
 * and anchorKmPerYear). Other terms and km move along the residual curve; the
 * car's age drops out because it moves every point of the curve equally.
 * Kept between 0 and 0.95.
 */
export function anchoredResidualShare(args: {
  anchorShare: number;
  anchorTermMonths: number;
  anchorKmPerYear: number;
  termMonths: number;
  kmPerYear: number;
}): number {
  const { anchorShare, anchorTermMonths, anchorKmPerYear, termMonths, kmPerYear } = args;
  if (![anchorShare, anchorTermMonths, anchorKmPerYear, termMonths, kmPerYear].every(Number.isFinite)) return NaN;
  const shift = residualCurveShare(termMonths, kmPerYear) - residualCurveShare(anchorTermMonths, anchorKmPerYear);
  return clamp(anchorShare + shift, 0, 0.95);
}

/** Monthly interest rate from the effective annual rate in percent: (1 + eff)^(1/12) − 1. */
export function monthlyRateFromEffectivePct(effectivePct: number): number {
  if (!Number.isFinite(effectivePct) || effectivePct <= 0) return 0;
  return Math.pow(1 + effectivePct / 100, 1 / 12) - 1;
}

/** Effective annual rate in percent from a nominal annual rate in percent, compounded monthly. */
export function effectivePctFromNominalPct(nominalPct: number): number {
  if (!Number.isFinite(nominalPct) || nominalPct <= 0) return 0;
  return (Math.pow(1 + nominalPct / 1200, 12) - 1) * 100;
}

/** Present value of 1 franc paid after n months: vⁿ = (1 + i)⁻ⁿ. */
export function discountFactor(monthlyInterestRate: number, termMonths: number): number {
  if (!Number.isFinite(monthlyInterestRate) || !Number.isFinite(termMonths) || monthlyInterestRate < 0 || termMonths < 0) return NaN;
  return Math.pow(1 + monthlyInterestRate, -Math.floor(termMonths));
}

/**
 * Monthly leasing rate, paid at the start of each month:
 *
 *   rate = (P − A − R·vⁿ) · i ÷ ((1 − vⁿ) · (1 + i)),   v = 1 ÷ (1 + i)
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
  const i = monthlyInterestRate;

  if (i === 0) return Math.max(0, (priceChf - downPaymentChf - residualChf) / n);

  const vn = discountFactor(i, n);
  const financed = priceChf - downPaymentChf - residualChf * vn;
  if (financed <= 0) return 0;

  return (financed * i) / ((1 - vn) * (1 + i));
}
