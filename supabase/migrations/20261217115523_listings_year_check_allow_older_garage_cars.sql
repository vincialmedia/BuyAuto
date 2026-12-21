-- Garages sell classics and Veteranenfahrzeuge built before 1990.
-- Private listings keep the 1990 floor; garage listings may go back to 1900.
-- NULL-safe: a listing without seller_type counts as private (a CHECK that
-- evaluates to NULL would pass, so the garage test is coalesced to false).
-- Strictly wider than the old check (year between 1990 and 2030), so every
-- existing row still passes.
alter table public.listings drop constraint if exists listings_year_check;
alter table public.listings add constraint listings_year_check check (
  year <= 2030
  and (year >= 1990 or (coalesce(seller_type = 'garage', false) and year >= 1900))
);
