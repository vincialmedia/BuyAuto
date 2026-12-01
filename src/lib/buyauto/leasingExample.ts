/**
 * A garage's leasing offer as BuyAuto shows it: the lessor's own
 * Rechnungsbeispiel, exactly as the garage copied it from the lessor's offer,
 * and a calculator that only moves the Anzahlung.
 *
 * What an ad for a car lease states (LEASING_AD_RULES in facts.ts, after SECO):
 * monthly rate, term, Barzahlungspreis, effective annual rate, km per year,
 * Kaution, whether Vollkasko is included, the lessor's name and the
 * overindebtedness notice. The 1. grosse Rate and the Restwert belong to a real
 * example too. These details can't be moved to a linked page, so a leasing rate
 * only appears where all of them stand next to it: on the listing page, never on
 * the search card.
 *
 * BuyAuto computes none of the example's figures. A rate is shown only for a
 * complete offer whose Barzahlungspreis is the listing's current price. The same
 * checks run in the garage's offer form, on save and on display.
 */
import { LEASING_AD_RULES, LEASING_MAX_EFFECTIVE_RATE } from "./facts";
import { formatChf, formatChfRappen, formatPercent, formatSwissInt } from "./format";
import { annuityDueFactor, effectivePctFromMonthlyRate, impliedMonthlyRate } from "./leasingMath";

/** Term range the form accepts, in months. */
export const LEASING_TERM_MIN_MONTHS = 12;
export const LEASING_TERM_MAX_MONTHS = 72;
/** Km per year range the form accepts. */
export const LEASING_KM_MIN = 1000;
export const LEASING_KM_MAX = 100000;
export const LESSOR_NAME_MIN_LENGTH = 2;
export const LESSOR_NAME_MAX_LENGTH = 80;
/** In the calculator a buyer can raise the Anzahlung up to this share of the price. */
export const LEASING_CALCULATOR_MAX_DOWN_PAYMENT_SHARE = 0.4;
/** Step of the calculator's Anzahlung slider, in CHF. */
export const LEASING_CALCULATOR_STEP_CHF = 500;
/** Gap between the effective rate entered and the one the figures imply, in points, above which the form warns. */
export const LEASING_RATE_CHECK_TOLERANCE_PCT = 0.25;

export const VOLLKASKO_OPTIONS = ["required_not_included", "not_included", "included"] as const;
export type VollkaskoOption = (typeof VOLLKASKO_OPTIONS)[number];

/** What the example says about Vollkasko (SECO: inkl. or exkl. Vollkaskoversicherung). */
export const VOLLKASKO_SENTENCE: Record<VollkaskoOption, string> = {
  required_not_included: "Obligatorische Vollkaskoversicherung nicht inbegriffen.",
  not_included: "Vollkaskoversicherung nicht inbegriffen.",
  included: "Vollkaskoversicherung inbegriffen.",
};

export interface LeasingTerms {
  /** Firma der Leasinggesellschaft, as the garage entered it. */
  lessorName: string;
  /** Effektiver Jahreszins in percent, as in the lessor's offer. */
  effectiveRatePct: number;
  termMonths: number;
  kmPerYear: number;
  /** Barzahlungspreis the lessor's example is for. */
  priceChf: number;
  /** 1. grosse Rate; 0 when the offer has none. */
  firstRateChf: number;
  /** Leasingrate (from the 2nd month when there is a 1. grosse Rate). */
  monthlyRateChf: number;
  residualChf: number;
  /** Kaution; 0 when there is none. */
  depositChf: number;
  vollkasko: VollkaskoOption;
}

export type LeasingOfferField =
  | "lessor_name"
  | "interest_rate_pct"
  | "term_months"
  | "km_per_year"
  | "monthly_rate_chf"
  | "first_rate_chf"
  | "residual_chf"
  | "deposit_chf"
  | "vollkasko"
  | "price_chf";

export interface LeasingOfferIssue {
  field: LeasingOfferField;
  message: string;
}

