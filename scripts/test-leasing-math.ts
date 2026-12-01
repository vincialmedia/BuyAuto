/**
 * Checks for the leasing math and the Rechnungsbeispiel: `npx tsx scripts/test-leasing-math.ts`.
 * Exits non-zero on the first failed assertion.
 *
 * Reference vector: Cembra Money Bank's leasing flyer,
 * https://faq.cembra.ch/~/media/docs/b2b/de/cmb_moto_flyer_1_de.pdf (retrieved 1 December 2026):
 * Barkaufpreis CHF 11'000, Restwert CHF 1'000, 36 Monate, Zins nominal 7.95 %,
 * effektiv 8.25 %, Monatsrate CHF 317.65.
 */
import assert from "node:assert/strict";
import {
  annuityDueFactor,
  discountFactor,
  effectivePctFromMonthlyRate,
  effectivePctFromNominalPct,
  impliedMonthlyRate,
  leasingRateInAdvance,
  monthlyRateFromEffectivePct,
} from "../src/lib/buyauto/leasingMath";
import {
  VOLLKASKO_SENTENCE,
  downPaymentAtStep,
  impliedEffectiveRatePct,
  leasingCalculatorModel,
  leasingRateCheck,
  leasingExampleQuote,
  leasingExampleSentences,
  leasingOfferIssues,
  leasingTermsForListing,
  leasingTermsFromOffer,
  quoteWithDownPayment,
  type LeasingTerms,
} from "../src/lib/buyauto/leasingExample";
import { LEASING_AD_RULES, LEASING_MAX_EFFECTIVE_RATE } from "../src/lib/buyauto/facts";
import { formatPercent } from "../src/lib/buyauto/format";

const close = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

/** Present value of everything the lessee pays: Anzahlung, n rates in advance, Restwert at the end. */
function presentValue(downPayment: number, rate: number, residual: number, n: number, i: number): number {
  let pv = downPayment;
  for (let k = 0; k < n; k++) pv += rate / (1 + i) ** k;
  return pv + residual / (1 + i) ** n;
}

// ── The convention: the Cembra example ──────────────────────────────────────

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
// Paid at the end of each month instead, the rate would be higher: the convention matters.
assert.ok(cembraRate * (1 + 0.0795 / 12) > 319, "in arrears the rate would be about 319.76");

// The rate the published figures imply is the published effective rate.
{
  const i = impliedMonthlyRate({ priceChf: 11000, firstPaymentChf: 317.65, monthlyRateChf: 317.65, residualChf: 1000, termMonths: 36 });
  assert.ok(i !== null);
  close(effectivePctFromMonthlyRate(i), 8.25, 0.01, "Cembra implied effective rate");
  close(monthlyRateFromEffectivePct(effectivePctFromMonthlyRate(i)), i, 1e-12, "effective and monthly rate round trip");
}

// Factors and edge cases.
assert.equal(annuityDueFactor(0, 24), 24);
assert.equal(discountFactor(0, 24), 1);
close(annuityDueFactor(0.004, 48), presentValue(0, 1, 0, 48, 0.004), 1e-9, "annuity-due factor");
assert.equal(leasingRateInAdvance({ priceChf: 12000, downPaymentChf: 0, residualChf: 6000, termMonths: 24, monthlyInterestRate: 0 }), 250);
assert.equal(leasingRateInAdvance({ priceChf: 12000, downPaymentChf: 6000, residualChf: 6000, termMonths: 24, monthlyInterestRate: 0 }), 0);
assert.ok(Number.isNaN(leasingRateInAdvance({ priceChf: 0, downPaymentChf: 0, residualChf: 0, termMonths: 24, monthlyInterestRate: 0.003 })));
assert.ok(Number.isNaN(leasingRateInAdvance({ priceChf: 1000, downPaymentChf: 0, residualChf: Number.NaN, termMonths: 12, monthlyInterestRate: 0.003 })));
// Payments that add up to less than the price imply no positive rate.
assert.equal(impliedMonthlyRate({ priceChf: 11000, firstPaymentChf: 200, monthlyRateChf: 200, residualChf: 1000, termMonths: 36 }), null);
assert.equal(impliedMonthlyRate({ priceChf: 11000, firstPaymentChf: 0, monthlyRateChf: 317.65, residualChf: 1000, termMonths: 36 }), null);

// ── Offer checks ─────────────────────────────────────────────────────────────

// Figures consistent with 3.99 % effective: Anzahlung CHF 2'990 paid with the first rate.
const validOffer = {
  enabled: true,
  lessor_name: "  Muster Leasing AG. ",
  interest_rate_pct: 3.99,
  down_payment_pct: 10,
  no_down_payment: false,
  min_term_months: 48,
  max_term_months: 48,
  km_options: [10000],
  example_price_chf: 29900,
  example_first_rate_chf: 3336.12,
  example_monthly_rate_chf: 346.12,
  example_residual_chf: 13455,
  example_deposit_chf: 0,
  vollkasko: "required_not_included",
};

