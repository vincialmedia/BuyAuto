/**
 * Parser for ASTRA TARGA Typengenehmigung TSV exports (TG-Automobil.txt /
 * TG-Moto.txt): tab-separated, windows-1252, one header row with numbered
 * German field names ("04 Marke", "23 Hubraum", ...), one row per
 * transmission/variant so a TG-Nr can span multiple rows.
 *
 * Column names differ slightly between exports and over time, so columns are
 * resolved by normalized-name candidates rather than fixed positions. The
 * ingest dry run prints the detected header + mapping so drift is visible.
 */

export interface TgRecord {
  tg_nr: string;
  variante: string | null;
  marke: string | null;
  typ: string | null;
  fahrzeugart: string | null;
  karosserieform: string | null;
  karosserieform_code: string | null;
  treibstoff: string | null;
  hubraum_ccm: number | null;
  leistung_kw: number | null;
  getriebe: string | null;
  motor_marke: string | null;
  motor_typ: string | null;
  vmax_kmh: number | null;
  tg_erteilt: string | null; // ISO date yyyy-mm-dd
  anzahl_tueren: string | null; // free text, e.g. "4+1"
  anzahl_plaetze: number | null;
  drehmoment_nm: number | null;
  leergewicht_von_kg: number | null;
  leergewicht_bis_kg: number | null;
}

export interface ColumnMapping {
  [target: string]: string | null; // target field -> source header name
}

/** Lowercase, fold umlauts, strip the leading field number and punctuation. */
export function normalizeHeader(name: string): string {
  return name
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/^\d+[a-z]?[\s._-]*/, "") // leading "04 ", "24a " field numbers
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type Matcher = (normalized: string) => boolean;

const eq =
  (...names: string[]): Matcher =>
  (n) =>
    names.includes(n);
const has =
  (...parts: string[]): Matcher =>
  (n) =>
    parts.every((p) => n.includes(p));

/**
 * Candidate matchers per target column, tried in order — first header that
 * matches wins. Ordered so exact/documented names beat fuzzy fallbacks.
 */
const CANDIDATES: Array<{ target: keyof ColumnMapping; matchers: Matcher[] }> = [
  {
    target: "tg_nr",
    matchers: [
      eq("typengenehmigung", "typengenehmigungsnr", "typengenehmigungsnummer", "tg nr", "tg code"),
      (n) => n.includes("typengenehmigung") && !n.includes("erteilt") && !n.includes("datum"),
    ],
  },
  {
    // Real TG-Automobil.txt header: "05 Typ; Variante/Version"
    target: "variante",
    matchers: [
      eq("typ variante version", "variante", "typenvariante", "variante version"),
      (n) => n.includes("variante"),
    ],
  },
  {
    target: "marke",
    matchers: [eq("marke", "fahrzeugmarke", "marke und typ marke")],
  },
  {
    target: "typ",
    matchers: [eq("typ", "fahrzeugtyp", "marke und typ typ")],
  },
  {
    target: "fahrzeugart",
    matchers: [eq("fahrzeugart"), has("fahrzeugart")],
  },
  {
    target: "karosserieform_code",
    matchers: [eq("karosserieform code"), has("karosserie", "code")],
  },
  {
    target: "karosserieform",
    matchers: [eq("karosserieform"), (n) => n.includes("karosserie") && !n.includes("code")],
  },
  {
    target: "treibstoff",
    matchers: [eq("bauart treibstoff", "treibstoff"), has("treibstoff")],
  },
  {
    target: "hubraum_ccm",
    matchers: [eq("hubraum"), has("hubraum")],
  },
  {
    target: "leistung_kw",
    matchers: [eq("leistung kw", "leistung in kw"), has("leistung")],
  },
  {
    // Real file has "18 Getriebe 1".."18 Getriebe 4" — the first is primary.
    target: "getriebe",
    matchers: [
      eq("getriebe 1", "getriebe", "getriebeart"),
      (n) => n.includes("getriebe") && !n.includes("uebersetzung"),
    ],
  },
  {
    target: "motor_marke",
    matchers: [eq("motormarke", "marke des motors"), has("motor", "marke")],
  },
  {
    target: "motor_typ",
    matchers: [eq("motortyp", "typ des motors"), has("motor", "typ")],
  },
  {
    target: "tg_erteilt",
    matchers: [
      eq("typengenehmigung erteilt", "erteilt", "erteilt am", "tg erteilt"),
      (n) => n.includes("erteilt"),
      (n) => n.includes("datum") && n.includes("typengenehmigung"),
    ],
  },
  // The five below are the source keys the production migration
  // tg_vehicle_types_extract_fields_drop_raw read from the old raw jsonb.
  // Exact names only: a fuzzy match could fill a column from the wrong
  // field without anyone noticing, a missing one shows as null in the log.
  {
    target: "anzahl_tueren",
    matchers: [eq("anzahl tueren")], // "38 Anzahl Türen"
  },
  {
    target: "anzahl_plaetze",
    matchers: [eq("anzahl plaetze total von")], // "37 Anzahl Plätze Total von"
  },
  {
    target: "drehmoment_nm",
    matchers: [eq("md max nm")], // "29 Md. max Nm"
  },
  {
    target: "leergewicht_von_kg",
    matchers: [eq("leergewicht von")], // "52 Leergewicht von"
  },
  {
    target: "leergewicht_bis_kg",
    matchers: [eq("leergewicht bis")], // "52 Leergewicht bis"
  },
];