/** The stored offer fields the checks read (leasing_offer jsonb, LeasingOffer in types.ts). */
export interface LeasingOfferInput {
  lessor_name?: unknown;
  interest_rate_pct?: unknown;
  min_term_months?: unknown;
  max_term_months?: unknown;
  km_options?: unknown;
  example_price_chf?: unknown;
  example_first_rate_chf?: unknown;
  example_monthly_rate_chf?: unknown;
  example_residual_chf?: unknown;
  example_deposit_chf?: unknown;
  vollkasko?: unknown;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function roundRappen(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The lessor's name without surrounding spaces or a trailing full stop (the example adds its own). */
export function cleanLessorName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").replace(/\.+$/, "").trim() : "";
}

function kmPerYearOf(kmOptions: unknown): number | null {
  return Array.isArray(kmOptions) && kmOptions.length > 0 ? toNumber(kmOptions[0]) : null;
}

function isVollkaskoOption(value: unknown): value is VollkaskoOption {
  return typeof value === "string" && (VOLLKASKO_OPTIONS as readonly string[]).includes(value);
}

const AMOUNT_ZERO_OR_MORE = "Bitte einen Betrag ab 0 eingeben";
const TERM_MESSAGE = `Bitte eine ganze Zahl zwischen ${LEASING_TERM_MIN_MONTHS} und ${LEASING_TERM_MAX_MONTHS} eingeben`;
const KM_MESSAGE = `Bitte eine ganze Zahl zwischen ${formatSwissInt(LEASING_KM_MIN)} und ${formatSwissInt(LEASING_KM_MAX)} eingeben`;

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

  // One term: the example's. The jsonb keeps it in min and max for the database check.
  const minTerm = toNumber(input.min_term_months);
  const maxTerm = toNumber(input.max_term_months);
  const term = minTerm !== null && minTerm === maxTerm ? minTerm : null;
  if (minTerm === null && maxTerm === null) {
    issues.push({ field: "term_months", message: "Laufzeit ist erforderlich" });
  } else if (term === null || !Number.isInteger(term) || term < LEASING_TERM_MIN_MONTHS || term > LEASING_TERM_MAX_MONTHS) {
    issues.push({ field: "term_months", message: TERM_MESSAGE });
  }

  const km = kmPerYearOf(input.km_options);
  if (km === null) {
    issues.push({ field: "km_per_year", message: "Fahrleistung ist erforderlich" });
  } else if (!Number.isInteger(km) || km < LEASING_KM_MIN || km > LEASING_KM_MAX) {
    issues.push({ field: "km_per_year", message: KM_MESSAGE });
  }

  const price = toNumber(input.example_price_chf);
  if (price === null || price <= 0) {
    issues.push({ field: "price_chf", message: "Barzahlungspreis fehlt" });
  }

  const monthly = toNumber(input.example_monthly_rate_chf);
  if (monthly === null) {
    issues.push({ field: "monthly_rate_chf", message: "Leasingrate ist erforderlich" });
  } else if (monthly <= 0) {
    issues.push({ field: "monthly_rate_chf", message: "Bitte einen Betrag über 0 eingeben" });
  }

  // Optional: empty means the offer has no 1. grosse Rate.
  const first = input.example_first_rate_chf === undefined || input.example_first_rate_chf === null || input.example_first_rate_chf === ""
    ? 0
    : toNumber(input.example_first_rate_chf);
  if (first === null || first < 0) {
    issues.push({ field: "first_rate_chf", message: AMOUNT_ZERO_OR_MORE });
  } else if (first > 0 && monthly !== null && monthly > 0 && first < monthly) {
    issues.push({
      field: "first_rate_chf",
      message: "Die 1. grosse Rate ist kleiner als die Leasingrate. Hat die Offerte keine, lass das Feld leer",
    });
  }

  const residual = toNumber(input.example_residual_chf);
  if (residual === null) {
    issues.push({ field: "residual_chf", message: "Restwert ist erforderlich" });
  } else if (residual < 0) {
    issues.push({ field: "residual_chf", message: AMOUNT_ZERO_OR_MORE });
  }

