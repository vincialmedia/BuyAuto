-- Who may move a listing into which status.
--
-- Two triggers hold the publish rules, and both had gaps:
--   * enforce_listing_status_authority: a private listing is published by an admin
--     after review. It skips the check when the old status is paused or sold.
--   * enforce_garage_published_listing_requirements: a garage needs a plan and a free
--     slot. It skips the check when the old status is published or paused.
--   * Both fire only on UPDATE OF status.
-- An owner may write every column of their own listing (policy owner_update), so:
--   1. draft -> paused (or sold) -> published put an unreviewed private listing
--      online, and let a garage publish without a plan or past its limit.
--   2. Pausing a car, publishing another and unpausing the first went past the limit,
--      by hand or when sweep_reactivate_paused ended the pause.
--   3. seller_type = 'garage' on a pending private listing published it:
--      auto_publish_garage_listings turns pending into published, and the checks
--      above never fire because status is not in the UPDATE's column list. On a
--      published private listing the same change made it a garage listing without
--      the garage checks.
--   4. An owner could set expired (or active, which the expiry job turns into
--      expired) on an unreviewed listing; the paid relist then publishes it with the
--      service role.
--   5. auto_publish_garage_listings also promotes pending to published when the
--      service role writes it. A draft switched to seller_type 'garage' and paid
--      through the private checkout went online without review, plan or slot; an
--      expired private listing switched to 'garage' did the same through the relist.
--
-- Part 1, trigger zz_guard_listing_status_transition. It runs after every other
-- BEFORE trigger on listings (its name sorts last), on every insert and update, and
-- judges the row as it will be written. The rules apply to a signed-in caller who is
-- not an admin: the browser and the owner RPCs (pause_listing, unpause_listing,
-- mark_listing_sold, mark_listing_available, select_buyer_and_mark_listing_sold,
-- publish_garage_listing, archive_listing, revert_listing_to_draft). The scheduler,
-- the server routes with the service role and admins are not affected.
--   * expired, active, inactive and rejected are set by the scheduler, the server or
--     an admin, never by the owner. draft, pending and archived stay open to owners.
--   * paused is entered only from published or sold, sold only from published or
--     paused. Both therefore mean "was published before".
--   * published: a private listing only from paused or sold (the review happened
--     before). A garage listing only for the caller's own garage, with an
--     entitlement and a free slot, whenever it becomes a published garage listing,
--     by its status or by its seller type.
--   * A garage listing stays a garage listing (seller_type). A listing becomes one
--     only with the owner's garage attached and only as a draft, pending or
--     published listing (published runs the garage checks). Inserts are left to
--     apply_listing_seller_metadata as before.
--
-- Part 2, sweep_reactivate_paused (hourly maintenance). A private listing comes back
-- when its pause ends, as before. A garage listing comes back only while the garage
-- has an entitlement and a free slot; otherwise it stays paused and a later run
-- tries again. Due listings of one garage take the free slots in the order their
-- pauses ended.
--
-- Part 3, auto_publish_garage_listings. A garage's own submit (pending) still goes
-- online at once and passes through the guard. The scheduler, the service role and
-- admins no longer take that shortcut, since the guard does not check them: a
-- pending garage listing they write stays pending.
--
-- Rollback:
--   drop trigger if exists zz_guard_listing_status_transition on public.listings;
--   drop function if exists public.guard_listing_status_transition();
--   and run the previous sweep_reactivate_paused and auto_publish_garage_listings,
--   kept at the end of this file.

create or replace function public.guard_listing_status_transition()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_old_status public.listing_status;
  v_status_changes boolean := true;
  v_garage_owner uuid;
  v_limit integer;
  v_published integer;
