-- Admins can read every garage, so their actions on garage listings pass the
-- garage-owner check.
--
-- Why: apply_listing_seller_metadata (trigger trg_apply_listing_seller_metadata,
-- BEFORE INSERT OR UPDATE on public.listings) runs with the caller's rights, not
-- as SECURITY DEFINER. On every write to a garage listing it checks that
-- garage_id belongs to the listing owner by reading public.garages, and RLS on
-- garages lets each owner see only their own row. An admin owns none of them,
-- so the check finds nothing and the write fails with
-- 'garage_id must belong to listing owner'. That breaks every admin action that
-- writes to a garage listing from the browser:
--   - «Freigeben» in the moderation queue and in the details modal
--     (adminService.approveListing)
--   - editing a garage listing in the details modal
--     (adminService.updateListingBusinessEditableFields)
--   - the premium toggle and extending the expiry in the all-listings table
--     (adminService.togglePremium, adminService.extendExpiry)
-- Status changes from the dropdowns, bulk status changes and declines are not
-- affected: they go through /api/admin/listings/update-status, which uses the
-- service role. Private listings are not affected either: the trigger clears
-- their garage_id and never reads garages.
--
-- What changes: one more permissive SELECT policy on public.garages, in the
-- same form as the admin policies on listings, profiles, listing_drafts,
-- listing_inquiries and the dealer_* tables. Owners still see only their own
-- garage, every other account still sees none, and nobody gains write access.
-- The admin user list (userManagementService) reads garages with the admin's
-- session as well, so it starts showing the plan labels it was written to show.
--
-- Additive: no existing policy, function or trigger changes. Created only when
-- missing, so running it twice is harmless.
--
-- Rollback:
--   drop policy if exists "Admins can view all garages" on public.garages;

do $migration$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'garages'
      and policyname = 'Admins can view all garages'
  ) then
    create policy "Admins can view all garages"
      on public.garages
      for select
      using (public.get_my_role() = 'admin');
  end if;
end
$migration$;