assert.deepEqual(leasingOfferIssues(validOffer), []);

const issueFields = (patch: Record<string, unknown>) => leasingOfferIssues({ ...validOffer, ...patch }).map((i) => i.field);

assert.deepEqual(issueFields({ lessor_name: "" }), ["lessor_name"]);
assert.deepEqual(issueFields({ lessor_name: "A".repeat(81) }), ["lessor_name"]);
assert.deepEqual(issueFields({ interest_rate_pct: undefined }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: 0 }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: LEASING_MAX_EFFECTIVE_RATE.pct + 0.01 }), ["interest_rate_pct"]);
assert.deepEqual(issueFields({ interest_rate_pct: LEASING_MAX_EFFECTIVE_RATE.pct }), []);
assert.match(leasingOfferIssues({ ...validOffer, interest_rate_pct: 39 })[0].message, /Höchstzinssatz/);
assert.deepEqual(issueFields({ min_term_months: undefined, max_term_months: undefined }), ["term_months"]);
assert.deepEqual(issueFields({ min_term_months: 36, max_term_months: 48 }), ["term_months"]);
assert.deepEqual(issueFields({ min_term_months: 6, max_term_months: 6 }), ["term_months"]);
assert.deepEqual(issueFields({ min_term_months: 36.5, max_term_months: 36.5 }), ["term_months"]);
assert.deepEqual(issueFields({ km_options: [] }), ["km_per_year"]);
assert.deepEqual(issueFields({ km_options: [500] }), ["km_per_year"]);
assert.deepEqual(issueFields({ example_price_chf: undefined }), ["price_chf"]);
assert.deepEqual(issueFields({ example_monthly_rate_chf: undefined }), ["monthly_rate_chf"]);
assert.deepEqual(issueFields({ example_monthly_rate_chf: 0 }), ["monthly_rate_chf"]);
assert.deepEqual(issueFields({ example_residual_chf: undefined }), ["residual_chf"]);
assert.deepEqual(issueFields({ example_deposit_chf: undefined }), ["deposit_chf"]);
assert.deepEqual(issueFields({ example_deposit_chf: -1 }), ["deposit_chf"]);
assert.deepEqual(issueFields({ vollkasko: undefined }), ["vollkasko"]);
assert.deepEqual(issueFields({ vollkasko: "maybe" }), ["vollkasko"]);
// The 1. grosse Rate is optional, but never smaller than the rate it replaces.
assert.deepEqual(issueFields({ example_first_rate_chf: undefined }).includes("first_rate_chf"), false);
assert.deepEqual(issueFields({ example_first_rate_chf: "" }).includes("first_rate_chf"), false);
assert.deepEqual(issueFields({ example_first_rate_chf: 100 }), ["first_rate_chf"]);
assert.deepEqual(issueFields({ example_first_rate_chf: -5 }), ["first_rate_chf"]);
// Cross-checks against the price.
assert.deepEqual(issueFields({ example_residual_chf: 29900 }), ["residual_chf"]);
assert.deepEqual(issueFields({ example_deposit_chf: 30000 }), ["deposit_chf"]);
assert.deepEqual(issueFields({ example_monthly_rate_chf: 100, example_first_rate_chf: 0 }), ["monthly_rate_chf"], "payments below the price");
// Numbers stored as strings still count.
assert.deepEqual(issueFields({ interest_rate_pct: "3.99", min_term_months: "48", max_term_months: "48", example_monthly_rate_chf: "346.12" }), []);

// ── Terms from a stored offer ───────────────────────────────────────────────

assert.equal(leasingTermsFromOffer(null), null);
assert.equal(leasingTermsFromOffer({ ...validOffer, enabled: false }), null);
assert.equal(leasingTermsFromOffer({ ...validOffer, lessor_name: undefined }), null, "no rate without the lessor");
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
assert.equal(terms.termMonths, 48);
assert.equal(terms.kmPerYear, 10000);

// Only for the price the example was made for.
assert.deepEqual(leasingTermsForListing(validOffer, 29900), terms);
assert.equal(leasingTermsForListing(validOffer, 28900), null, "price changed: no rate until the garage updates the example");
assert.equal(leasingTermsForListing(validOffer, null), null);

// ── The Rechnungsbeispiel: the lessor's figures, nothing computed ───────────

const example = leasingExampleQuote(terms);
assert.equal(example.monthlyRateChf, 346.12);
assert.equal(example.firstRateChf, 3336.12);
assert.equal(example.downPaymentChf, 2990);
assert.equal(example.residualChf, 13455);