  const deposit = toNumber(input.example_deposit_chf);
  if (deposit === null) {
    issues.push({ field: "deposit_chf", message: "Kaution ist erforderlich (0, wenn keine)" });
  } else if (deposit < 0) {
    issues.push({ field: "deposit_chf", message: AMOUNT_ZERO_OR_MORE });
  }

  if (!isVollkaskoOption(input.vollkasko)) {
    issues.push({ field: "vollkasko", message: "Bitte angeben, ob die Vollkaskoversicherung inbegriffen ist" });
  }

  // Cross-checks once every figure is there.
  if (issues.length === 0 && price !== null && monthly !== null && first !== null && residual !== null && deposit !== null && term !== null) {
    const belowPrice = "Muss kleiner als der Barzahlungspreis sein";
    if (first >= price) issues.push({ field: "first_rate_chf", message: belowPrice });
    if (residual >= price) issues.push({ field: "residual_chf", message: belowPrice });
    if (deposit >= price) issues.push({ field: "deposit_chf", message: belowPrice });

    // With any positive interest the payments add up to more than the price.
    const paid = (first > 0 ? first + monthly * (term - 1) : monthly * term) + residual;
    if (paid < price - 1) {
      issues.push({
        field: "monthly_rate_chf",
        message: "Raten und Restwert ergeben zusammen weniger als den Barzahlungspreis. Prüfe die Werte aus der Offerte",
      });
    }

    // The effective rate shown can't be lower than what the figures stand for,
    // read even the lessee's friendliest way. Lower means a typo, or figures
    // for another price. Higher is allowed: fees can raise a lessor's rate.
    if (issues.length === 0 && rate !== null) {
      const check = rateCheckOf({
        priceChf: price,
        firstRateChf: first,
        monthlyRateChf: monthly,
        residualChf: residual,
        termMonths: term,
        effectiveRatePct: rate,
      });
      if (check.tooLow) {
        issues.push({
          field: "interest_rate_pct",
          message:
            check.impliedPct !== null
              ? `Barzahlungspreis, Raten und Restwert ergeben einen effektiven Jahreszins von ${formatPercent(check.impliedPct)}, eingetragen sind ${formatPercent(rate)}. Prüfe den Zins und die Beträge aus der Offerte`
              : "Barzahlungspreis, Raten und Restwert ergeben einen viel höheren effektiven Jahreszins als eingetragen. Prüfe den Zins und die Beträge aus der Offerte",
        });
      }
    }
  }

  return issues;
}

/** How the effective rate entered relates to the rate the example's figures imply. */
export interface LeasingRateCheck {
  /** Implied by the figures with payments at the start of each month (the Swiss convention, leasingMath.ts). */
  impliedPct: number | null;
  /** The same with payments at the end of each month: the lowest rate the figures can stand for. */
  impliedInArrearsPct: number | null;
  /** The rate entered is the one the figures were calculated with: the calculator may use it. */
  fits: boolean;
  /** The rate entered matches the figures read with payments at the end of each month. */
  fitsInArrears: boolean;
  /** The rate entered is below anything the figures can stand for. */
  tooLow: boolean;
}

function rateCheckOf(f: {
  priceChf: number;
  firstRateChf: number;
  monthlyRateChf: number;
  residualChf: number;
  termMonths: number;
  effectiveRatePct: number;
}): LeasingRateCheck {
  const payments = {
    priceChf: f.priceChf,
    firstPaymentChf: f.firstRateChf > 0 ? f.firstRateChf : f.monthlyRateChf,
    monthlyRateChf: f.monthlyRateChf,
    residualChf: f.residualChf,
    termMonths: f.termMonths,
  };
  const inAdvance = impliedMonthlyRate(payments);
  const inArrears = impliedMonthlyRate({ ...payments, paymentsInAdvance: false });
  const impliedPct = inAdvance === null ? null : effectivePctFromMonthlyRate(inAdvance);
  const impliedInArrearsPct = inArrears === null ? null : effectivePctFromMonthlyRate(inArrears);
  const near = (pct: number | null) => pct !== null && Math.abs(pct - f.effectiveRatePct) <= LEASING_RATE_CHECK_TOLERANCE_PCT;

  const paid =
    (f.firstRateChf > 0 ? f.firstRateChf + f.monthlyRateChf * (f.termMonths - 1) : f.monthlyRateChf * f.termMonths) +
    f.residualChf;
  const tooLow =
    impliedInArrearsPct !== null
      ? f.effectiveRatePct < impliedInArrearsPct - LEASING_RATE_CHECK_TOLERANCE_PCT
      : // No rate found although the payments cover the price: only a rate far above the legal maximum fits.
        paid >= f.priceChf;

  return { impliedPct, impliedInArrearsPct, fits: near(impliedPct), fitsInArrears: near(impliedInArrearsPct), tooLow };
}