/**
 * The real export has no single top-speed column — it carries ranges per
 * transmission kind ("19 Fahrzeug Vmax mech von/bis", "19 Fahrzeug Vmax autom
 * von/bis"). vmax_kmh is computed as the max across all of them.
 */
export function resolveVmaxColumns(headers: string[]): string[] {
  return headers.filter((h) => {
    const n = normalizeHeader(h);
    return n.includes("vmax") || n.includes("v max") || n.includes("geschwindigkeit");
  });
}

export function resolveColumns(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: ColumnMapping = {};
  const claimed = new Set<number>();

  for (const { target, matchers } of CANDIDATES) {
    mapping[target] = null;
    for (const matcher of matchers) {
      const idx = normalized.findIndex((n, i) => !claimed.has(i) && matcher(n));
      if (idx !== -1) {
        mapping[target] = headers[idx];
        claimed.add(idx);
        break;
      }
    }
  }
  return mapping;
}

export function parseIntOrNull(value: string | undefined): number | null {
  if (!value) return null;
  // First number token only, so unit suffixes ("cm3") don't leak digits in.
  const m = value.match(/\d[\d'’ ]*/);
  if (!m) return null;
  const n = parseInt(m[0].replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
}

export function parseNumericOrNull(value: string | undefined): number | null {
  if (!value) return null;
  const cleaned = value.replace(/'/g, "").replace(",", ".").replace(/[^\d.\-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Accepts dd.mm.yyyy, yyyy-mm-dd and yyyymmdd; returns ISO yyyy-mm-dd. */
export function parseDateOrNull(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  let m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

// --- Fields the production migration moved out of raw ------------------------
// tg_vehicle_types_extract_fields_drop_raw filled these columns from the old
// raw jsonb (the untrimmed cell) with this SQL:
//   anzahl_tueren       nullif(btrim(ltrim(cell, '''')), '')
//   anzahl_plaetze      nullif(btrim(cell), '')::integer
//   drehmoment_nm       round(replace(nullif(btrim(cell), ''), ',', '.')::numeric)::integer
//   leergewicht_*_kg    nullif(nullif(btrim(cell), ''), '0')::integer
// The readers below apply the same rules, so a new ingest stores the same
// values. Where the SQL would raise (a cell that is no number), a reader
// throws; toRecord then stores null and reports the cell (ParseResult.unreadable)
// instead of failing the whole ingest. Postgres also reads 1_000 and 0x10
// (and 1e3 for the torque) as numbers; here they count as unreadable.

/** btrim(text) with one argument: strips spaces only, not tabs or other whitespace. */
function pgBtrim(value: string): string {
  return value.replace(/^ +| +$/g, "");
}

const PG_INT4_MIN = -2147483648;
const PG_INT4_MAX = 2147483647;
// Postgres' number input also skips \t \n \v \f \r around the number.
const PG_SPACE = "[ \\t\\n\\v\\f\\r]*";
const PG_INTEGER = new RegExp(`^${PG_SPACE}([+-]?\\d+)${PG_SPACE}$`);
const PG_DECIMAL = new RegExp(`^${PG_SPACE}([+-]?)(\\d*)(?:\\.(\\d*))?${PG_SPACE}$`);

/** text::integer for a plain whole number; throws where the cast raises. */
export function pgInteger(text: string): number {
  const m = PG_INTEGER.exec(text);
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isInteger(n) || n < PG_INT4_MIN || n > PG_INT4_MAX) {
    throw new Error(`not an integer: ${JSON.stringify(text)}`);
  }
  return n === 0 ? 0 : n; // no -0
}

/**
 * round(text::numeric)::integer for a plain decimal number: half away from
 * zero, like Postgres rounds numeric. Throws where Postgres raises.
 */
export function pgRoundedInteger(text: string): number {
  const m = PG_DECIMAL.exec(text);
  if (!m || (m[2] === "" && !m[3])) {
    throw new Error(`not a number: ${JSON.stringify(text)}`);
  }
  const [, sign, wholeDigits, fractionDigits = ""] = m;
  // Only the first decimal decides: .5 and up rounds away from zero.
  const magnitude = Number(wholeDigits || "0") + (fractionDigits.charAt(0) >= "5" ? 1 : 0);
  const n = sign === "-" ? -magnitude : magnitude;
  if (n < PG_INT4_MIN || n > PG_INT4_MAX) {
    throw new Error(`out of integer range: ${JSON.stringify(text)}`);
  }
  return n === 0 ? 0 : n; // no -0
}

/** "38 Anzahl Türen": free text such as 4+1; leading apostrophes go. */
export function readAnzahlTueren(cell: string): string | null {
  return pgBtrim(cell.replace(/^'+/, "")) || null;
}

/** "37 Anzahl Plätze Total von". */
export function readAnzahlPlaetze(cell: string): number | null {
  const v = pgBtrim(cell);
  return v === "" ? null : pgInteger(v);
}

/** "29 Md. max Nm": decimal comma or point, rounded to whole Nm. */
export function readDrehmomentNm(cell: string): number | null {
  const v = pgBtrim(cell);
  return v === "" ? null : pgRoundedInteger(v.replace(/,/g, "."));
}

/** "52 Leergewicht von" and "52 Leergewicht bis": 0 counts as empty. */
export function readLeergewichtKg(cell: string): number | null {
  const v = pgBtrim(cell);
  return v === "" || v === "0" ? null : pgInteger(v);
}

function cell(raw: Record<string, string>, header: string | null): string | undefined {
  if (header === null) return undefined;
  const v = raw[header]?.trim();
  return v ? v : undefined;
}

export function toRecord(
  raw: Record<string, string>,
  mapping: ColumnMapping,
  vmaxColumns: string[] = [],
  onUnreadable?: (field: string, cell: string) => void
): TgRecord | null {
  const tgNr = cell(raw, mapping.tg_nr);
  if (!tgNr) return null;
  const vmaxValues = vmaxColumns
    .map((col) => parseIntOrNull(cell(raw, col)))
    .filter((v): v is number => v !== null);
  // These readers get the cell as it stands in the file and trim it themselves.
  const read = <T>(field: string, reader: (cell: string) => T | null): T | null => {
    const header = mapping[field];
    const value = header == null ? undefined : raw[header];
    if (value === undefined) return null;
    try {
      return reader(value);
    } catch {
      onUnreadable?.(field, value);
      return null;
    }
  };
  return {
    tg_nr: tgNr,
    variante: cell(raw, mapping.variante) ?? null,
    marke: cell(raw, mapping.marke) ?? null,
    typ: cell(raw, mapping.typ) ?? null,
    fahrzeugart: cell(raw, mapping.fahrzeugart) ?? null,
    karosserieform: cell(raw, mapping.karosserieform) ?? null,
    karosserieform_code: cell(raw, mapping.karosserieform_code) ?? null,
    treibstoff: cell(raw, mapping.treibstoff) ?? null,
    hubraum_ccm: parseIntOrNull(cell(raw, mapping.hubraum_ccm)),
    leistung_kw: parseNumericOrNull(cell(raw, mapping.leistung_kw)),
    getriebe: cell(raw, mapping.getriebe) ?? null,
    motor_marke: cell(raw, mapping.motor_marke) ?? null,
    motor_typ: cell(raw, mapping.motor_typ) ?? null,
    vmax_kmh: vmaxValues.length > 0 ? Math.max(...vmaxValues) : null,
    tg_erteilt: parseDateOrNull(cell(raw, mapping.tg_erteilt)),
    anzahl_tueren: read("anzahl_tueren", readAnzahlTueren),
    anzahl_plaetze: read("anzahl_plaetze", readAnzahlPlaetze),
    drehmoment_nm: read("drehmoment_nm", readDrehmomentNm),
    leergewicht_von_kg: read("leergewicht_von_kg", readLeergewichtKg),
    leergewicht_bis_kg: read("leergewicht_bis_kg", readLeergewichtKg),
  };
}

export interface ParseResult {
  headers: string[];
  mapping: ColumnMapping;
  vmaxColumns: string[];
  rowCount: number;
  skipped: number;
  /** Cells a number column couldn't read (stored as null), per field: count and up to 3 examples. */
  unreadable: Record<string, { count: number; examples: string[] }>;
}

/**
 * The real export contains unnamed columns (and could repeat names); make
 * every header unique so each cell can be looked up by its header.
 */
export function uniquifyHeaders(headers: string[]): string[] {
  const seen = new Set<string>();
  return headers.map((h, i) => {
    let name = h || `col_${i + 1}`;
    if (seen.has(name)) name = `${name} (${i + 1})`;
    seen.add(name);
    return name;
  });
}

/**
 * Streams decoded text chunks, splits lines, and invokes onRecord per data
 * row. Memory stays flat: only the current partial line is buffered.
 */
export async function parseTargaStream(
  chunks: AsyncIterable<string>,
  onRecord: (record: TgRecord) => void | Promise<void>
): Promise<ParseResult> {
  let buffer = "";
  let headers: string[] | null = null;
  let mapping: ColumnMapping | null = null;
  let vmaxColumns: string[] = [];
  let rowCount = 0;
  let skipped = 0;
  const unreadable: ParseResult["unreadable"] = {};
  const noteUnreadable = (field: string, value: string) => {
    const entry = (unreadable[field] ??= { count: 0, examples: [] });
    entry.count++;
    if (entry.examples.length < 3) entry.examples.push(value);
  };

  const handleLine = async (line: string) => {
    if (line === "") return;
    if (headers === null) {
      const rawHeaders = line.replace(/^\uFEFF/, "").split("\t").map((h) => h.trim());
      headers = uniquifyHeaders(rawHeaders);
      mapping = resolveColumns(headers);
      vmaxColumns = resolveVmaxColumns(headers);
      return;
    }
    const cells = line.split("\t");
    const raw: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      raw[headers[i]] = cells[i] ?? "";
    }
    const record = toRecord(raw, mapping as ColumnMapping, vmaxColumns, noteUnreadable);
    if (record) {
      rowCount++;
      await onRecord(record);
    } else {
      skipped++;
    }
  };

  for await (const chunk of chunks) {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      await handleLine(line);
    }
  }
  if (buffer.length > 0) {
    await handleLine(buffer.replace(/\r$/, ""));
  }

  if (headers === null || mapping === null) {
    throw new Error("TARGA file is empty: no header row found");
  }
  return { headers, mapping, vmaxColumns, rowCount, skipped, unreadable };
}
