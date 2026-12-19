/**
 * Checks for the «Baujahr (ab)» filter options on /suche, the garage page and
 * the embed: `npx tsx scripts/test-search-year-options.ts`.
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";
import { yearFilterOptions } from "../src/lib/buyauto/search";
import { YEAR_MIN, currentYearMax } from "../src/lib/buyauto/listingContract";

// The range on 19 Dec 2026: the next model year down to the oldest Baujahr of
// a private listing. It used to stop at 1991.
const newest = currentYearMax(new Date("2026-12-19T12:00:00Z"));
assert.equal(newest, 2027);
const years = yearFilterOptions(newest, YEAR_MIN);
assert.equal(years[0], 2027);
assert.equal(years[years.length - 1], 1990);
assert.equal(years.length, 2027 - 1990 + 1);
for (let i = 1; i < years.length; i++) {
  assert.equal(years[i - 1] - years[i], 1, "one option per year, newest first");
}

// The years the search bar and the search form on other pages link to are all in it.
for (const y of [2024, 2023, 2022, 2020, 2018]) assert.ok(years.includes(y), String(y));

// A year from the URL outside the list is added once, in order.
assert.deepEqual(yearFilterOptions(2027, 1990, 1985).slice(-2), [1990, 1985]);
assert.equal(yearFilterOptions(2027, 1990, 1985).length, years.length + 1);
assert.equal(yearFilterOptions(2027, 1990, 2030)[0], 2030);
assert.deepEqual(yearFilterOptions(2027, 1990, 2000), years);

// Nothing to add without a valid year.
for (const v of [undefined, Number.NaN, 0, -5, 2.5]) {
  assert.deepEqual(yearFilterOptions(2027, 1990, v), years, String(v));
}

// The database ceiling (2030) caps the newest option.
const newest2030 = currentYearMax(new Date("2030-06-01T12:00:00Z"));
assert.equal(newest2030, 2030);
assert.equal(yearFilterOptions(newest2030, YEAR_MIN)[0], 2030);

// An empty range stays empty.
assert.deepEqual(yearFilterOptions(1989, 1990), []);

console.log("search year options: all checks passed");
