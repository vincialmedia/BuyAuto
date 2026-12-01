-- Test of the listing status guard (trigger zz_guard_listing_status_transition,
-- migration 20261201064400_guard_listing_status_transitions.sql).
--
-- Runs every status change of the listing flow, the hourly sweep that ends pauses
-- and every known way around the publish rules as real signed-in users (throwaway
-- private, garage, garage without plan, admin and viewer accounts), then raises an
-- exception that carries the results. The exception rolls everything back: the
-- throwaway users, garages, listings and any queued notification (pg_net only sends
-- committed requests), so nothing is kept and no e-mail goes out.
--
-- Run the whole file as one statement (Supabase SQL editor or MCP execute_sql) and
-- read the result from the error message "GUARD_TEST {...}". "fail": 0 means every
-- case behaved as expected. It tests the guard and the sweep that are installed; the
-- two marked lines let a pre-deploy dry run apply the migration text inside the same
-- transaction (v_apply) or run without the guard to show the old behaviour
-- (v_require_guard false).
--
-- Expected "ok" cases are the app's own flows; "ok=<status>" also checks the
-- listing's status afterwards. Expected "err" cases are the bypasses the guard
-- closes, plus a few that older triggers already blocked. The sweep cases run
-- sweep_reactivate_paused over the whole table; that is rolled back too.
do $harness$
declare
  v_apply text := '';               -- dry run: the migration text
  v_require_guard boolean := true;  -- baseline: false
  v_summary jsonb;

  u_priv uuid := gen_random_uuid();
  u_gar uuid := gen_random_uuid();
  u_gar2 uuid := gen_random_uuid();
  u_admin uuid := gen_random_uuid();
  u_viewer uuid := gen_random_uuid();
  g_ok uuid;
  g_noplan uuid;

  p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; p6 uuid; p7 uuid; p8 uuid; p10 uuid; p11 uuid; p12 uuid; p13 uuid; p14 uuid;
  g1 uuid; g2 uuid; g3 uuid; g4 uuid; g5 uuid; g6 uuid; g7 uuid; g8 uuid;
  h1 uuid; h2 uuid; h3 uuid;

  v_ins text := $s$insert into public.listings (brand, model, title, year, mileage_km, fuel, gearbox, body,
    purchase_price_chf, deal_type, financing_type, user_id, created_by, status, location, canton_code)
    values ('Audi', 'Q3', 'Guard test', 2018, 50000, 'Benzin', 'Automatik', 'SUV', 10000,
    'direct_purchase', 'cash', %L, %L, %L, 'Zürich, ZH', 'ZH')$s$;
  v_finalize text := $s$update public.listings set status = 'pending', draft_delete_at = null,
    archived_at = null, archived_reason = null where id = %L$s$;
