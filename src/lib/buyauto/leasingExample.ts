/**
 * A garage's leasing offer as BuyAuto shows it. Every leasing rate on the site
 * comes from quoteLeasing(): the Rechnungsbeispiel on the search card, the
 * listing page and the garage's summaries, and the calculator's other choices.
 *
 * A rate is only shown for a complete offer (leasingTermsFromOffer): the
 * lessor's company name, an effective annual rate within the Höchstzinssatz,
 * terms within BuyAuto's residual curve and the Restwert from the lessor's
 * offer for the example. The example states what an ad with a leasing rate
 * states (LEASING_AD_RULES in facts.ts). The same checks run in the garage's
 * offer form and when the listing is saved (leasingOfferIssues).
 *
 * The example is the offer's longest term with the fewest km per year and the
 * garage's minimum Anzahlung. The Anzahlung is paid together with the first
 * monthly rate, so the example's «1. grosse Rate» is Anzahlung + Monatsrate.
 */
import { LEASING_AD_RULES, LEASING_MAX_EFFECTIVE_RATE } from "./facts";
import { formatChf, formatChfRappen, formatPercent, formatSwissInt } from "./format";
import { anchoredResidualShare, discountFactor, leasingRateInAdvance, monthlyRateFromEffectivePct } from "./leasingMath";

/** Terms the residual curve covers (leasingMath.ts); the form accepts nothing outside them. */
export const LEASING_TERM_MIN_MONTHS = 24;
export const LEASING_TERM_MAX_MONTHS = 60;
/** Highest minimum Anzahlung a garage can set, and the calculator's upper limit. */
export const LEASING_DOWN_PAYMENT_MAX_PCT = 40;
/** Restwert range the form accepts for the example, in percent of the price. */
export const LEASING_RESIDUAL_MIN_PCT = 1;
export const LEASING_RESIDUAL_MAX_PCT = 90;
/** Km packages of every offer (the form has no input for them). */
export const LEASING_KM_OPTIONS: readonly number[] = [10000, 15000, 20000, 25000];
export const LESSOR_NAME_MIN_LENGTH = 2;
export const LESSOR_NAME_MAX_LENGTH = 80;

export interface LeasingTerms {
  /** Firma der Leasinggesellschaft, as the garage entered it. */
  lessorName: string;
  /** Effektiver Jahreszins in percent. */
  effectiveRatePct: number;
  minDownPaymentPct: number;
  minTermMonths: number;
  maxTermMonths: number;
  /** Ascending. */
  kmOptions: number[];
  /** Restwert in percent of the price for the example: longest term, fewest km per year. */
  exampleResidualPct: number;
  vollkaskoRequired: boolean;
}

export type LeasingOfferField =
  | "lessor_name"
  | "interest_rate_pct"
  | "down_payment_pct"
  | "min_term_months"
  | "max_term_months"
  | "example_residual_pct";

export interface LeasingOfferIssue {
  field: LeasingOfferField;
  message: string;
}

/** The offer fields the checks read, as they come from the form or from the database. */
export interface LeasingOfferInput {
  lessor_name?: unknown;
  interest_rate_pct?: unknown;
  down_payment_pct?: unknown;
  no_down_payment?: unknown;
  min_term_months?: unknown;
  max_term_months?: unknown;
  example_residual_pct?: unknown;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The lessor's name without surrounding spaces or a trailing full stop (the example adds its own). */
export function cleanLessorName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").replace(/\.+$/, "").trim() : "";
}

function downPaymentPctOf(input: LeasingOfferInput): number | null {
  return input.no_down_payment === true ? 0 : toNumber(input.down_payment_pct);
}

const TERM_MESSAGE = `Bitte eine ganze Zahl zwischen ${LEASING_TERM_MIN_MONTHS} und ${LEASING_TERM_MAX_MONTHS} eingeben`;

function isValidTerm(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= LEASING_TERM_MIN_MONTHS && value <= LEASING_TERM_MAX_MONTHS;
}

/**
 * Everything that keeps an enabled leasing offer from being shown, with the
 * message for the garage. Used by the offer form, the save path and the display.
 */
