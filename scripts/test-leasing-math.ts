/**
 * Checks for the leasing math and the Rechnungsbeispiel: `npx tsx scripts/test-leasing-math.ts`.
 * Exits non-zero on the first failed assertion.
 *
 * Reference vector: Cembra Money Bank's leasing flyer (cmb_moto_flyer_1_de.pdf):
 * Barkaufpreis CHF 11'000, Restwert CHF 1'000, 36 Monate, Zins nominal 7.95 %,
 * effektiv 8.25 %, Monatsrate CHF 317.65.
 */
import assert from "node:assert/strict";
import {
  anchoredResidualShare,
  effectivePctFromNominalPct,
  estimateRestwert,
  leasingRateInAdvance,
  monthlyRateFromEffectivePct,
} from "../src/lib/buyauto/leasingMath";
import {
  leasingExample,
  leasingExampleChoice,
  leasingExampleForOffer,
  leasingExampleSentences,
  leasingOfferIssues,
  leasingTermsFromOffer,
  quoteLeasing,
  type LeasingTerms,
} from "../src/lib/buyauto/leasingExample";
import { LEASING_AD_RULES, LEASING_MAX_EFFECTIVE_RATE } from "../src/lib/buyauto/facts";

const close = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

/** Present value of everything the lessee pays: Anzahlung, n rates in advance, Restwert at the end. */
function presentValue(downPayment: number, rate: number, residual: number, n: number, i: number): number {
  let pv = downPayment;
  for (let k = 0; k < n; k++) pv += rate / (1 + i) ** k;
  return pv + residual / (1 + i) ** n;
}

// ── Exact rate: the Cembra example ──────────────────────────────────────────

const cembraRate = leasingRateInAdvance({
  priceChf: 11000,
  downPaymentChf: 0,
  residualChf: 1000,
  termMonths: 36,
  monthlyInterestRate: 0.0795 / 12,
});
assert.equal(Math.round(cembraRate * 100) / 100, 317.65, "Cembra monthly rate");
assert.equal(Math.round(effectivePctFromNominalPct(7.95) * 100) / 100, 8.25, "Cembra effective rate");
close(presentValue(0, cembraRate, 1000, 36, 0.0795 / 12), 11000, 1e-6, "Cembra present value");

// The same contract entered with the effective rate, as the offer form asks for it. The
// lessor prints the effective rate rounded to two decimals (8.2462 % -> 8.25 %); that
// rounding alone moves the rate by about 2 Rappen, upwards here.
const cembraFromEffective = leasingRateInAdvance({
  priceChf: 11000,
  downPaymentChf: 0,
  residualChf: 1000,
  termMonths: 36,
  monthlyInterestRate: monthlyRateFromEffectivePct(8.25),
});
close(cembraFromEffective, 317.65, 0.03, "Cembra rate from the effective rate");

// The Anzahlung is paid with the first rate; the present value still equals the price.
{
  const i = monthlyRateFromEffectivePct(3.99);
  const rate = leasingRateInAdvance({ priceChf: 29900, downPaymentChf: 2990, residualChf: 13455, termMonths: 48, monthlyInterestRate: i });
  close(presentValue(2990, rate, 13455, 48, i), 29900, 1e-6, "present value with Anzahlung");
}

// 0 % and edge cases.
assert.equal(leasingRateInAdvance({ priceChf: 12000, downPaymentChf: 0, residualChf: 6000, termMonths: 24, monthlyInterestRate: 0 }), 250);
assert.equal(leasingRateInAdvance({ priceChf: 12000, downPaymentChf: 6000, residualChf: 6000, termMonths: 24, monthlyInterestRate: 0 }), 0);
assert.ok(Number.isNaN(leasingRateInAdvance({ priceChf: 0, downPaymentChf: 0, residualChf: 0, termMonths: 24, monthlyInterestRate: 0.003 })));
assert.ok(Number.isNaN(leasingRateInAdvance({ priceChf: 1000, downPaymentChf: 0, residualChf: 0, termMonths: 0, monthlyInterestRate: 0.003 })));
assert.ok(Number.isNaN(leasingRateInAdvance({ priceChf: 1000, downPaymentChf: 0, residualChf: Number.NaN, termMonths: 12, monthlyInterestRate: 0.003 })));
assert.equal(monthlyRateFromEffectivePct(0), 0);
assert.equal(monthlyRateFromEffectivePct(Number.NaN), 0);