const sentences = leasingExampleSentences(example);
const text = sentences.join(" ");
const order = [
  "Rechnungsbeispiel: Barzahlungspreis CHF 29'900",
  "1. grosse Rate CHF 3'336.12",
  "Leasingrate ab dem 2. Monat CHF 346.12",
  "Laufzeit 48 Monate",
  "Fahrleistung 10'000 km pro Jahr",
  "Restwert CHF 13'455",
  "keine Kaution",
  `effektiver Jahreszins ${formatPercent(3.99)}.`,
  VOLLKASKO_SENTENCE.required_not_included,
  "Leasinggesellschaft: Muster Leasing AG.",
  LEASING_AD_RULES.overindebtednessNotice,
];
let cursor = -1;
for (const part of order) {
  const at = text.indexOf(part);
  assert.ok(at > cursor, `Rechnungsbeispiel: «${part}» missing or out of order in «${text}»`);
  cursor = at;
}
assert.equal(formatPercent(3.99), "3.99 %");

// Without a 1. grosse Rate, with a Kaution, Vollkasko included.
{
  const plain = leasingTermsFromOffer({
    ...validOffer,
    example_first_rate_chf: 0,
    example_monthly_rate_chf: 410.5,
    example_deposit_chf: 1500,
    vollkasko: "included",
  }) as LeasingTerms;
  assert.ok(plain);
  const quote = leasingExampleQuote(plain);
  assert.equal(quote.firstRateChf, null);
  assert.equal(quote.downPaymentChf, 0);
  const plainText = leasingExampleSentences(quote).join(" ");
  assert.ok(!plainText.includes("1. grosse Rate"));
  assert.ok(plainText.includes("Leasingrate CHF 410.50 pro Monat"));
  assert.ok(plainText.includes("Kaution CHF 1'500"));
  assert.ok(plainText.includes(VOLLKASKO_SENTENCE.included));
}

// The figures check: the effective rate the example implies.
close(impliedEffectiveRatePct(terms) as number, 3.99, 0.02, "implied effective rate of the example");

// ── The calculator: more Anzahlung, nothing else changes ────────────────────

{
  const model = leasingCalculatorModel(terms);
  assert.ok(model);
  assert.equal(model.minDownPaymentChf, 2990);
  // 40 % of the price is 11'960; on the slider's 500 grid from 2'990 that is 11'490.
  assert.equal(model.maxDownPaymentChf, 11490);
  assert.equal((model.maxDownPaymentChf - model.minDownPaymentChf) % model.stepChf, 0, "maximum on the slider grid");

  // At the example's Anzahlung the calculator shows the example itself.
  assert.deepEqual(quoteWithDownPayment(terms, model, 2990), example);
  assert.deepEqual(quoteWithDownPayment(terms, model, 0), example, "never below the example's Anzahlung");

  const more = quoteWithDownPayment(terms, model, 7990);
  assert.ok(more.monthlyRateChf < example.monthlyRateChf, "more Anzahlung, lower rate");
  assert.equal(more.firstRateChf, Math.round((7990 + more.monthlyRateChf) * 100) / 100);
  assert.equal(more.residualChf, example.residualChf);
  assert.equal(more.termMonths, example.termMonths);
  // Rounded up: at the example's implied rate the payments are worth at least the price.
  const pv = presentValue(7990, more.monthlyRateChf, more.residualChf, 48, model.monthlyInterestRate);
  assert.ok(pv >= 29900 - 1e-6 && pv < 29900 + 0.01 * model.annuityFactor + 1e-6, `present value ${pv}`);
  // Capped at the maximum.
  assert.deepEqual(quoteWithDownPayment(terms, model, 1e9), quoteWithDownPayment(terms, model, model.maxDownPaymentChf));

  // No room above the example's Anzahlung: no calculator. CHF 11'500 is less than
  // one CHF 500 step below 40 % of the price; the rate is the one at 3.99 %.
  const bigDownPayment = 11500;
  const bigRate =
    Math.ceil(
      leasingRateInAdvance({
        priceChf: 29900,
        downPaymentChf: bigDownPayment,
        residualChf: 13455,
        termMonths: 48,
        monthlyInterestRate: monthlyRateFromEffectivePct(3.99),
      }) * 100
    ) / 100;
  const bigFirstRate = leasingTermsFromOffer({
    ...validOffer,
    example_first_rate_chf: bigDownPayment + bigRate,
    example_monthly_rate_chf: bigRate,
  }) as LeasingTerms;
  assert.ok(bigFirstRate);
  assert.ok(leasingRateCheck(bigFirstRate).fits);
  assert.equal(leasingCalculatorModel(bigFirstRate), null);

  // The slider runs over steps: step 0 is the example's Anzahlung, Rappen included.
  const rappen = leasingTermsFromOffer({ ...validOffer, example_first_rate_chf: 3336.47 }) as LeasingTerms;
  const rappenModel = leasingCalculatorModel(rappen);
  assert.ok(rappenModel);
  assert.equal(downPaymentAtStep(rappenModel, 0), 2990.35);
  assert.deepEqual(quoteWithDownPayment(rappen, rappenModel, downPaymentAtStep(rappenModel, 0)), leasingExampleQuote(rappen));
  assert.equal(downPaymentAtStep(rappenModel, 1), 3490.35);
  assert.equal(downPaymentAtStep(rappenModel, rappenModel.stepCount), rappenModel.maxDownPaymentChf);
  assert.equal(downPaymentAtStep(rappenModel, 999), rappenModel.maxDownPaymentChf);
  assert.equal(downPaymentAtStep(rappenModel, -3), 2990.35);
}