begin
  -- Nothing to decide when neither the status nor the seller type changes. Keeps
  -- the many updates that touch neither (edits, view counts) free of lookups.
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.seller_type is not distinct from old.seller_type then
    return new;
  end if;

  -- Trusted callers keep every transition: the scheduler and SQL (no user), server
  -- routes with the service role, admins.
  if auth.uid() is null or auth.role() = 'service_role' then
    return new;
  end if;
  if public.get_my_role() = 'admin' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_old_status := old.status;
    v_status_changes := new.status is distinct from old.status;

    if old.seller_type = 'garage' and new.seller_type is distinct from 'garage' then
      raise exception 'listing_seller_type_change_not_allowed'
        using hint = 'A garage listing stays a garage listing.';
    end if;

    -- A listing becomes a garage listing only with the owner's garage attached, and
    -- only as a draft, a pending or a published listing (the last runs the garage
    -- checks below). Not on INSERT: apply_listing_seller_metadata sets the seller
    -- type of a new listing from the owner's role, with or without a garage row.
    if new.seller_type = 'garage' and old.seller_type is distinct from 'garage'
       and (new.garage_id is null
            or new.status not in ('draft'::public.listing_status, 'pending'::public.listing_status,
                                  'published'::public.listing_status)) then
      raise exception 'listing_seller_type_change_not_allowed'
        using hint = 'Only a draft, pending or published listing with the owner''s garage can become a garage listing.';
    end if;
  end if;

  if v_status_changes then
    if new.status in ('expired'::public.listing_status, 'active'::public.listing_status,
                      'inactive'::public.listing_status, 'rejected'::public.listing_status) then
      raise exception 'listing_status_change_not_allowed'
        using hint = 'This status is set by BuyAuto, not by the owner.';
    end if;

    if new.status = 'paused'::public.listing_status then
      if v_old_status is null
         or v_old_status not in ('published'::public.listing_status, 'sold'::public.listing_status) then
        raise exception 'listing_status_change_not_allowed'
          using hint = 'Only a published listing can be paused.';
      end if;
      return new;
    end if;

    if new.status = 'sold'::public.listing_status then
      if v_old_status is null
         or v_old_status not in ('published'::public.listing_status, 'paused'::public.listing_status) then
        raise exception 'listing_status_change_not_allowed'
          using hint = 'Only a published or paused listing can be marked as sold.';
      end if;
      return new;
    end if;
  end if;

  if new.status is distinct from 'published'::public.listing_status then
    return new;
  end if;

  -- The row will be a published listing. A garage listing is checked whenever it
  -- becomes one, by its status or by its seller type; an unchanged one returned at
  -- the top.
  if new.seller_type = 'garage' then
    if new.garage_id is null then
      raise exception 'Garage ID missing';
    end if;

    -- Locks the garage row, so two publishes at the same moment cannot both take
    -- the last free slot.
    select g.owner_user_id, coalesce(g.listing_limit, 0)
      into v_garage_owner, v_limit
      from public.garages g
     where g.id = new.garage_id
       for no key update;

    if not found or v_garage_owner is distinct from auth.uid() then
      raise exception 'Not authorized';
    end if;

    if not public.dealer_has_entitlement(new.garage_id) then
      raise exception 'Garage has no active plan';
    end if;

    select count(*)
      into v_published
      from public.listings l
     where l.garage_id = new.garage_id
       and l.status = 'published'::public.listing_status
       and l.id <> new.id;

    if v_published >= v_limit then
      raise exception 'Garage listing limit reached';
    end if;

    return new;
  end if;

  -- A private listing whose status did not change (its seller type was normalised
  -- to private) stays as it is.
  if not v_status_changes then
    return new;
  end if;

  -- A private listing comes back online after a pause or a sale. It went through
  -- the review before it was published the first time.
  if v_old_status in ('paused'::public.listing_status, 'sold'::public.listing_status) then
    return new;
  end if;

  raise exception 'listing_publish_requires_review'
    using hint = 'A private listing is published by an admin after review, not by its owner.';
end;
$function$;