/** The rate check for a complete offer (the form's note and the calculator use it). */
export function leasingRateCheck(terms: LeasingTerms): LeasingRateCheck {
  return rateCheckOf({
    priceChf: terms.priceChf,
    firstRateChf: terms.firstRateChf,
    monthlyRateChf: terms.monthlyRateChf,
    residualChf: terms.residualChf,
    termMonths: terms.termMonths,
    effectiveRatePct: terms.effectiveRatePct,
  });
}

/**
 * The cleaned offer fields to store: trimmed lessor name, amounts to the Rappen,
 * whole months and km. down_payment_pct and no_down_payment are derived for
 * older readers of the column. Callers check leasingOfferIssues() first.
 */
export function cleanLeasingOfferFields(input: LeasingOfferInput) {
  const term = toNumber(input.max_term_months) ?? toNumber(input.min_term_months);
  const km = kmPerYearOf(input.km_options);
  const price = toNumber(input.example_price_chf);
  const monthly = toNumber(input.example_monthly_rate_chf);
  const first = toNumber(input.example_first_rate_chf) ?? 0;
  const rate = toNumber(input.interest_rate_pct);
  const residual = toNumber(input.example_residual_chf);
  const deposit = toNumber(input.example_deposit_chf);

  const firstRateChf = first > 0 ? roundRappen(first) : 0;
  const monthlyRateChf = monthly === null ? NaN : roundRappen(monthly);
  const priceChf = price === null ? NaN : Math.round(price);

  return {
    lessor_name: cleanLessorName(input.lessor_name),
    interest_rate_pct: rate === null ? NaN : roundRappen(rate),
    min_term_months: term === null ? NaN : Math.round(term),
    max_term_months: term === null ? NaN : Math.round(term),
    km_options: km === null ? [] : [Math.round(km)],
    example_price_chf: priceChf,
    example_first_rate_chf: firstRateChf,
    example_monthly_rate_chf: monthlyRateChf,
    example_residual_chf: residual === null ? NaN : roundRappen(residual),
    example_deposit_chf: deposit === null ? NaN : roundRappen(deposit),
    vollkasko: isVollkaskoOption(input.vollkasko) ? input.vollkasko : undefined,
    down_payment_pct: firstRateChf > 0 && priceChf > 0 ? roundRappen(((firstRateChf - monthlyRateChf) / priceChf) * 100) : 0,
    no_down_payment: firstRateChf === 0,
  };
}

/** The enabled, complete leasing offer of a listing, or null. */
export function leasingTermsFromOffer(offer: unknown): LeasingTerms | null {
  if (!offer || typeof offer !== "object") return null;
  const o = offer as LeasingOfferInput & { enabled?: unknown };
  if (o.enabled !== true) return null;
  if (leasingOfferIssues(o).length > 0) return null;

  const clean = cleanLeasingOfferFields(o);
  return {
    lessorName: clean.lessor_name,
    effectiveRatePct: clean.interest_rate_pct,
    termMonths: clean.max_term_months,
    kmPerYear: clean.km_options[0],
    priceChf: clean.example_price_chf,
    firstRateChf: clean.example_first_rate_chf,
    monthlyRateChf: clean.example_monthly_rate_chf,
    residualChf: clean.example_residual_chf,
    depositChf: clean.example_deposit_chf,
    vollkasko: clean.vollkasko as VollkaskoOption,
  };
}

/**
 * The offer's terms when they may be shown on this listing: complete, and made
 * for the listing's current price. After a price change the example is out of
 * date and no rate is shown until the garage enters the lessor's new figures.
 */