// ── Residual curve ───────────────────────────────────────────────────────────

// estimateRestwert (the garage's starting point) is unchanged by the refactor: values from before.
const restwertBefore: Array<[number, number, number, number, number, number, number]> = [
  [30000, 2025, 12000, 48, 10000, 2026, 15900],
  [30000, 2020, 80000, 60, 25000, 2026, 7500],
  [11000, 2018, 150000, 36, 15000, 2026, 4620],
  [45000, 2026, 5000, 24, 20000, 2026, 25650],
  [5900, 2014, 194000, 30, 10000, 2026, 2802],
  [30000, 2025, 12000, 84, 10000, 2026, 14100],
  [30000, 2025, 12000, 12, 10000, 2026, 20100],
];
for (const [priceChf, year, mileageKm, termMonths, kmPerYear, currentYear, restwertChf] of restwertBefore) {
  assert.equal(
    estimateRestwert({ priceChf, year, mileageKm, termMonths, kmPerYear, currentYear }).restwertChf,
    restwertChf,
    `estimateRestwert ${[priceChf, year, mileageKm, termMonths, kmPerYear].join("/")}`
  );
}

// Anchored on the lessor's Restwert: exact at the example, higher for shorter terms, lower for more km.
{
  const anchor = { anchorShare: 0.45, anchorTermMonths: 48, anchorKmPerYear: 10000 };
  close(anchoredResidualShare({ ...anchor, termMonths: 48, kmPerYear: 10000 }), 0.45, 1e-12, "anchor itself");
  assert.ok(anchoredResidualShare({ ...anchor, termMonths: 36, kmPerYear: 10000 }) > 0.45, "shorter term, higher Restwert");
  assert.ok(anchoredResidualShare({ ...anchor, termMonths: 48, kmPerYear: 20000 }) < 0.45, "more km, lower Restwert");
  assert.ok(anchoredResidualShare({ ...anchor, termMonths: 24, kmPerYear: 25000 }) >= 0, "never below 0");
  assert.ok(anchoredResidualShare({ anchorShare: 0.9, anchorTermMonths: 60, anchorKmPerYear: 10000, termMonths: 24, kmPerYear: 10000 }) <= 0.95, "never above 95 %");
}

// ── Offer checks ─────────────────────────────────────────────────────────────

const validOffer = {
  enabled: true,
  lessor_name: "  Muster Leasing AG. ",
  interest_rate_pct: 3.99,
  down_payment_pct: 10,
  no_down_payment: false,
  min_term_months: 24,
  max_term_months: 48,
  km_options: [25000, 10000, 15000, 20000],
  example_residual_pct: 45,
  vollkasko_required: true,
};

assert.deepEqual(leasingOfferIssues(validOffer), []);

const issueFields = (patch: Record<string, unknown>) => leasingOfferIssues({ ...validOffer, ...patch }).map((i) => i.field);

assert.deepEqual(issueFields({ lessor_name: "" }), ["lessor_name"]);
assert.deepEqual(issueFields({ lessor_name: " x " }), ["lessor_name"]);
assert.deepEqual(issueFields({ lessor_name: "A".repeat(81) }), ["lessor_name"]);
assert.deepEqual(issueFields({ interest_rate_pct: undefined }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: Number.NaN }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: -1 }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: LEASING_MAX_EFFECTIVE_RATE.pct + 0.01 }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: LEASING_MAX_EFFECTIVE_RATE.pct }), []);
assert.deepEqual(issueFields({ interest_rate_pct: 0 }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: null }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: "" }), ["interest_rate_pct"]);
assert.match(leasingOfferIssues({ ...validOffer, interest_rate_pct: 39 })[0].message, /Höchstzinssatz/);
assert.deepEqual(issueFields({ down_payment_pct: 41 }), ["down_payment_pct"]);
assert.deepEqual(issueFields({ down_payment_pct: undefined }), ["down_payment_pct"]);
assert.deepEqual(issueFields({ down_payment_pct: undefined, no_down_payment: true }), []);
assert.deepEqual(issueFields({ min_term_months: 12 }), ["min_term_months"]);
assert.deepEqual(issueFields({ max_term_months: 61 }), ["max_term_months"]);
assert.deepEqual(issueFields({ max_term_months: 36.5 }), ["max_term_months"]);
assert.deepEqual(issueFields({ min_term_months: 48, max_term_months: 36 }), ["max_term_months"]);
assert.deepEqual(issueFields({ example_residual_pct: undefined }), ["example_residual_pct"]);
assert.deepEqual(issueFields({ example_residual_pct: 0.5 }), ["example_residual_pct"]);
assert.deepEqual(issueFields({ example_residual_pct: 91 }), ["example_residual_pct"]);
assert.deepEqual(issueFields({ down_payment_pct: 40, example_residual_pct: 60 }), ["example_residual_pct"]);
assert.deepEqual(issueFields({ down_payment_pct: 40, example_residual_pct: 59.99 }), []);
// Numbers stored as strings still count.
assert.deepEqual(issueFields({ interest_rate_pct: "3.99", min_term_months: "24", example_residual_pct: "45" }), []);

