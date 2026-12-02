/**
 * Fixture-driven checks for the TARGA parser. The repo has no test framework,
 * so this is a plain script: `npx tsx scripts/test-targa-parser.ts`.
 * Exits non-zero on the first failed assertion.
 *
 * The fixture is genuine windows-1252 (including 0x80–0x9F chars like € and Š
 * that differ from latin-1) and uses the REAL header names of
 * TG-Automobil.txt, verified against the live file via the Actions dry run
 * (run 32931033426: 224 columns, 210k rows) — including the quirks: the
 * variant lives in "05 Typ; Variante/Version", top speed is spread over four
 * "19 Fahrzeug Vmax ..." range columns, and some columns are unnamed.
 * The five columns from "29 Md. max Nm" to "52 Leergewicht bis" carry the
 * header names the production migration tg_vehicle_types_extract_fields_drop_raw
 * read from the old raw jsonb.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  normalizeHeader,
  parseDateOrNull,
  parseIntOrNull,
  parseNumericOrNull,
  parseTargaStream,
  pgInteger,
  pgRoundedInteger,
  readAnzahlPlaetze,
  readAnzahlTueren,
  readDrehmomentNm,
  readLeergewichtKg,
  TgRecord,
} from "./targa-parser";

async function* inChunks(text: string, size: number): AsyncGenerator<string> {
  for (let i = 0; i < text.length; i += size) {
    yield text.slice(i, i + size);
  }
}

async function main() {
  // --- unit checks on the small helpers -------------------------------------
  assert.equal(normalizeHeader("04 Marke"), "marke");
  assert.equal(normalizeHeader("05 Typ; Variante/Version"), "typ variante version");
  assert.equal(normalizeHeader("26 Bauart Treibstoff"), "bauart treibstoff");
  assert.equal(normalizeHeader("19 Fahrzeug Vmax mech bis"), "fahrzeug vmax mech bis");
  assert.equal(normalizeHeader("﻿Typengenehmigungsnummer"), "typengenehmigungsnummer");
  assert.equal(parseIntOrNull("1'998 cm3"), 1998);
  assert.equal(parseIntOrNull(""), null);
  assert.equal(parseNumericOrNull("140,5"), 140.5);
  assert.equal(parseNumericOrNull("141"), 141);
  assert.equal(parseDateOrNull("01.03.2018"), "2018-03-01");
  assert.equal(parseDateOrNull("2018-03-01"), "2018-03-01");
  assert.equal(parseDateOrNull("20180301"), "2018-03-01");
  assert.equal(parseDateOrNull("garbage"), null);

  // --- the five readers follow the production migration's SQL ---------------
  assert.equal(normalizeHeader("38 Anzahl Türen"), "anzahl tueren");
  assert.equal(normalizeHeader("37 Anzahl Plätze Total von"), "anzahl plaetze total von");
  assert.equal(normalizeHeader("29 Md. max Nm"), "md max nm");
  // nullif(btrim(ltrim(cell, '''')), ''): apostrophes first, then spaces only
  assert.equal(readAnzahlTueren("'4+1"), "4+1");
  assert.equal(readAnzahlTueren("''2-4 "), "2-4");
  assert.equal(readAnzahlTueren(" '4+1"), "'4+1");
  assert.equal(readAnzahlTueren("2+1  /  4+1"), "2+1  /  4+1");
  // btrim strips ASCII spaces only, so a no-break space stays
  assert.equal(readAnzahlTueren("\u00a04+1"), "\u00a04+1");
  assert.equal(readAnzahlTueren("'' "), null);
  assert.equal(readAnzahlTueren(""), null);
  // nullif(btrim(cell), '')::integer: 0 stays 0
  assert.equal(readAnzahlPlaetze(" 5 "), 5);
  assert.equal(readAnzahlPlaetze("0"), 0);
  assert.equal(readAnzahlPlaetze("+7"), 7);
  assert.equal(readAnzahlPlaetze("  "), null);
  assert.throws(() => readAnzahlPlaetze("5.0"));
  assert.throws(() => readAnzahlPlaetze("4-5"));
  // round(replace(nullif(btrim(cell), ''), ',', '.')::numeric)::integer
  assert.equal(readDrehmomentNm("320"), 320);
  assert.equal(readDrehmomentNm("320,5"), 321);
  assert.equal(readDrehmomentNm(" 250,49 "), 250);
  assert.equal(readDrehmomentNm("99.5"), 100);
  assert.equal(readDrehmomentNm(",5"), 1);
  assert.equal(readDrehmomentNm("-2,5"), -3);
  assert.equal(readDrehmomentNm("0"), 0);
  assert.equal(readDrehmomentNm(""), null);
  assert.throws(() => readDrehmomentNm("1'200"));
  assert.throws(() => readDrehmomentNm("320 Nm"));
  assert.throws(() => readDrehmomentNm("1,2,3"));
  // nullif(nullif(btrim(cell), ''), '0')::integer: 0 means unknown
  assert.equal(readLeergewichtKg("1430"), 1430);
  assert.equal(readLeergewichtKg(" 0 "), null);
  assert.equal(readLeergewichtKg(""), null);
  assert.throws(() => readLeergewichtKg("1'430"));
  assert.throws(() => readLeergewichtKg("1430.5"));
  // integer range and no negative zero, as in Postgres
  assert.equal(pgInteger("2147483647"), 2147483647);
  assert.equal(pgInteger("-2147483648"), -2147483648);
  assert.throws(() => pgInteger("2147483648"));
  assert.equal(pgInteger("-0"), 0);
  assert.equal(pgRoundedInteger("2147483647.4"), 2147483647);
  assert.throws(() => pgRoundedInteger("2147483647.5"));
  assert.equal(pgRoundedInteger("-0.4"), 0);
  assert.throws(() => pgRoundedInteger("."));
  assert.equal(pgRoundedInteger("5."), 5);

  // --- fixture: decode windows-1252 and parse -------------------------------
  const bytes = readFileSync(join(__dirname, "fixtures", "TG-fixture.txt"));
  const text = new TextDecoder("windows-1252").decode(bytes);
  assert.ok(text.includes("ŠKODA"), "windows-1252 0x8A (Š) must decode");
  assert.ok(text.includes("€uro"), "windows-1252 0x80 (€) must decode");
  assert.ok(text.includes("Citroën"), "latin-1 range (ë) must decode");

  // Feed in tiny chunks to prove line reassembly across chunk boundaries.
  const records: TgRecord[] = [];
  const result = await parseTargaStream(inChunks(text, 7), (r) => {
    records.push(r);
  });

  assert.equal(result.rowCount, 3);
  assert.equal(result.skipped, 0);
  assert.equal(result.headers.length, 25);
  // Unnamed columns get unique names, so each cell can be looked up.
  assert.equal(result.headers[23], "col_24");
  assert.equal(result.headers[24], "col_25");

  // Mapping must resolve against the real header names.
  assert.equal(result.mapping.tg_nr, "Typengenehmigungsnummer");
  assert.equal(result.mapping.variante, "05 Typ; Variante/Version");
  assert.equal(result.mapping.marke, "04 Marke");
  assert.equal(result.mapping.typ, "04 Typ");
  assert.equal(result.mapping.fahrzeugart, "01 Fahrzeugart");
  assert.equal(result.mapping.karosserieform, "07 Karosserieform");
  assert.equal(result.mapping.karosserieform_code, "07 Karosserieform Code");
  assert.equal(result.mapping.treibstoff, "26 Bauart Treibstoff");
  assert.equal(result.mapping.hubraum_ccm, "27 Hubraum");
  assert.equal(result.mapping.leistung_kw, "28 Leistung kW");
  assert.equal(result.mapping.getriebe, "18 Getriebe 1");
  assert.equal(result.mapping.motor_marke, "25 Motor Marke");
  assert.equal(result.mapping.motor_typ, "25 Motor Typ");
  assert.equal(result.mapping.tg_erteilt, "Typengenehmigung erteilt");
  assert.equal(result.mapping.anzahl_tueren, "38 Anzahl Türen");
  assert.equal(result.mapping.anzahl_plaetze, "37 Anzahl Plätze Total von");
  assert.equal(result.mapping.drehmoment_nm, "29 Md. max Nm");
  assert.equal(result.mapping.leergewicht_von_kg, "52 Leergewicht von");
  assert.equal(result.mapping.leergewicht_bis_kg, "52 Leergewicht bis");
  assert.deepEqual(result.vmaxColumns, [
    "19 Fahrzeug Vmax mech von",
    "19 Fahrzeug Vmax mech bis",
    "19 Fahrzeug Vmax autom von",
    "19 Fahrzeug Vmax autom bis",
  ]);

  // One TG-Nr spans multiple rows — both variants must survive.
  const td812 = records.filter((r) => r.tg_nr === "1TD812");
  assert.equal(td812.length, 2);
  assert.equal(td812[0].variante, "NX35HJ");
  assert.equal(td812[0].marke, "ŠKODA");
  assert.equal(td812[0].hubraum_ccm, 1998);
  assert.equal(td812[0].leistung_kw, 141);
  assert.equal(td812[0].getriebe, "m6");
  assert.equal(td812[0].tg_erteilt, "2018-03-01");
  // vmax = max across the mech/autom range columns present on the row
  assert.equal(td812[0].vmax_kmh, 231);
  assert.equal(td812[1].vmax_kmh, 229);
  assert.equal(td812[1].leistung_kw, 140.5);
  assert.equal(td812[1].getriebe, "a7");

  // Empty cells become null; cp1252-specific chars survive into values.
  const ab345 = records.find((r) => r.tg_nr === "2AB345");
  assert.ok(ab345, "2AB345 must be parsed");
  assert.equal(ab345.variante, null);
  assert.equal(ab345.vmax_kmh, null);
  assert.equal(ab345.marke, "Citroën");
  assert.equal(ab345.typ, "C4 – Édition €uro");
  assert.equal(ab345.tg_erteilt, "2021-11-15");

  // The five fields read from the cells as the production migration did.
  assert.deepEqual(
    records.map((r) => [
      r.anzahl_tueren,
      r.anzahl_plaetze,
      r.drehmoment_nm,
      r.leergewicht_von_kg,
      r.leergewicht_bis_kg,
    ]),
    [
      ["4+1", 5, 320, 1430, 1520],
      ["3 (Schiebetüre)", 5, 321, null, null],
      [null, null, 0, null, 1325],
    ]
  );
  // A cell that is no number is stored as null and reported, not fatal.
  assert.deepEqual(result.unreadable, {
    leergewicht_von_kg: { count: 1, examples: ["1'200"] },
  });
  // The record carries no copy of the source row.
  assert.ok(!("raw" in records[0]), "records carry no raw copy");

  console.log("All TARGA parser checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