export function leasingTermsForListing(offer: unknown, listingPriceChf: number | null | undefined): LeasingTerms | null {
  if (typeof listingPriceChf !== "number" || !Number.isFinite(listingPriceChf)) return null;
  const terms = leasingTermsFromOffer(offer);
  return terms && terms.priceChf === Math.round(listingPriceChf) ? terms : null;
}

export interface LeasingQuote {
  priceChf: number;
  termMonths: number;
  kmPerYear: number;
  /** Anzahlung on top of the first monthly rate (the 1. grosse Rate minus the Leasingrate). */
  downPaymentChf: number;
  /** 1. grosse Rate, or null without one. */
  firstRateChf: number | null;
  /** From the 2nd month when there is a 1. grosse Rate. */
  monthlyRateChf: number;
  residualChf: number;
  depositChf: number;
  effectiveRatePct: number;
  lessorName: string;
  vollkasko: VollkaskoOption;
}

/** The Rechnungsbeispiel: the lessor's figures as entered, nothing computed. */
export function leasingExampleQuote(terms: LeasingTerms): LeasingQuote {
  const hasFirstRate = terms.firstRateChf > 0;
  return {
    priceChf: terms.priceChf,
    termMonths: terms.termMonths,
    kmPerYear: terms.kmPerYear,
    downPaymentChf: hasFirstRate ? roundRappen(terms.firstRateChf - terms.monthlyRateChf) : 0,
    firstRateChf: hasFirstRate ? terms.firstRateChf : null,
    monthlyRateChf: terms.monthlyRateChf,
    residualChf: terms.residualChf,
    depositChf: terms.depositChf,
    effectiveRatePct: terms.effectiveRatePct,
    lessorName: terms.lessorName,
    vollkasko: terms.vollkasko,
  };
}

/** The effective rate the example's figures imply (payments at the start of each month). */
export function impliedEffectiveRatePct(terms: LeasingTerms): number | null {
  return leasingRateCheck(terms).impliedPct;
}

export interface LeasingCalculatorModel {
  /** The example's Anzahlung; the calculator never goes below it. */
  minDownPaymentChf: number;
  maxDownPaymentChf: number;
  stepChf: number;
  /** Steps of stepChf from the minimum to the maximum (the slider runs over 0 … stepCount). */
  stepCount: number;
  /** Monthly rate implied by the lessor's example (the rate its figures were calculated with). */
  monthlyInterestRate: number;
  /** Present value of the n monthly rates per franc of rate, at that rate. */
  annuityFactor: number;
}

/**
 * The calculator only lets the buyer pay more Anzahlung: term, km, Restwert and
 * the lessor's rate stay as in the example. Null when the example leaves no room,
 * or when the effective rate entered isn't the one its figures were calculated
 * with: the calculator prints that rate next to its own result.
 */
export function leasingCalculatorModel(terms: LeasingTerms): LeasingCalculatorModel | null {
  const example = leasingExampleQuote(terms);
  if (!leasingRateCheck(terms).fits) return null;
  const monthlyInterestRate = impliedMonthlyRate({
    priceChf: terms.priceChf,
    firstPaymentChf: terms.firstRateChf > 0 ? terms.firstRateChf : terms.monthlyRateChf,
    monthlyRateChf: terms.monthlyRateChf,
    residualChf: terms.residualChf,
    termMonths: terms.termMonths,
  });
  if (monthlyInterestRate === null) return null;

  const annuityFactor = annuityDueFactor(monthlyInterestRate, terms.termMonths);
  if (!Number.isFinite(annuityFactor) || annuityFactor <= 0) return null;

  // Up to the share of the price, never past the Restwert, and the rate stays at least CHF 1.
  const limitChf = Math.min(
    terms.priceChf * LEASING_CALCULATOR_MAX_DOWN_PAYMENT_SHARE,
    terms.priceChf - terms.residualChf,
    example.downPaymentChf + (terms.monthlyRateChf - 1) * annuityFactor
  );
  // On the slider's grid from the example's Anzahlung, so the maximum shown can be reached.
  const steps = Math.floor((limitChf - example.downPaymentChf) / LEASING_CALCULATOR_STEP_CHF);
  if (steps < 1) return null;

  return {
    minDownPaymentChf: example.downPaymentChf,
    maxDownPaymentChf: roundRappen(example.downPaymentChf + steps * LEASING_CALCULATOR_STEP_CHF),
    stepChf: LEASING_CALCULATOR_STEP_CHF,
    stepCount: steps,
    monthlyInterestRate,
    annuityFactor,
  };
}