// ── Terms from a stored offer ───────────────────────────────────────────────

assert.equal(leasingTermsFromOffer(null), null);
assert.equal(leasingTermsFromOffer({ ...validOffer, enabled: false }), null);
assert.equal(leasingTermsFromOffer({ ...validOffer, lessor_name: undefined }), null, "no rate without the lessor");
assert.equal(leasingTermsFromOffer({ ...validOffer, example_residual_pct: undefined }), null, "no rate without the lessor's Restwert");
// The carrier of a Leasingübernahme offer on a Direktkauf never shows a leasing rate.
assert.equal(
  leasingTermsFromOffer({
    enabled: false,
    interest_rate_pct: 0,
    down_payment_pct: 0,
    no_down_payment: false,
    min_term_months: 0,
    max_term_months: 0,
    lease_takeover_offer: { enabled: true, price_per_month_chf: 450, remaining_months: 20, deposit_chf: 0, pickup_canton_code: "ZH" },
  }),
  null
);
// An offer saved by the old form (nominal rate, Restwertkorrektur, no lessor) shows no rate.
assert.equal(
  leasingTermsFromOffer({ enabled: true, interest_rate_pct: 4.9, down_payment_pct: 0, no_down_payment: false, min_term_months: 24, max_term_months: 60, km_options: [10000, 15000], residual_pct_adjustment_pp: 3 }),
  null
);

const terms = leasingTermsFromOffer(validOffer) as LeasingTerms;
assert.ok(terms);
assert.equal(terms.lessorName, "Muster Leasing AG");
assert.deepEqual(terms.kmOptions, [10000, 15000, 20000, 25000]);
assert.deepEqual(leasingExampleChoice(terms), { termMonths: 48, kmPerYear: 10000, downPaymentPct: 10 });
assert.deepEqual(leasingTermsFromOffer({ ...validOffer, km_options: undefined })?.kmOptions, [10000, 15000, 20000, 25000]);

// ── The Rechnungsbeispiel ────────────────────────────────────────────────────

const example = leasingExample(terms, 29900);
assert.ok(example);
assert.equal(example.termMonths, 48);
assert.equal(example.kmPerYear, 10000);
assert.equal(example.residualChf, 13455, "Restwert = the lessor's percentage of the price");
assert.equal(example.downPaymentChf, 2990);
{
  // Rounded to the Rappen, computed from the printed amounts.
  const exact = leasingRateInAdvance({
    priceChf: 29900,
    downPaymentChf: 2990,
    residualChf: 13455,
    termMonths: 48,
    monthlyInterestRate: monthlyRateFromEffectivePct(3.99),
  });
  assert.equal(example.monthlyRateChf, Math.round(exact * 100) / 100);
  assert.equal(example.firstRateChf, Math.round((2990 + example.monthlyRateChf) * 100) / 100);
}