revoke all on function public.guard_listing_status_transition() from public, anon, authenticated;

create or replace trigger zz_guard_listing_status_transition
  before insert or update on public.listings
  for each row
  execute function public.guard_listing_status_transition();

create or replace function public.sweep_reactivate_paused()
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'auth'
as $function$
declare
  v_count integer := 0;
  v_row record;
  v_limit integer;
  v_published integer;
begin
  for v_row in
    select l.id, l.seller_type, l.garage_id
      from public.listings l
     where l.status = 'paused'::listing_status
       and l.pause_until is not null
       and l.pause_until <= now()
     order by l.pause_until, l.id
  loop
    -- A garage listing comes back only while the garage has a plan and a free slot.
    -- Otherwise it stays paused and a later run tries again.
    if v_row.seller_type = 'garage' then
      if v_row.garage_id is null or not public.dealer_has_entitlement(v_row.garage_id) then
        continue;
      end if;

      select coalesce(g.listing_limit, 0)
        into v_limit
        from public.garages g
       where g.id = v_row.garage_id;

      select count(*)
        into v_published
        from public.listings p
       where p.garage_id = v_row.garage_id
         and p.status = 'published'::listing_status;

      if v_published >= coalesce(v_limit, 0) then
        continue;
      end if;
    end if;

    update public.listings l
       set status = 'published'::listing_status,
           expires_at = case
             when l.expires_at is null then null
             else l.expires_at + (least(now(), l.pause_until) - coalesce(l.paused_at, l.pause_until))
           end,
           paused_at = null,
           pause_until = null,
           updated_at = now()
     where l.id = v_row.id
       -- Re-checked at write time: the owner may have ended or moved the pause
       -- since the loop read the row.
       and l.status = 'paused'::listing_status
       and l.pause_until is not null
       and l.pause_until <= now()
       and l.seller_type is not distinct from v_row.seller_type;

    if found then
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$function$;

create or replace function public.auto_publish_garage_listings()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'auth'
as $function$
begin
  -- Only a garage's own submit takes the shortcut; zz_guard_listing_status_transition
  -- then checks owner, plan and free slot. Trusted callers skip the guard, so a
  -- pending garage listing they write stays pending.
  if auth.uid() is null or auth.role() = 'service_role' or public.get_my_role() = 'admin' then
    return new;
  end if;

  if new.seller_type = 'garage' then
    if new.status is null or new.status = 'pending'::listing_status then
      new.status := 'published'::listing_status;
    end if;
  end if;

  return new;
end;
$function$;

-- Previous sweep_reactivate_paused, for the rollback:
--
-- create or replace function public.sweep_reactivate_paused()
--  returns integer
--  language plpgsql
--  security definer
--  set search_path to 'pg_catalog', 'public', 'extensions', 'auth'
-- as $function$
-- declare
--   v_count integer;
-- begin
--   update public.listings l
--   set status = 'published'::listing_status,
--       expires_at = case
--         when l.expires_at is null then null
--         else l.expires_at + (least(now(), l.pause_until) - coalesce(l.paused_at, l.pause_until))
--       end,
--       paused_at = null,
--       pause_until = null,
--       updated_at = now()
--   where l.status = 'paused'::listing_status
--     and l.pause_until is not null
--     and l.pause_until <= now();
--   get diagnostics v_count = row_count;
--   return v_count;
-- end;
-- $function$;
--
-- Previous auto_publish_garage_listings, for the rollback:
--
-- create or replace function public.auto_publish_garage_listings()
--  returns trigger
--  language plpgsql
--  security definer
--  set search_path to 'pg_catalog', 'public', 'extensions', 'auth'
-- as $function$
-- begin
--   if new.seller_type = 'garage' then
--     if new.status is null or new.status = 'pending'::listing_status then
--       new.status := 'published'::listing_status;
--     end if;
--   end if;
--
--   return new;
-- end;
-- $function$;