export function leasingOfferIssues(input: LeasingOfferInput): LeasingOfferIssue[] {
  const issues: LeasingOfferIssue[] = [];

  const lessorName = cleanLessorName(input.lessor_name);
  if (lessorName.length < LESSOR_NAME_MIN_LENGTH) {
    issues.push({ field: "lessor_name", message: "Leasinggesellschaft ist erforderlich" });
  } else if (lessorName.length > LESSOR_NAME_MAX_LENGTH) {
    issues.push({ field: "lessor_name", message: `Bitte höchstens ${LESSOR_NAME_MAX_LENGTH} Zeichen eingeben` });
  }

  // Above 0, as before: an empty field restored from a draft must never turn into a 0 % offer.
  const rate = toNumber(input.interest_rate_pct);
  if (rate === null) {
    issues.push({ field: "interest_rate_pct", message: "Effektiver Jahreszins ist erforderlich" });
  } else if (rate <= 0) {
    issues.push({ field: "interest_rate_pct", message: "Bitte einen Wert über 0 eingeben" });
  } else if (rate > LEASING_MAX_EFFECTIVE_RATE.pct) {
    issues.push({
      field: "interest_rate_pct",
      message: `Höchstens ${formatPercent(LEASING_MAX_EFFECTIVE_RATE.pct, 0)}: der gesetzliche Höchstzinssatz für Leasingverträge`,
    });
  }

  const downPaymentPct = downPaymentPctOf(input);
  if (downPaymentPct === null) {
    issues.push({ field: "down_payment_pct", message: "Mindestanzahlung ist erforderlich" });
  } else if (downPaymentPct < 0 || downPaymentPct > LEASING_DOWN_PAYMENT_MAX_PCT) {
    issues.push({ field: "down_payment_pct", message: `Bitte zwischen 0 und ${LEASING_DOWN_PAYMENT_MAX_PCT} eingeben` });
  }

  const minTerm = toNumber(input.min_term_months);
  const maxTerm = toNumber(input.max_term_months);
  if (minTerm === null) {
    issues.push({ field: "min_term_months", message: "Mindestlaufzeit ist erforderlich" });
  } else if (!isValidTerm(minTerm)) {
    issues.push({ field: "min_term_months", message: TERM_MESSAGE });
  }
  if (maxTerm === null) {
    issues.push({ field: "max_term_months", message: "Maximallaufzeit ist erforderlich" });
  } else if (!isValidTerm(maxTerm)) {
    issues.push({ field: "max_term_months", message: TERM_MESSAGE });
  } else if (isValidTerm(minTerm) && minTerm > maxTerm) {
    issues.push({ field: "max_term_months", message: "Maximallaufzeit muss mindestens so lang sein wie die Mindestlaufzeit" });
  }

  const residualPct = toNumber(input.example_residual_pct);
  if (residualPct === null) {
    issues.push({ field: "example_residual_pct", message: "Restwert ist erforderlich" });
  } else if (residualPct < LEASING_RESIDUAL_MIN_PCT || residualPct > LEASING_RESIDUAL_MAX_PCT) {
    issues.push({
      field: "example_residual_pct",
      message: `Bitte zwischen ${LEASING_RESIDUAL_MIN_PCT} und ${LEASING_RESIDUAL_MAX_PCT} eingeben`,
    });
  } else if (downPaymentPct !== null && downPaymentPct >= 0 && downPaymentPct + residualPct >= 100) {
    issues.push({ field: "example_residual_pct", message: "Mindestanzahlung und Restwert zusammen müssen kleiner als der Kaufpreis sein" });
  }

  return issues;
}

function kmOptionsOf(value: unknown): number[] {
  const parsed = Array.isArray(value)
    ? value.map((v) => toNumber(v)).filter((v): v is number => v !== null && v > 0).map((v) => Math.round(v))
    : [];
  const unique = Array.from(new Set(parsed)).sort((a, b) => a - b);
  return unique.length > 0 ? unique : [...LEASING_KM_OPTIONS];
}

/**
 * The cleaned offer fields to store: trimmed lessor name, rates rounded to two
 * decimals, whole months, the default km packages. Callers check
 * leasingOfferIssues() first; this only tidies valid input.
 */