const sentences = leasingExampleSentences(example);
const text = sentences.join(" ");
const order = [
  "Rechnungsbeispiel: Kaufpreis CHF 29'900",
  "1. grosse Rate CHF ",
  "Leasingrate ab dem 2. Monat CHF ",
  "Laufzeit 48 Monate",
  "Laufleistung 10'000 km pro Jahr",
  "Restwert CHF 13'455",
  "effektiver Jahreszins 3.99 %",
  LEASING_AD_RULES.vollkaskoQuote,
  "Leasinggesellschaft: Muster Leasing AG.",
  LEASING_AD_RULES.overindebtednessQuote,
];
let cursor = -1;
for (const part of order) {
  const at = text.indexOf(part);
  assert.ok(at > cursor, `Rechnungsbeispiel: «${part}» missing or out of order in «${text}»`);
  cursor = at;
}

// Without Anzahlung there is no 1. grosse Rate; without the Vollkasko flag no Vollkasko sentence.
{
  const noDown = leasingExampleForOffer({ ...validOffer, down_payment_pct: 0, vollkasko_required: false }, 29900);
  assert.ok(noDown);
  assert.equal(noDown.firstRateChf, null);
  const noDownText = leasingExampleSentences(noDown).join(" ");
  assert.ok(!noDownText.includes("1. grosse Rate"));
  assert.ok(!noDownText.includes(LEASING_AD_RULES.vollkaskoQuote));
  assert.match(noDownText, /Leasingrate CHF [\d']+\.\d{2} pro Monat/);
}

// The example's rate is the same wherever it is built from (card, listing page, summaries).
assert.deepEqual(leasingExampleForOffer(validOffer, 29900), example);
assert.equal(leasingExampleForOffer(validOffer, null), null);
assert.equal(leasingExampleForOffer(validOffer, 0), null);
assert.equal(leasingExampleForOffer({ ...validOffer, enabled: false }, 29900), null);

// ── The calculator's other choices ──────────────────────────────────────────

{
  const shorter = quoteLeasing(terms, 29900, { termMonths: 36, kmPerYear: 10000, downPaymentPct: 10 });
  assert.ok(shorter);
  assert.ok(shorter.residualChf > example.residualChf, "shorter term, higher Restwert");
  const moreKm = quoteLeasing(terms, 29900, { termMonths: 48, kmPerYear: 25000, downPaymentPct: 10 });
  assert.ok(moreKm);
  assert.ok(moreKm.residualChf < example.residualChf, "more km, lower Restwert");
  assert.ok(moreKm.monthlyRateChf > example.monthlyRateChf, "more km, higher rate");
  const moreDown = quoteLeasing(terms, 29900, { termMonths: 48, kmPerYear: 10000, downPaymentPct: 30 });
  assert.ok(moreDown);
  assert.ok(moreDown.monthlyRateChf < example.monthlyRateChf, "more Anzahlung, lower rate");

  // Out-of-range choices are pulled back into the offer.
  const clamped = quoteLeasing(terms, 29900, { termMonths: 72, kmPerYear: 12345, downPaymentPct: 0 });
  assert.ok(clamped);
  assert.equal(clamped.termMonths, 48);
  assert.equal(clamped.kmPerYear, 10000);
  assert.equal(clamped.downPaymentPct, 10, "never below the garage's minimum");
  assert.deepEqual(clamped, example);

  // The Anzahlung never exceeds what is left after the Restwert.
  const highResidual = leasingTermsFromOffer({ ...validOffer, down_payment_pct: 0, example_residual_pct: 85 }) as LeasingTerms;
  const capped = quoteLeasing(highResidual, 29900, { termMonths: 24, kmPerYear: 10000, downPaymentPct: 40 });
  assert.ok(capped);
  assert.ok(capped.maxDownPaymentPct <= Math.floor(((29900 - capped.residualChf) / 29900) * 100));
  assert.ok(capped.downPaymentChf + capped.residualChf <= 29900);
}

// A lessor's example entered as the form asks for it reproduces the lessor's rate within a few Rappen.
{
  const cembra = leasingTermsFromOffer({
    enabled: true,
    lessor_name: "Cembra Money Bank AG",
    interest_rate_pct: 8.25,
    down_payment_pct: 0,
    no_down_payment: false,
    min_term_months: 24,
    max_term_months: 36,
    example_residual_pct: 9.09,
  }) as LeasingTerms;
  const quote = leasingExample(cembra, 11000);
  assert.ok(quote);
  assert.equal(quote.residualChf, 1000);
  close(quote.monthlyRateChf, 317.65, 0.03, "Cembra example through the offer");
}

console.log("leasing math: all checks passed");