/** The Anzahlung at a step of the calculator's slider (0 is the example's). */
export function downPaymentAtStep(model: LeasingCalculatorModel, step: number): number {
  const index = Number.isFinite(step) ? Math.min(model.stepCount, Math.max(0, Math.round(step))) : 0;
  return index === model.stepCount ? model.maxDownPaymentChf : roundRappen(model.minDownPaymentChf + index * model.stepChf);
}

/**
 * The rate with a higher Anzahlung: every extra franc lowers the rate by
 * 1 ÷ äₙ at the rate the lessor's example implies. Rounded up to the Rappen,
 * so the calculator never shows less than the exact amount. At the example's
 * Anzahlung it is the example itself.
 */
export function quoteWithDownPayment(terms: LeasingTerms, model: LeasingCalculatorModel, downPaymentChf: number): LeasingQuote {
  const example = leasingExampleQuote(terms);
  const requested = Number.isFinite(downPaymentChf) ? downPaymentChf : model.minDownPaymentChf;
  const anzahlung = clamp(requested, model.minDownPaymentChf, model.maxDownPaymentChf);
  if (anzahlung === example.downPaymentChf) return example;

  const exact = terms.monthlyRateChf - (anzahlung - example.downPaymentChf) / model.annuityFactor;
  const monthlyRateChf = Math.ceil(exact * 100 - 1e-6) / 100;
  const anzahlungChf = roundRappen(anzahlung);

  return {
    ...example,
    downPaymentChf: anzahlungChf,
    firstRateChf: anzahlungChf > 0 ? roundRappen(anzahlungChf + monthlyRateChf) : null,
    monthlyRateChf,
  };
}

function formatAmount(value: number): string {
  return Number.isInteger(value) ? formatChf(value) : formatChfRappen(value);
}

/**
 * The Rechnungsbeispiel as sentences: the figures (Barzahlungspreis, 1. grosse
 * Rate, Leasingrate, Laufzeit, Fahrleistung, Restwert, Kaution, effektiver
 * Jahreszins), the Vollkasko sentence, the lessor's company name and the
 * overindebtedness notice. The calculator passes its own label for a choice
 * other than the example.
 */
export function leasingExampleSentences(quote: LeasingQuote, label = "Rechnungsbeispiel"): string[] {
  const figures = [`Barzahlungspreis ${formatAmount(quote.priceChf)}`];
  if (quote.firstRateChf !== null) {
    figures.push(`1. grosse Rate ${formatChfRappen(quote.firstRateChf)}`);
    figures.push(`Leasingrate ab dem 2. Monat ${formatChfRappen(quote.monthlyRateChf)}`);
  } else {
    figures.push(`Leasingrate ${formatChfRappen(quote.monthlyRateChf)} pro Monat`);
  }
  figures.push(`Laufzeit ${quote.termMonths} Monate`);
  figures.push(`Fahrleistung ${formatSwissInt(quote.kmPerYear)} km pro Jahr`);
  figures.push(`Restwert ${formatAmount(quote.residualChf)}`);
  figures.push(quote.depositChf > 0 ? `Kaution ${formatAmount(quote.depositChf)}` : "keine Kaution");
  figures.push(`effektiver Jahreszins ${formatPercent(quote.effectiveRatePct)}`);

  return [
    `${label}: ${figures.join(", ")}.`,
    VOLLKASKO_SENTENCE[quote.vollkasko],
    `Leasinggesellschaft: ${quote.lessorName}.`,
    LEASING_AD_RULES.overindebtednessNotice,
  ];
}
