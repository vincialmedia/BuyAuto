-- TARGA: five fields of a type approval get their own columns, filled from
-- the raw jsonb copy of the source row, and raw is dropped.
-- Mirrors the migration of the same name already applied in production.
-- Safe to run again: columns are added only if missing, the backfill runs
-- only while raw exists, and raw is dropped only if it is still there.
--
-- Column              raw key (header in TG-Automobil.txt)
-- anzahl_tueren       "38 Anzahl Türen"              text, e.g. 4+1
-- anzahl_plaetze      "37 Anzahl Plätze Total von"   integer
-- drehmoment_nm       "29 Md. max Nm"                integer, rounded
-- leergewicht_von_kg  "52 Leergewicht von"           integer, 0 counts as empty
-- leergewicht_bis_kg  "52 Leergewicht bis"           integer, 0 counts as empty
--
-- scripts/targa-parser.ts reads the same cells with the same rules, so the
-- weekly ingest (scripts/ingest-targa.ts) keeps these columns filled.

alter table public.tg_vehicle_types
  add column if not exists anzahl_tueren text,
  add column if not exists anzahl_plaetze integer,
  add column if not exists drehmoment_nm integer,
  add column if not exists leergewicht_von_kg integer,
  add column if not exists leergewicht_bis_kg integer;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tg_vehicle_types'
      and column_name = 'raw'
  ) then
    -- Dynamic SQL, so the statement is only planned while raw exists.
    execute $backfill$
      update public.tg_vehicle_types set
        anzahl_tueren = nullif(btrim(ltrim(raw->>'38 Anzahl Türen', '''')), ''),
        anzahl_plaetze = nullif(btrim(raw->>'37 Anzahl Plätze Total von'), '')::integer,
        drehmoment_nm = round(replace(nullif(btrim(raw->>'29 Md. max Nm'), ''), ',', '.')::numeric)::integer,
        leergewicht_von_kg = nullif(nullif(btrim(raw->>'52 Leergewicht von'), ''), '0')::integer,
        leergewicht_bis_kg = nullif(nullif(btrim(raw->>'52 Leergewicht bis'), ''), '0')::integer
    $backfill$;
  end if;
end
$$;

alter table public.tg_vehicle_types drop column if exists raw;