// ── The effective rate entered against the figures ──────────────────────────

{
  // Higher than the figures imply (fees, or a typo): saved, flagged in the form, no calculator.
  const higher = leasingTermsFromOffer({ ...validOffer, interest_rate_pct: 6.5 }) as LeasingTerms;
  assert.ok(higher, "a rate above the figures' rate is saved");
  const higherCheck = leasingRateCheck(higher);
  assert.ok(!higherCheck.fits && !higherCheck.fitsInArrears && !higherCheck.tooLow, JSON.stringify(higherCheck));
  assert.equal(leasingCalculatorModel(higher), null, "no calculator when the rate entered isn't the figures' rate");

  // Lower than anything the figures can stand for: a typo …
  const typo = leasingOfferIssues({ ...validOffer, interest_rate_pct: 0.01 });
  assert.deepEqual(typo.map((i) => i.field), ["interest_rate_pct"]);
  assert.match(typo[0].message, /eingetragen sind 0\.01/);
  assert.equal(leasingTermsFromOffer({ ...validOffer, interest_rate_pct: 0.01 }), null);
  // … or the CHF 29'900 example re-confirmed after the price dropped by CHF 1'000.
  assert.deepEqual(issueFields({ example_price_chf: 28900 }), ["interest_rate_pct"]);

  // A lessor that calculates with payments at the end of each month: accepted, no calculator.
  const i = monthlyRateFromEffectivePct(8.25);
  const inAdvance = leasingRateInAdvance({ priceChf: 11000, downPaymentChf: 0, residualChf: 1000, termMonths: 36, monthlyInterestRate: i });
  const arrears = leasingTermsFromOffer({
    enabled: true,
    lessor_name: "Test Leasing AG",
    interest_rate_pct: 8.25,
    min_term_months: 36,
    max_term_months: 36,
    km_options: [10000],
    example_price_chf: 11000,
    example_first_rate_chf: 0,
    example_monthly_rate_chf: Math.round(inAdvance * (1 + i) * 100) / 100,
    example_residual_chf: 1000,
    example_deposit_chf: 0,
    vollkasko: "not_included",
  }) as LeasingTerms;
  assert.ok(arrears, "an example calculated in arrears is accepted");
  const arrearsCheck = leasingRateCheck(arrears);
  assert.ok(arrearsCheck.fitsInArrears && !arrearsCheck.fits && !arrearsCheck.tooLow, JSON.stringify(arrearsCheck));
  assert.equal(leasingCalculatorModel(arrears), null);

  // The example itself fits.
  const fitting = leasingRateCheck(terms);
  assert.ok(fitting.fits && !fitting.tooLow);
}

// A lessor's example entered as the form asks for it prints exactly the lessor's figures.
{
  const cembra = leasingTermsFromOffer({
    enabled: true,
    lessor_name: "Cembra Money Bank AG",
    interest_rate_pct: 8.25,
    min_term_months: 36,
    max_term_months: 36,
    km_options: [10000],
    example_price_chf: 11000,
    example_first_rate_chf: 0,
    example_monthly_rate_chf: 317.65,
    example_residual_chf: 1000,
    example_deposit_chf: 0,
    vollkasko: "not_included",
  }) as LeasingTerms;
  assert.ok(cembra);
  const quote = leasingExampleQuote(cembra);
  assert.equal(quote.monthlyRateChf, 317.65);
  assert.ok(leasingExampleSentences(quote)[0].includes("Leasingrate CHF 317.65 pro Monat"));
  close(impliedEffectiveRatePct(cembra) as number, 8.25, 0.01, "Cembra implied effective rate through the offer");
}

console.log("leasing math: all checks passed");
