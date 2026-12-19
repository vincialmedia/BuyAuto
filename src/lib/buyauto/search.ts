/**
 * Shared search contract types.
 *
 * This module used to also ship a ~200-line in-memory demo search engine
 * (getDemoListings + a second `searchListings` over randomly generated cars with
 * Unsplash images, plus formatPrice/formatMileage/getBrandModels/getAllBrands/
 * getAllCantons). It was scaffolding from before the Supabase-backed search
 * existed, and its `searchListings` export collided by name with the real one in
 * services/listingsService — importing from the wrong module silently returned
 * fake cars. Its only consumers were the legacy search UI cluster, which has been
 * removed; the live search is services/listingsService.searchListings.
 */
import { YEAR_MAX_DB } from "./listingContract";
import { Listing } from "./types";

export interface SearchQuery {
  page?: number;
  query?: string;
  brand?: string;
  /** Exact-match set for pages that span several stored brand spellings (see leasingBrands.dbBrands). */
  brands?: string[];
  model?: string;
  variant?: string;
  yearMin?: number;
  yearMax?: number;
  priceMin?: number;
  priceMax?: number;
  kmMax?: number;
  monthsMin?: number;
  monthsMax?: number;
  monthlyOnly?: boolean;
  canton?: string[];
  fuel?: string[];
  gearbox?: string[];
  body?: string[];
  noDeposit?: boolean;
  premiumOnly?: boolean;
  sort?: "relevance" | "priceAsc" | "priceDesc" | "yearDesc" | "monthsAsc" | "monthsDesc" | "kmAsc" | "dateDesc";
  dealType?: "lease_takeover" | "direct_purchase";
  financingType?: "cash" | "leasing";
  garageId?: string;
  /** Results per page (default 12). Brand pages list their whole inventory. */
  pageSize?: number;
}

export type SearchResult = {
  items: Listing[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Years for the «Baujahr (ab)» filter, newest first: newestYear down to
 * oldestYear, both included. A selected year outside that range (an old or
 * hand-written link) is added in its place, so the select shows the filter
 * that is applied instead of an empty field.
 */
export function yearFilterOptions(newestYear: number, oldestYear: number, selected?: number): number[] {
  const years = Array.from({ length: Math.max(0, newestYear - oldestYear + 1) }, (_, i) => newestYear - i);
  if (selected !== undefined && Number.isInteger(selected) && selected > 0 && !years.includes(selected)) {
    years.push(selected);
    years.sort((a, b) => b - a);
  }
  return years;
}

/** The oldest Baujahr a listing can have (garage listings), as listings_year_check allows. */
const OLDEST_LISTING_YEAR = 1900;

/**
 * The «Baujahr (ab)» value of a URL (?yearMin=) on /suche and the embed: a whole
 * year a listing can have, OLDEST_LISTING_YEAR to YEAR_MAX_DB, or undefined.
 * Anything else (2005.5, -5, 0, abc) is dropped, so the applied filter, its chip
 * and the select show the same year, and the query never gets a value the year
 * column rejects.
 */
export function parseYearMinParam(value: string | string[] | undefined): number | undefined {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim();
  if (!raw || !/^\d{4}$/.test(raw)) return undefined;
  const year = Number(raw);
  return year >= OLDEST_LISTING_YEAR && year <= YEAR_MAX_DB ? year : undefined;
}