export function cleanLeasingOfferFields(input: LeasingOfferInput & { km_options?: unknown; vollkasko_required?: unknown }) {
  const rate = toNumber(input.interest_rate_pct);
  const downPaymentPct = downPaymentPctOf(input);
  const minTerm = toNumber(input.min_term_months);
  const maxTerm = toNumber(input.max_term_months);
  const residualPct = toNumber(input.example_residual_pct);

  return {
    lessor_name: cleanLessorName(input.lessor_name),
    interest_rate_pct: rate === null ? NaN : roundTo(rate, 2),
    down_payment_pct: downPaymentPct === null ? NaN : roundTo(downPaymentPct, 2),
    min_term_months: minTerm === null ? NaN : Math.round(minTerm),
    max_term_months: maxTerm === null ? NaN : Math.round(maxTerm),
    example_residual_pct: residualPct === null ? NaN : roundTo(residualPct, 2),
    km_options: kmOptionsOf(input.km_options),
    vollkasko_required: input.vollkasko_required === true,
  };
}

/** The enabled, complete leasing offer of a listing, or null. Only a complete offer shows a rate. */
export function leasingTermsFromOffer(offer: unknown): LeasingTerms | null {
  if (!offer || typeof offer !== "object") return null;
  const o = offer as LeasingOfferInput & { enabled?: unknown; km_options?: unknown; vollkasko_required?: unknown };
  if (o.enabled !== true) return null;
  if (leasingOfferIssues(o).length > 0) return null;

  const clean = cleanLeasingOfferFields(o);
  return {
    lessorName: clean.lessor_name,
    effectiveRatePct: clean.interest_rate_pct,
    minDownPaymentPct: clean.down_payment_pct,
    minTermMonths: clean.min_term_months,
    maxTermMonths: clean.max_term_months,
    kmOptions: clean.km_options,
    exampleResidualPct: clean.example_residual_pct,
    vollkaskoRequired: clean.vollkasko_required,
  };
}

export interface LeasingChoice {
  termMonths: number;
  kmPerYear: number;
  downPaymentPct: number;
}

export interface LeasingQuote {
  priceChf: number;
  termMonths: number;
  kmPerYear: number;
  downPaymentPct: number;
  downPaymentChf: number;
  /** Anzahlung range the calculator allows for this term and km (the Restwert caps it). */
  minDownPaymentPct: number;
  maxDownPaymentPct: number;
  residualChf: number;
  /** Restwert in percent of the price, as printed. */
  residualPct: number;
  /** Monthly rate in CHF, rounded to the Rappen; from the 2nd month when there is an Anzahlung. */
  monthlyRateChf: number;
  /** 1. grosse Rate = Anzahlung + first monthly rate; null without Anzahlung. */
  firstRateChf: number | null;
  effectiveRatePct: number;
  monthlyInterestRate: number;
  /** Restwert discounted to today, for the calculator's Rechenweg. */
  residualPresentValueChf: number;
  /** Kaufpreis − Anzahlung − discounted Restwert: what the monthly rates pay off. */
  financedChf: number;
  lessorName: string;
  vollkaskoRequired: boolean;
}