begin
  if v_apply <> '' then
    execute v_apply;
  end if;

  if v_require_guard and not exists (
    select 1 from pg_trigger
    where tgname = 'zz_guard_listing_status_transition' and tgrelid = 'public.listings'::regclass
  ) then
    raise exception 'GUARD_TEST guard trigger zz_guard_listing_status_transition is not installed';
  end if;
  if v_require_guard
     and position('dealer_has_entitlement' in pg_get_functiondef('public.sweep_reactivate_paused'::regproc)) = 0 then
    raise exception 'GUARD_TEST sweep_reactivate_paused is not the guarded version';
  end if;
  if v_require_guard
     and position('service_role' in pg_get_functiondef('public.auto_publish_garage_listings'::regproc)) = 0 then
    raise exception 'GUARD_TEST auto_publish_garage_listings is not the guarded version';
  end if;

  -- Helpers, rolled back with everything else.
  create temp table t_results (n serial, id text, expected text, outcome text, status_after text) on commit drop;

  execute $f$
    create function pg_temp.t_as(p_uid uuid, p_role text, p_sql text) returns text
    language plpgsql as $b$
    declare v_err text;
    begin
      if p_role = 'service_role' then
        perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
      elsif p_uid is not null then
        perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
      else
        perform set_config('request.jwt.claims', '', true);
      end if;
      begin
        if p_role is not null then
          execute format('set local role %I', p_role);
        end if;
        execute p_sql;
        reset role;
        perform set_config('request.jwt.claims', '', true);
        return 'ok';
      exception when others then
        v_err := sqlerrm;
        reset role;
        perform set_config('request.jwt.claims', '', true);
        return 'ERR ' || v_err;
      end;
    end $b$
  $f$;

  execute $f$
    create function pg_temp.t_case(p_case text, p_expected text, p_uid uuid, p_role text, p_sql text, p_listing uuid)
    returns void language plpgsql as $b$
    declare v_out text;
    begin
      v_out := pg_temp.t_as(p_uid, p_role, p_sql);
      insert into pg_temp.t_results (id, expected, outcome, status_after)
      values (p_case, p_expected, v_out,
        case when p_listing is null then null
             else coalesce((select l.status::text from public.listings l where l.id = p_listing), 'gone') end);
    end $b$
  $f$;

  execute $f$
    create function pg_temp.t_listing(p_owner uuid, p_seller text, p_garage uuid, p_status text) returns uuid
    language plpgsql as $b$
    declare v_id uuid;
    begin
      insert into public.listings (brand, model, title, year, mileage_km, fuel, gearbox, body,
        purchase_price_chf, deal_type, financing_type, seller_type, garage_id, user_id, created_by,
        status, location, canton_code)
      values ('Audi', 'Q3', 'Guard test', 2018, 50000, 'Benzin', 'Automatik', 'SUV', 10000,
        'direct_purchase', 'cash', p_seller, p_garage, p_owner, p_owner,
        p_status::public.listing_status, 'Zürich, ZH', 'ZH')
      returning id into v_id;
      return v_id;
    end $b$
  $f$;

  -- Throwaway accounts: profiles and garages come from handle_new_user.
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_priv,   'guard-test-' || u_priv   || '@example.invalid', '{"role":"private"}'),
    (u_gar,    'guard-test-' || u_gar    || '@example.invalid', '{"role":"garage","garage_name":"Guard Test Garage"}'),
    (u_gar2,   'guard-test-' || u_gar2   || '@example.invalid', '{"role":"garage","garage_name":"Guard Test Garage 2"}'),
    (u_admin,  'guard-test-' || u_admin  || '@example.invalid', '{"role":"private"}'),
    (u_viewer, 'guard-test-' || u_viewer || '@example.invalid', '{"role":"private"}');
  update public.profiles set role = 'admin' where id = u_admin;

  select id into g_ok from public.garages where owner_user_id = u_gar;
  select id into g_noplan from public.garages where owner_user_id = u_gar2;
  if g_ok is null or g_noplan is null then
    raise exception 'GUARD_TEST fixture garages were not created';
  end if;
  update public.garages set plan = 'growth', listing_limit = 2 where id = g_ok;
  update public.garages set plan = 'no_plan', listing_limit = 0 where id = g_noplan;
  insert into public.dealer_admin_overrides (dealer_id, plan_id, ends_at, notes)
    select g_ok, p.id, now() + interval '30 days', 'guard test' from public.dealer_plans p where p.code = 'growth';

  p1  := pg_temp.t_listing(u_priv, 'private', null, 'published');
  p2  := pg_temp.t_listing(u_priv, 'private', null, 'published');
  p3  := pg_temp.t_listing(u_priv, 'private', null, 'draft');
  p4  := pg_temp.t_listing(u_priv, 'private', null, 'pending');
  p5  := pg_temp.t_listing(u_priv, 'private', null, 'expired');
  p6  := pg_temp.t_listing(u_priv, 'private', null, 'rejected');
  p7  := pg_temp.t_listing(u_priv, 'private', null, 'archived');
  p8  := pg_temp.t_listing(u_priv, 'private', null, 'draft');
  p10 := pg_temp.t_listing(u_priv, 'private', null, 'active');
  p11 := pg_temp.t_listing(u_priv, 'private', null, 'pending');
  p12 := pg_temp.t_listing(u_priv, 'private', null, 'draft');
  p13 := pg_temp.t_listing(u_priv, 'private', null, 'draft');
  p14 := pg_temp.t_listing(u_priv, 'private', null, 'draft');
  g1  := pg_temp.t_listing(u_gar, 'garage', g_ok, 'published');
  g2  := pg_temp.t_listing(u_gar, 'garage', g_ok, 'published');
  g3  := pg_temp.t_listing(u_gar, 'garage', g_ok, 'draft');
  g4  := pg_temp.t_listing(u_gar, 'garage', g_ok, 'draft');
  g5  := pg_temp.t_listing(u_gar, 'garage', g_ok, 'draft');
  g6  := pg_temp.t_listing(u_gar, 'private', null, 'draft');
  g7  := pg_temp.t_listing(u_gar, 'private', null, 'published');  -- reviewed while it was private
  g8  := pg_temp.t_listing(u_gar, 'private', null, 'expired');    -- reviewed, then its runtime ended
  h1  := pg_temp.t_listing(u_gar2, 'garage', g_noplan, 'published');
  h2  := pg_temp.t_listing(u_gar2, 'garage', g_noplan, 'published');
  h3  := pg_temp.t_listing(u_gar2, 'garage', g_noplan, 'draft');
  update public.listings set status = 'paused', paused_at = now(), pause_until = now() + interval '7 days' where id = h2;

  -- Private seller: the app's own flows.
  perform pg_temp.t_case('L01 private pause', 'ok', u_priv, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', p1), p1);
  perform pg_temp.t_case('L02 private unpause', 'ok', u_priv, 'authenticated', format('select public.unpause_listing(%L::uuid)', p1), p1);
  perform pg_temp.t_case('L03 private mark sold', 'ok', u_priv, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', p2), p2);
  perform pg_temp.t_case('L04 private mark available', 'ok', u_priv, 'authenticated', format('select public.mark_listing_available(%L::uuid)', p2), p2);
  perform pg_temp.t_case('L05 private pause again', 'ok', u_priv, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', p2), p2);
  perform pg_temp.t_case('L06 private sold while paused', 'ok', u_priv, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', p2), p2);
  perform pg_temp.t_case('L07 private available -> paused', 'ok', u_priv, 'authenticated', format('select public.mark_listing_available(%L::uuid)', p2), p2);
  perform pg_temp.t_case('L08 private unpause after sale undo', 'ok', u_priv, 'authenticated', format('select public.unpause_listing(%L::uuid)', p2), p2);
  perform pg_temp.t_case('L09 private submit draft (pending)', 'ok', u_priv, 'authenticated', format(v_finalize, p12), p12);
  perform pg_temp.t_case('L10 private revert archived to draft', 'ok', u_priv, 'authenticated', format('select public.revert_listing_to_draft(%L::uuid)', p7), p7);
  perform pg_temp.t_case('L11 private archive', 'ok', u_priv, 'authenticated', format('select public.archive_listing(%L::uuid)', p7), p7);
  perform pg_temp.t_case('L12 private edit published', 'ok', u_priv, 'authenticated', format('update public.listings set title = %L, description = %L, updated_at = now() where id = %L', 'Guard test edit', 'Edit', p1), p1);
  perform pg_temp.t_case('L13 private new draft', 'ok', u_priv, 'authenticated', format(v_ins, u_priv, u_priv, 'draft'), null);
  perform pg_temp.t_case('L14 viewer counts a view', 'ok', u_viewer, 'authenticated', format('select public.increment_listing_view(%L::uuid)', p1), p1);

  -- Private seller: ways around the review.
  perform pg_temp.t_case('M01 private draft -> paused', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', p3), p3);
  perform pg_temp.t_case('M02 private draft -> published', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'published', p3), p3);
  perform pg_temp.t_case('M03 private draft -> sold', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'sold', p8), p8);
  perform pg_temp.t_case('M04 private available on draft', 'err', u_priv, 'authenticated', format('select public.mark_listing_available(%L::uuid)', p8), p8);
  perform pg_temp.t_case('M05 private pending -> seller_type garage', 'err', u_priv, 'authenticated', format('update public.listings set seller_type = %L where id = %L', 'garage', p11), p11);
  perform pg_temp.t_case('M06 private expired -> paused', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', p5), p5);
  perform pg_temp.t_case('M07 private rejected -> paused', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', p6), p6);
  perform pg_temp.t_case('M08 private insert paused', 'err', u_priv, 'authenticated', format(v_ins, u_priv, u_priv, 'paused'), null);
  perform pg_temp.t_case('M09 private insert sold', 'err', u_priv, 'authenticated', format(v_ins, u_priv, u_priv, 'sold'), null);
  perform pg_temp.t_case('M10 private insert published', 'err', u_priv, 'authenticated', format(v_ins, u_priv, u_priv, 'published'), null);
  perform pg_temp.t_case('M11 private draft -> active', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'active', p13), p13);
  perform pg_temp.t_case('M12 private active -> sold', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'sold', p10), p10);
  perform pg_temp.t_case('M13 private active -> paused', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', p10), p10);
  perform pg_temp.t_case('M14 private active -> published', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'published', p10), p10);
  perform pg_temp.t_case('M15 private pending -> published', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'published', p4), p4);
  perform pg_temp.t_case('M16 private draft -> expired (the paid relist would publish it)', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'expired', p13), p13);
  perform pg_temp.t_case('M17 private insert expired', 'err', u_priv, 'authenticated', format(v_ins, u_priv, u_priv, 'expired'), null);
  perform pg_temp.t_case('M18 private published -> seller_type garage', 'err', u_priv, 'authenticated', format('update public.listings set seller_type = %L where id = %L', 'garage', p1), p1);
  perform pg_temp.t_case('M19 private rejected -> expired', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'expired', p6), p6);
  perform pg_temp.t_case('M20 private published -> expired', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'expired', p2), p2);
  perform pg_temp.t_case('M21 private draft -> inactive', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'inactive', p13), p13);
  perform pg_temp.t_case('M22 private draft -> rejected', 'err', u_priv, 'authenticated', format('update public.listings set status = %L where id = %L', 'rejected', p13), p13);
  perform pg_temp.t_case('M23 private draft -> seller_type garage without a garage', 'err', u_priv, 'authenticated', format('update public.listings set seller_type = %L where id = %L', 'garage', p14), p14);

  -- Private seller: more of the app's flows, after the cases above used p1, p2, p6.
  perform pg_temp.t_case('L15 private revert rejected to draft', 'ok=draft', u_priv, 'authenticated', format('select public.revert_listing_to_draft(%L::uuid)', p6), p6);
  perform pg_temp.t_case('L16 private pause', 'ok=paused', u_priv, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', p1), p1);
  update public.listings set pause_until = now() - interval '1 minute' where id = p1 and status = 'paused';  -- the pause ran out
  perform pg_temp.t_case('L17 scheduler ends a private pause', 'ok=published', null, null, 'select public.sweep_reactivate_paused()', p1);

  -- Admin, server routes, scheduler: unchanged.
  perform pg_temp.t_case('A01 admin publishes pending', 'ok', u_admin, 'authenticated', format('update public.listings set status = %L where id = %L', 'published', p4), p4);
  perform pg_temp.t_case('A02 admin declines pending', 'ok=rejected', u_admin, 'authenticated', format('update public.listings set status = %L where id = %L', 'rejected', p11), p11);
  perform pg_temp.t_case('S01 service role publishes draft', 'ok', null, 'service_role', format('update public.listings set status = %L where id = %L', 'published', p3), p3);
  perform pg_temp.t_case('S02 expiry job expires a listing', 'ok=expired', null, 'service_role', format('update public.listings set status = %L where id = %L', 'expired', p2), p2);
  perform pg_temp.t_case('S03 paid relist publishes it again', 'ok=published', null, 'service_role', format('update public.listings set status = %L where id = %L and status = %L', 'published', p2, 'expired'), p2);
  perform pg_temp.t_case('S04 paid checkout submits a private draft for review', 'ok=pending', null, 'service_role', format('update public.listings set payment_status = %L, status = %L where id = %L and status = %L', 'paid', 'pending', p14, 'draft'), p14);
  perform pg_temp.t_case('C01 scheduler publishes draft', 'ok', null, null, format('update public.listings set status = %L where id = %L', 'published', p8), p8);

  -- Garage with plan, limit 2 (g1 and g2 published).
  perform pg_temp.t_case('GL01 garage pause', 'ok', u_gar, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', g1), g1);
  perform pg_temp.t_case('GL02 garage wizard sets garage_id', 'ok', u_gar, 'authenticated', format('update public.listings set garage_id = %L, seller_type = %L where id = %L', g_ok, 'garage', g3), g3);
  perform pg_temp.t_case('GL03 garage publish draft', 'ok', u_gar, 'authenticated', format('select public.publish_garage_listing(%L::uuid)', g3), g3);
  perform pg_temp.t_case('GM01 garage unpause at limit', 'err', u_gar, 'authenticated', format('select public.unpause_listing(%L::uuid)', g1), g1);
  perform pg_temp.t_case('GL04 garage mark sold', 'ok', u_gar, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', g2), g2);
  perform pg_temp.t_case('GL05 garage unpause under limit', 'ok', u_gar, 'authenticated', format('select public.unpause_listing(%L::uuid)', g1), g1);
  perform pg_temp.t_case('GM02 garage available at limit', 'err', u_gar, 'authenticated', format('select public.mark_listing_available(%L::uuid)', g2), g2);
  perform pg_temp.t_case('GL06 garage edit published', 'ok', u_gar, 'authenticated', format('update public.listings set title = %L, updated_at = now() where id = %L', 'Guard test edit', g3), g3);
  perform pg_temp.t_case('GL07 garage pause again', 'ok', u_gar, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', g1), g1);
  perform pg_temp.t_case('GM03 garage listing -> seller_type private', 'err', u_gar, 'authenticated', format('update public.listings set seller_type = %L where id = %L', 'private', g1), g1);
  perform pg_temp.t_case('GM04 garage draft -> paused', 'err', u_gar, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', g4), g4);
  perform pg_temp.t_case('GL08 garage new draft', 'ok', u_gar, 'authenticated', format(v_ins, u_gar, u_gar, 'draft'), null);
  perform pg_temp.t_case('GL09 viewer counts a garage view', 'ok', u_viewer, 'authenticated', format('select public.increment_listing_view(%L::uuid)', g3), g3);
  perform pg_temp.t_case('GL10 garage submit draft (auto-publish)', 'ok', u_gar, 'authenticated', format(v_finalize, g4), g4);
  perform pg_temp.t_case('GM05 garage publish past limit', 'err', u_gar, 'authenticated', format('select public.publish_garage_listing(%L::uuid)', g5), g5);
  perform pg_temp.t_case('GL11 garage own private draft -> garage', 'ok', u_gar, 'authenticated', format('update public.listings set garage_id = %L, seller_type = %L where id = %L', g_ok, 'garage', g6), g6);
  perform pg_temp.t_case('GM06 garage draft -> expired', 'err', u_gar, 'authenticated', format('update public.listings set status = %L where id = %L', 'expired', g5), g5);
  perform pg_temp.t_case('GM07 garage turns a reviewed private listing into a garage listing at the limit', 'err', u_gar, 'authenticated', format('update public.listings set garage_id = %L, seller_type = %L where id = %L', g_ok, 'garage', g7), g7);

  -- The hourly sweep ends pauses (g3 and g4 published, limit 2, g1 paused).
  update public.listings set pause_until = now() - interval '1 minute' where id = g1 and status = 'paused';  -- g1's pause ran out
  perform pg_temp.t_case('GM08 scheduler keeps a garage pause at the limit', 'ok=paused', null, null, 'select public.sweep_reactivate_paused()', g1);
  perform pg_temp.t_case('GL12 garage mark sold', 'ok=sold', u_gar, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', g4), g4);
  perform pg_temp.t_case('GL13 scheduler ends a garage pause under the limit', 'ok=published', null, null, 'select public.sweep_reactivate_paused()', g1);
  perform pg_temp.t_case('GL14 garage pause', 'ok=paused', u_gar, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', g1), g1);
  perform pg_temp.t_case('GL15 garage pause a second car', 'ok=paused', u_gar, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', g3), g3);
  update public.listings set pause_until = now() - interval '2 minutes' where id = g1 and status = 'paused';  -- both pauses ran out, g1's first
  update public.listings set pause_until = now() - interval '1 minute' where id = g3 and status = 'paused';
  perform pg_temp.t_case('GL16 garage publish draft', 'ok=published', u_gar, 'authenticated', format('select public.publish_garage_listing(%L::uuid)', g5), g5);
  perform pg_temp.t_case('GL17 scheduler gives the one free slot to the earlier pause', 'ok=published', null, null, 'select public.sweep_reactivate_paused()', g1);
  perform pg_temp.t_case('GM09 the later pause stays paused', 'ok=paused', null, null, 'select 1', g3);
  perform pg_temp.t_case('GL18 garage mark sold', 'ok=sold', u_gar, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', g5), g5);
  perform pg_temp.t_case('GL19 garage turns a reviewed private listing into a garage listing with a free slot', 'ok=published', u_gar, 'authenticated', format('update public.listings set garage_id = %L, seller_type = %L where id = %L', g_ok, 'garage', g7), g7);
  perform pg_temp.t_case('GM10 garage turns an expired private listing into a garage listing', 'err', u_gar, 'authenticated', format('update public.listings set garage_id = %L, seller_type = %L where id = %L', g_ok, 'garage', g8), g8);
  perform pg_temp.t_case('GM11 paid checkout on a garage draft at the limit stays pending', 'ok=pending', null, 'service_role', format('update public.listings set payment_status = %L, status = %L where id = %L and status = %L', 'paid', 'pending', g6, 'draft'), g6);

  -- Garage without plan (h1 published, h2 paused).
  perform pg_temp.t_case('NM01 no-plan garage unpause', 'err', u_gar2, 'authenticated', format('select public.unpause_listing(%L::uuid)', h2), h2);
  perform pg_temp.t_case('NM02 no-plan garage draft -> paused', 'err', u_gar2, 'authenticated', format('update public.listings set status = %L where id = %L', 'paused', h3), h3);
  perform pg_temp.t_case('NM03 no-plan garage publish draft', 'err', u_gar2, 'authenticated', format('select public.publish_garage_listing(%L::uuid)', h3), h3);
  perform pg_temp.t_case('NL01 no-plan garage pause', 'ok', u_gar2, 'authenticated', format('select public.pause_listing(%L::uuid, 7)', h1), h1);
  perform pg_temp.t_case('NL02 no-plan garage mark sold', 'ok', u_gar2, 'authenticated', format('select public.mark_listing_sold(%L::uuid)', h1), h1);
  perform pg_temp.t_case('NL03 no-plan garage available -> paused', 'ok', u_gar2, 'authenticated', format('select public.mark_listing_available(%L::uuid)', h1), h1);
  perform pg_temp.t_case('NM04 no-plan garage unpause after undo', 'err', u_gar2, 'authenticated', format('select public.unpause_listing(%L::uuid)', h1), h1);
  perform pg_temp.t_case('NL04 no-plan garage archive', 'ok', u_gar2, 'authenticated', format('select public.archive_listing(%L::uuid)', h3), h3);
  update public.listings set pause_until = now() - interval '1 minute' where id = h1 and status = 'paused';  -- h1's pause ran out
  perform pg_temp.t_case('NM05 scheduler keeps a no-plan garage paused', 'ok=paused', null, null, 'select public.sweep_reactivate_paused()', h1);
  perform pg_temp.t_case('NC01 scheduler unpauses garage', 'ok', null, null, format('update public.listings set status = %L, paused_at = null, pause_until = null where id = %L', 'published', h2), h2);

  select jsonb_build_object(
    'guard', v_require_guard,
    'apply_md5', case when v_apply = '' then null else md5(v_apply) end,
    'total', count(*),
    'fail', count(*) filter (where not (
      (expected = 'ok' and outcome = 'ok')
      or (expected = 'err' and outcome like 'ERR%')
      or (expected like 'ok=%' and outcome = 'ok' and status_after = substr(expected, 4)))),
    'results', jsonb_agg(jsonb_build_array(id, expected, outcome, status_after) order by n))
  into v_summary
  from pg_temp.t_results;

  raise exception 'GUARD_TEST %', v_summary::text;
end
$harness$;
