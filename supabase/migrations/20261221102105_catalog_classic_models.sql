-- Vehicle catalog: the make Triumph and 21 classic models, so cars built before
-- the catalog's 2010+ coverage can be listed under their real model name.
--
-- Why: step 1 of the listing wizard takes make and model from public.makes and
-- public.models only (src/pages/api/vehicles/makes.ts and models.ts feed strict
-- dropdowns, there is no free text). The catalog was built for model years 2010
-- onwards (catalog/variants/README.md), while garages may list cars built from
-- 1900. The best-known classics have no row and Triumph is missing as a make, so
-- a seller has to pick a wrong model or cannot list the car at all.
--
-- What changes: rows only, no schema, no function, no policy.
--   * public.makes: Triumph.
--   * public.models: Triumph GT6, Spitfire, Stag, TR3, TR4, TR5, TR6, TR7;
--     Volkswagen Käfer, Karmann Ghia; Porsche 356, 912, 914, 924, 928, 944;
--     Citroën 2CV, DS; Jaguar E-Type; Volvo Amazon, P1800.
--   * Every model row carries source = 'catalog_classics_v1', so the batch can be
--     found, hidden or removed as one. public.makes has no source column.
--   * id, is_active and the timestamps come from the column defaults, and
--     normalized_name from the trg_*_normalized_name triggers ("never set it by
--     hand", catalog/variants/README.md).
--   * No variants and no aliases: for these models the "Ausführung" field offers
--     only "Keine Angabe".
--
-- All or nothing: the file is one statement, a DO block. It reads whether the
-- make Triumph exists, runs the two INSERT statements and then checks what is
-- stored in two ways: against a second copy of the list, and against a
-- fingerprint that was computed from the list outside this file. If anything
-- differs, it raises one error that names every difference, and that error
-- undoes both INSERTs, whatever the caller does about transactions. So a batch
-- that is partial, or that differs from the list, stops instead of being
-- committed (the rule in catalog/variants/README.md: "The importer aborts on a
-- collision rather than letting `ON CONFLICT DO NOTHING` drop one silently").
-- The checks, where the key of a name is its normalized_name:
--   a. exactly one make has the key of Triumph and its name is exactly Triumph,
--      and the make INSERT added one row if that make was missing before the run
--      and none if it was there;
--   b. for each of the 21 models: its make is found exactly once by its key, and
--      under that make exactly one row has the model's key, with exactly the
--      listed name and with the tag (source = 'catalog_classics_v1');
--   c. exactly 21 rows carry the tag, and each of them is on the list;
--   d. Käfer and Citroën are stored with their real letters, compared by code
--      point (U+00E4, U+00EB), so a file whose encoding was damaged on the way
--      is caught;
--   e. the fingerprint: the md5 over the name of the make Triumph and, for each
--      row with the tag, the key of its make, its name and the tag, all as
--      stored, equals a constant of this file. A change that is made the same
--      way in both copies of the list can pass a to d. It does not pass e: the
--      constant is hexadecimal and holds no name.
-- Not checked: is_active (a model may be hidden later), the size of the tables,
-- and the labels of Volkswagen, Porsche, Jaguar and Volvo. These four makes are
-- found by their key, and this file does not write them. The checks catch a
-- slip, not an intended edit: a change made the same way in both lists and in
-- the constant, or a change to the checks themselves, passes them.
--
-- Additive, and safe to run again: nothing existing is updated or deleted. A row
-- whose key exists already is skipped by the tables' own unique indexes,
-- makes (normalized_name) and models (make_id, normalized_name), so a second run
-- inserts nothing and passes the checks again, also after the models were
-- hidden. A row of the batch that was deleted in the meantime is inserted
-- again. A run stops with the error if a key is held by a row that is not part
-- of the batch (another name, or no tag). A later run stops as well if
--   * a row of the batch was renamed, lost its tag or was moved to another make;
--   * another row was given the tag: the tag belongs to this batch alone;
--   * one of the six makes was renamed so that its key changed (Volkswagen to
--     VW, for example);
--   * Triumph or Citroën got another label, even one with the same key
--     (TRIUMPH, Citroen).
-- A new label with the same key for Volkswagen, Porsche, Jaguar or Volvo does
-- not stop it.
--
-- Replay on another database: this file creates the make Triumph and no other
-- make. The 13 models of Volkswagen, Porsche, Citroën, Jaguar and Volvo need
-- their make rows, and no migration file creates those five: the first catalog
-- migration (supabase/migrations/20260204172756_migration_b6b085f0.sql) copies
-- its makes from the table vehicle_catalog, which is filled by a seed script
-- and not by a migration. On a database without them, for example one built
-- from the migration files alone, the statement stops with the error, names
-- the makes it did not find and leaves nothing behind, Triumph and its 8 models
-- included. That is on purpose: a catalog that holds only a part of the batch
-- must not count as migrated. Load the base catalog first, then run this file
-- again.
--
-- Rollback:
--   Hide the models (always possible, listings that use them keep working):
--     update public.models set is_active = false where source = 'catalog_classics_v1';
--   Remove the rows. Run the two DELETE statements in one transaction, as
--   written here, so that either both happen or neither. The foreign keys
--   refuse a delete as soon as a listing, a draft, a variant or a VIN cache row
--   points to one of the rows; a draft that holds the make Triumph and no model
--   yet refuses only the second one. Aliases do not refuse it: an alias that
--   points to one of these rows is deleted with it, without a message
--   (vehicle_aliases: ON DELETE CASCADE).
--     begin;
--     delete from public.models where source = 'catalog_classics_v1';
--     delete from public.makes mk
--      where mk.normalized_name = 'triumph'
--        and not exists (select 1 from public.models mo where mo.make_id = mk.id);
--     commit;
--   A make cannot be hidden: public.makes has no is_active, and the "Marke" list
--   shows every make that has a model row, active or not. Triumph leaves that
--   list only when its model rows are deleted.
--
-- Check after applying (read only): expect 21 rows, all active.
--     select mk.name as make, mo.name as model, mo.normalized_name, mo.is_active
--       from public.models mo
--       join public.makes mk on mk.id = mo.make_id
--      where mo.source = 'catalog_classics_v1'
--      order by mk.name, mo.name;
--
-- The file ends with the statement and has no comment after it: a caller that
-- puts its own statement behind the last line must not lose it in a comment.

do $catalog$
declare
  c_tag constant text := 'catalog_classics_v1';
  -- The md5 that check "e" expects. Computed from the list outside this file;
  -- the text that is hashed is described at "e".
  c_fingerprint constant text := 'f8e1f89322c222df24897c87c95e9716';
  v_problems text[] := array[]::text[];  -- one line per failed check
  v_listed uuid[] := array[]::uuid[];    -- the model rows the guard's list leads to
  v_make_missing boolean := false;
  v_triumph_before bigint;               -- makes with the key of Triumph before the INSERTs
  v_ins_makes bigint;                    -- rows the make INSERT added
  v_only_e boolean := false;             -- "e" failed and "a" to "d" found nothing
  v_n bigint;
  v_others bigint;
  v_name text;
  v_other_rows text;
  v_stored text;                         -- the text that "e" hashes
  v_message text;
  r record;
begin
  -- 0. One read before the INSERTs, for check "a": is the make Triumph there?
  select count(*)
    into v_triumph_before
    from public.makes mk
   where mk.normalized_name = public.normalize_vehicle_name('Triumph');

  -- 1. The rows.
  insert into public.makes (name)
  select v.name
  from (values
    ('Triumph')
  ) as v(name)
  on conflict (normalized_name) do nothing;
  get diagnostics v_ins_makes = row_count;

  with a(make, model) as (values
    ('Triumph', 'GT6'),
    ('Triumph', 'Spitfire'),
    ('Triumph', 'Stag'),
    ('Triumph', 'TR3'),
    ('Triumph', 'TR4'),
    ('Triumph', 'TR5'),
    ('Triumph', 'TR6'),
    ('Triumph', 'TR7'),
    ('Volkswagen', 'Käfer'),
    ('Volkswagen', 'Karmann Ghia'),
    ('Porsche', '356'),
    ('Porsche', '912'),
    ('Porsche', '914'),
    ('Porsche', '924'),
    ('Porsche', '928'),
    ('Porsche', '944'),
    ('Citroën', '2CV'),
    ('Citroën', 'DS'),
    ('Jaguar', 'E-Type'),
    ('Volvo', 'Amazon'),
    ('Volvo', 'P1800')
  )
  insert into public.models (make_id, name, source)
  select mk.id, a.model, 'catalog_classics_v1'
  from a
  join public.makes mk on mk.normalized_name = public.normalize_vehicle_name(a.make)
  on conflict (make_id, normalized_name) do nothing;

  -- 2. The guard. From here on the block only reads. It compares the tables
  --    with its own copy of the list: the VALUES list under "b" was written a
  --    second time and is not taken from the INSERT above, so a slip in one
  --    copy shows up as a difference. The same slip in both copies is what "e"
  --    is for. Every difference is collected, and one error at the end names
  --    them all and undoes both INSERTs.

  -- a. The make Triumph: exactly one row has its key, under exactly this name,
  --    and the make INSERT added that row if it was missing, and nothing else.
  select count(*), min(mk.name)
    into v_n, v_name
    from public.makes mk
   where mk.normalized_name = public.normalize_vehicle_name('Triumph');
  if v_n <> 1 then
    v_problems := array_append(v_problems, format(
      'a (make Triumph): %s makes have the key "%s", expected exactly 1',
      v_n, public.normalize_vehicle_name('Triumph')));
  elsif v_name is distinct from 'Triumph' then
    v_problems := array_append(v_problems, format(
      'a (make Triumph): the make with the key "%s" is named "%s", not "Triumph"',
      public.normalize_vehicle_name('Triumph'), v_name));
  end if;
  if v_ins_makes <> 1 - least(v_triumph_before, 1) then
    v_problems := array_append(v_problems, format(
      'a (make Triumph): the make INSERT added %s row(s), expected %s, because the make Triumph %s before this run',
      v_ins_makes, 1 - least(v_triumph_before, 1),
      case when v_triumph_before = 0 then 'did not exist' else 'existed' end));
  end if;

  -- b. Each of the 21 pairs: the make is found exactly once by its key, and
  --    under it exactly one row has the model's key, with exactly this name
  --    and with the tag. A change to the batch must be made in both lists and
  --    in the fingerprint.
  for r in
    with expected(make, model) as (values
      ('Triumph', 'GT6'),
      ('Triumph', 'Spitfire'),
      ('Triumph', 'Stag'),
      ('Triumph', 'TR3'),
      ('Triumph', 'TR4'),
      ('Triumph', 'TR5'),
      ('Triumph', 'TR6'),
      ('Triumph', 'TR7'),
      ('Volkswagen', 'Käfer'),
      ('Volkswagen', 'Karmann Ghia'),
      ('Porsche', '356'),
      ('Porsche', '912'),
      ('Porsche', '914'),
      ('Porsche', '924'),
      ('Porsche', '928'),
      ('Porsche', '944'),
      ('Citroën', '2CV'),
      ('Citroën', 'DS'),
      ('Jaguar', 'E-Type'),
      ('Volvo', 'Amazon'),
      ('Volvo', 'P1800')
    )
    select e.make, e.model,
           public.normalize_vehicle_name(e.make) as make_key,
           public.normalize_vehicle_name(e.model) as model_key,
           (select count(*) from public.makes x
             where x.normalized_name = public.normalize_vehicle_name(e.make)) as make_rows,
           (select count(*) from public.models x
             where x.make_id = mk.id
               and x.normalized_name = public.normalize_vehicle_name(e.model)) as model_rows,
           mo.id as model_id, mo.name as model_name, mo.source as model_source
      from expected e
      left join public.makes mk
        on mk.normalized_name = public.normalize_vehicle_name(e.make)
      left join public.models mo
        on mo.make_id = mk.id
       and mo.normalized_name = public.normalize_vehicle_name(e.model)
     order by e.make, e.model
  loop
    if r.make_rows <> 1 then
      v_make_missing := v_make_missing or r.make_rows = 0;
      v_problems := array_append(v_problems, format(
        'b (%s / %s): %s makes have the key "%s", expected exactly 1',
        r.make, r.model, r.make_rows, r.make_key));
    elsif r.model_rows <> 1 then
      v_problems := array_append(v_problems, format(
        'b (%s / %s): %s rows of the make have the key "%s", expected exactly 1',
        r.make, r.model, r.model_rows, r.model_key));
    else
      v_listed := array_append(v_listed, r.model_id);
      if r.model_name is distinct from r.model then
        v_problems := array_append(v_problems, format(
          'b (%s / %s): the row with the key "%s" is named "%s", not "%s"',
          r.make, r.model, r.model_key, r.model_name, r.model));
      end if;
      if r.model_source is distinct from c_tag then
        v_problems := array_append(v_problems, format(
          'b (%s / %s): the row with the key "%s" has source %L, not %L (not inserted by this run, or inserted with another tag)',
          r.make, r.model, r.model_key, r.model_source, c_tag));
      end if;
    end if;
  end loop;

  -- c. The tag marks these 21 rows and no other row.
  select count(*),
         count(*) filter (where mo.id <> all (v_listed)),
         string_agg(mk.name || ' / ' || mo.name, ', ' order by mk.name, mo.name)
           filter (where mo.id <> all (v_listed))
    into v_n, v_others, v_other_rows
    from public.models mo
    join public.makes mk on mk.id = mo.make_id
   where mo.source = c_tag;
  if v_n <> 21 then
    v_problems := array_append(v_problems, format(
      'c (tag): %s rows in public.models carry source %L, expected exactly 21',
      v_n, c_tag));
  end if;
  if v_others <> 0 then
    v_problems := array_append(v_problems, format(
      'c (tag): %s row(s) with source %L are not on the list: %s',
      v_others, c_tag, left(v_other_rows, 400)));
  end if;

  -- d. The two names with a letter outside ASCII, spelled by code point
  --    (chr(228) = U+00E4, chr(235) = U+00EB). A file whose encoding was
  --    damaged on the way carries the same damage in both lists, which "b"
  --    cannot always see.
  select count(*)
    into v_n
    from public.models mo
    join public.makes mk on mk.id = mo.make_id
   where mk.normalized_name = 'volkswagen'
     and mo.name = 'K' || chr(228) || 'fer';
  if v_n <> 1 then
    v_problems := array_append(v_problems,
      'd (code points): the make with the key "volkswagen" has no model named K + U+00E4 + fer'::text);
  end if;
  select count(*)
    into v_n
    from public.models mo
    join public.makes mk on mk.id = mo.make_id
   where mk.name = 'Citro' || chr(235) || 'n'
     and mo.name in ('2CV', 'DS');
  if v_n <> 2 then
    v_problems := array_append(v_problems,
      'd (code points): the make named Citro + U+00EB + n does not hold both 2CV and DS'::text);
  end if;

  -- e. The fingerprint. What this file writes is read back from the tables as
  --    text: one line for the make it creates and one line for each row with
  --    the tag,
  --      make <name of the make with the key triumph>
  --      model <key of the make> / <name of the model> / <source>
  --    sorted by byte order and joined by line feeds. For the batch of this
  --    file that is 22 lines, and the md5 of their UTF-8 bytes must be
  --    c_fingerprint. The constant was computed from the list outside this
  --    file, so a change that is made the same way in the INSERT list and in
  --    the list under "b" does not pass here.
  select coalesce(string_agg(t.line, E'\n' order by t.line collate "C"), '')
    into v_stored
    from (
      select 'make ' || mk.name as line
        from public.makes mk
       where mk.normalized_name = 'triumph'
      union all
      select 'model ' || mk.normalized_name || ' / ' || mo.name || ' / ' || mo.source
        from public.models mo
        join public.makes mk on mk.id = mo.make_id
       where mo.source = c_tag
    ) t;
  if md5(v_stored) is distinct from c_fingerprint then
    v_only_e := cardinality(v_problems) = 0;
    v_problems := array_append(v_problems, format(
      'e (fingerprint): the make Triumph and the rows with the tag, as stored, give md5 %s, expected %s',
      md5(v_stored), c_fingerprint));
  end if;

  if cardinality(v_problems) > 0 then
    v_message := format(
      E'CATALOG_APPLY stopped with %s problem(s). This error undoes both INSERTs: no row inserted by this run is kept.\n  %s',
      cardinality(v_problems), array_to_string(v_problems, E'\n  '));
    if v_make_missing then
      v_message := v_message
        || E'\n  Note: a make of the list was not found by its key. This file creates only the make Triumph;'
        || ' the other five must exist before it runs. Possible causes: the base catalog is not loaded (on such a'
        || ' database this stop is intended), a make was renamed so that its key changed, the text of this file was'
        || ' damaged on the way (encoding), or the trigger of public.makes derives another key than'
        || ' normalize_vehicle_name().';
    end if;
    if v_only_e then
      v_message := v_message
        || E'\n  Note: checks a to d found nothing, so the stored rows match both lists of this file and differ only'
        || ' from the fingerprint. Either the text that ran is not the tested file (a name, a make or the tag was'
        || ' changed the same way in every place, or the fingerprint was changed), or the makes of this database'
        || ' have other keys than those the fingerprint was computed with (triumph, volkswagen, porsche, citroen,'
        || E' jaguar, volvo). The lines as stored, before this error undid them:\n    '
        || replace(v_stored, E'\n', E'\n    ');
    end if;
    raise exception '%', v_message;
  end if;
end
$catalog$;
