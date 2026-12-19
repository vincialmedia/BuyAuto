-- Only garage accounts get garage listings.
--
-- Since 20261217115523 the seller type also decides the Baujahr: a garage listing
-- may go back to 1900, a private one only to 1990. Two ways let a listing become a
-- garage listing, or go online as one, without a garage account:
--
-- 1. Insert. apply_listing_seller_metadata derives the seller type from the
--    owner's role only when none is sent, so a 'garage' sent by a private account
--    is kept (with garage_id NULL), and guard_listing_status_transition judges the
--    seller type on UPDATE only. Such a draft can hold a year before 1990, and a
--    paid private checkout puts it into the review queue.
-- 2. An account switched from garage to private keeps its garages row (the admin
--    role switch changes profiles.role only). It could still switch its own
--    listings to garage and publish them with that garage's plan, without review.
--
-- The trigger zz_guard_listing_garage_seller_role closes both for a signed-in
-- caller who is not an admin. A listing becomes a garage listing (insert or
-- switch), or goes online as one (publish_garage_listing, the auto-publish on
-- submit, «Reaktivieren» after a pause or a sale), only when its owner's account
-- is a garage account (profiles.role = 'garage'). This makes true what the
-- comments in 20260729093000 ("cannot be forged by a private user") and
-- 20261201064400 ("Not on INSERT: apply_listing_seller_metadata sets the seller
-- type of a new listing from the owner's role") assume.
--
-- Not judged:
-- - trusted callers, as in guard_listing_status_transition: the scheduler and SQL
--   (no user), server routes with the service role, admins;
-- - private listings;
-- - a garage listing that stays offline or stays online: edits, photos, prices,
--   view counts, pausing, marking as sold.
--
-- Its name sorts after every BEFORE trigger that fills created_by, seller_type,
-- garage_id or the auto-published status, so it judges the row as it will be
-- written. It only raises; it never changes the row. Before this migration every
-- garage listing belonged to a garage account (checked read-only), so none of them
-- is affected.
--
-- Additive: a new function and a new trigger; nothing existing is replaced.
--
-- Rollback:
--   drop trigger if exists zz_guard_listing_garage_seller_role on public.listings;
--   drop function if exists public.guard_listing_garage_seller_role();

create or replace function public.guard_listing_garage_seller_role()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_owner_role text;
begin
  if new.seller_type is distinct from 'garage' then
    return new;
  end if;

  -- A garage listing that stays offline or stays online: nothing to decide.
  if tg_op = 'UPDATE'
     and old.seller_type = 'garage'
     and (new.status is distinct from 'published'::public.listing_status
          or old.status = 'published'::public.listing_status) then
    return new;
  end if;

  -- Trusted callers keep every path: the scheduler and SQL (no user), server routes
  -- with the service role, admins.
  if auth.uid() is null or auth.role() = 'service_role' then
    return new;
  end if;
  if public.get_my_role() = 'admin' then
    return new;
  end if;

  -- The row becomes a garage listing, or goes online as one: its owner needs a
  -- garage account.
  select p.role
    into v_owner_role
    from public.profiles p
   where p.id = new.created_by;

  if v_owner_role is distinct from 'garage' then
    raise exception 'listing_garage_requires_garage_account'
      using hint = 'Only a garage account can create, switch to or publish a garage listing.';
  end if;

  return new;
end;
$function$;

revoke all on function public.guard_listing_garage_seller_role() from public, anon, authenticated;

create or replace trigger zz_guard_listing_garage_seller_role
  before insert or update on public.listings
  for each row
  execute function public.guard_listing_garage_seller_role();