function roundRappen(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The example's choice: longest term, fewest km per year, the garage's minimum Anzahlung. */
export function leasingExampleChoice(terms: LeasingTerms): LeasingChoice {
  return {
    termMonths: terms.maxTermMonths,
    kmPerYear: terms.kmOptions[0],
    downPaymentPct: terms.minDownPaymentPct,
  };
}

/**
 * The leasing rate for one choice of term, km per year and Anzahlung. The
 * Restwert is the lessor's for the example and moves along the residual curve
 * for other terms and km. Amounts are whole francs, the rate is rounded to the
 * Rappen and computed from the rounded amounts, so the printed numbers add up.
 */
export function quoteLeasing(terms: LeasingTerms, priceChf: number, choice: LeasingChoice): LeasingQuote | null {
  if (!Number.isFinite(priceChf) || priceChf <= 0) return null;
  const price = Math.round(priceChf);

  const termMonths = clamp(Math.round(Number.isFinite(choice.termMonths) ? choice.termMonths : terms.maxTermMonths), terms.minTermMonths, terms.maxTermMonths);
  const kmPerYear = terms.kmOptions.includes(choice.kmPerYear) ? choice.kmPerYear : terms.kmOptions[0];

  const residualShare = anchoredResidualShare({
    anchorShare: terms.exampleResidualPct / 100,
    anchorTermMonths: terms.maxTermMonths,
    anchorKmPerYear: terms.kmOptions[0],
    termMonths,
    kmPerYear,
  });
  if (!Number.isFinite(residualShare)) return null;
  const residualChf = Math.round(price * residualShare);

  // The Anzahlung can't exceed what is left after the Restwert, nor the calculator's limit.
  const maxDownPaymentPct = Math.floor(clamp(((price - residualChf) / price) * 100, 0, LEASING_DOWN_PAYMENT_MAX_PCT));
  const minDownPaymentPct = Math.min(terms.minDownPaymentPct, maxDownPaymentPct);
  const requested = Number.isFinite(choice.downPaymentPct) ? choice.downPaymentPct : minDownPaymentPct;
  const downPaymentPct = clamp(requested, minDownPaymentPct, maxDownPaymentPct);
  const downPaymentChf = Math.round((price * downPaymentPct) / 100);

  const monthlyInterestRate = monthlyRateFromEffectivePct(terms.effectiveRatePct);
  const rawRate = leasingRateInAdvance({
    priceChf: price,
    downPaymentChf,
    residualChf,
    termMonths,
    monthlyInterestRate,
  });
  if (!Number.isFinite(rawRate) || rawRate <= 0) return null;

  const monthlyRateChf = roundRappen(rawRate);
  const residualPresentValueChf = residualChf * discountFactor(monthlyInterestRate, termMonths);

  return {
    priceChf: price,
    termMonths,
    kmPerYear,
    downPaymentPct,
    downPaymentChf,
    minDownPaymentPct,
    maxDownPaymentPct,
    residualChf,
    residualPct: (residualChf / price) * 100,
    monthlyRateChf,
    firstRateChf: downPaymentChf > 0 ? roundRappen(downPaymentChf + monthlyRateChf) : null,
    effectiveRatePct: terms.effectiveRatePct,
    monthlyInterestRate,
    residualPresentValueChf,
    financedChf: price - downPaymentChf - residualPresentValueChf,
    lessorName: terms.lessorName,
    vollkaskoRequired: terms.vollkaskoRequired,
  };
}

/** The Rechnungsbeispiel of an offer: the one rate the card, the listing page and the garage summaries show. */
export function leasingExample(terms: LeasingTerms, priceChf: number): LeasingQuote | null {
  return quoteLeasing(terms, priceChf, leasingExampleChoice(terms));
}

/** Shortcut for callers that hold the raw offer: its Rechnungsbeispiel, or null without a complete offer. */
export function leasingExampleForOffer(offer: unknown, priceChf: number | null | undefined): LeasingQuote | null {
  if (typeof priceChf !== "number") return null;
  const terms = leasingTermsFromOffer(offer);
  return terms ? leasingExample(terms, priceChf) : null;
}

/**
 * The Rechnungsbeispiel as sentences, in the order of the KS/CS wording proposal:
 * the figures, the Vollkasko note when the lessor requires it, the lessor's
 * company name and the Überschuldungshinweis. The calculator passes its own
 * label for choices other than the example.
 */
export function leasingExampleSentences(quote: LeasingQuote, label = "Rechnungsbeispiel"): string[] {
  const figures = [`Kaufpreis ${formatChf(quote.priceChf)}`];
  if (quote.firstRateChf !== null) {
    figures.push(`1. grosse Rate ${formatChfRappen(quote.firstRateChf)}`);
    figures.push(`Leasingrate ab dem 2. Monat ${formatChfRappen(quote.monthlyRateChf)}`);
  } else {
    figures.push(`Leasingrate ${formatChfRappen(quote.monthlyRateChf)} pro Monat`);
  }
  figures.push(`Laufzeit ${quote.termMonths} Monate`);
  figures.push(`Laufleistung ${formatSwissInt(quote.kmPerYear)} km pro Jahr`);
  figures.push(`Restwert ${formatChf(quote.residualChf)}`);
  figures.push(`effektiver Jahreszins ${formatPercent(quote.effectiveRatePct)}`);

  const sentences = [`${label}: ${figures.join(", ")}.`];
  if (quote.vollkaskoRequired) sentences.push(LEASING_AD_RULES.vollkaskoQuote);
  sentences.push(`Leasinggesellschaft: ${quote.lessorName}.`);
  sentences.push(LEASING_AD_RULES.overindebtednessQuote);
  return sentences;
}
