/**
 * What the leasing card shows next to a rate, rendered on the server as the
 * listing page does. A leasing ad states Barzahlungspreis, rate, Laufzeit,
 * effektiver Jahreszins, Fahrleistung, Kaution, Vollkasko, the lessor and the
 * overindebtedness notice (LEASING_AD_RULES in facts.ts); a real example adds
 * the 1. grosse Rate and the Restwert. Run: npx tsx scripts/test-leasing-card.ts
 */
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToString } from "react-dom/server";

import { LeasingCard } from "../src/components/buyauto/detail/LeasingCalculator";
import { LEASING_AD_RULES } from "../src/lib/buyauto/facts";
import { leasingTermsFromOffer, type LeasingTerms } from "../src/lib/buyauto/leasingExample";

// tsx compiles the components' JSX to React.createElement (tsconfig keeps "jsx":
// "preserve" for Next), so React has to be in scope when they render.
(globalThis as unknown as { React: typeof React }).React = React;

const offer = {
  enabled: true,
  lessor_name: "Muster Leasing AG",
  interest_rate_pct: 3.99,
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

function toText(markup: string): string {
  return markup
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ");
}

/**
 * The text of the rendered card. visibleText leaves out the collapsed <details>:
 * the required details have to stand next to the rate, not behind a click.
 */
function render(terms: LeasingTerms, interactive: boolean): { text: string; visibleText: string; html: string } {
  const html = renderToString(createElement(LeasingCard, { terms, interactive }));
  return { text: toText(html), visibleText: toText(html.replace(/<details[\s\S]*?<\/details>/g, "")), html };
}

function assertShows(text: string, expected: string[]) {
  for (const part of expected) assert.ok(text.includes(part), `card misses «${part}» in «${text}»`);
}

const terms = leasingTermsFromOffer(offer) as LeasingTerms;
assert.ok(terms);

const MANDATORY = [
  "CHF 346.12",
  "pro Monat, ab dem 2. Monat",
  "48 Monate",
  "10'000 km pro Jahr",
  "Effektiver Jahreszins 3.99 %",
  "Rechnungsbeispiel",
  "Barzahlungspreis CHF 29'900",
  "1. grosse Rate CHF 3'336.12 Anzahlung und 1. Monatsrate",
  "Restwert CHF 13'455",
  "Kaution Keine",
  "Vollkasko Obligatorisch, nicht in der Rate inbegriffen",
  "Leasinggesellschaft Muster Leasing AG",
  LEASING_AD_RULES.overindebtednessNotice,
  "Unverbindlich",
];

// The example as it is, without the slider (previews, Step 5).
{
  const { visibleText, html } = render(terms, false);
  assertShows(visibleText, MANDATORY);
  assert.ok(!html.includes('role="slider"'), "no slider in the static card");
}

// On the listing page: every detail visible next to the rate, plus the slider;
// only the explanation is collapsed.
{
  const { text, visibleText, html } = render(terms, true);
  assertShows(visibleText, [...MANDATORY, "Anzahlung", "CHF 2'990"]);
  assert.ok(html.includes('role="slider"'), "slider rendered on the server");
  assert.ok(!visibleText.includes("abgezinst"), "the explanation is collapsed");
  assertShows(text, ["So wird gerechnet", "du wählst nur die Anzahlung", "abgezinst"]);
}

// A rate entered that isn't the figures' rate: the example stays, no slider.
{
  const higher = leasingTermsFromOffer({ ...offer, interest_rate_pct: 6.5 }) as LeasingTerms;
  assert.ok(higher);
  const { visibleText, html } = render(higher, true);
  assertShows(visibleText, ["CHF 346.12", "Effektiver Jahreszins 6.50 %", "Rechnungsbeispiel", LEASING_AD_RULES.overindebtednessNotice]);
  assert.ok(!html.includes('role="slider"'), "no slider when the rate doesn't fit the figures");
  assert.ok(!html.includes("So wird gerechnet"));
}

// No 1. grosse Rate, with a Kaution, Vollkasko included.
{
  const plain = leasingTermsFromOffer({
    ...offer,
    example_first_rate_chf: 0,
    example_monthly_rate_chf: 410.5,
    example_deposit_chf: 1500,
    vollkasko: "included",
  }) as LeasingTerms;
  assert.ok(plain);
  const { visibleText } = render(plain, false);
  assertShows(visibleText, ["CHF 410.50", "Kaution CHF 1'500", "Vollkasko In der Rate inbegriffen"]);
  assert.ok(!visibleText.includes("1. grosse Rate"));
  assert.ok(!visibleText.includes("ab dem 2. Monat"));
}

console.log("leasing card: all checks passed");
