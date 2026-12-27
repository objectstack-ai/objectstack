/**
 * Type-aware value formatting for the streaming data export route
 * (`GET /data/:object/export`).
 *
 * The raw rows returned by `findData` carry *storage* values: lookup / user
 * fields hold ids (or, when `$expand`-ed, nested records), select fields hold
 * option codes, booleans hold true/false, dates hold ISO strings. None of those
 * read well in a spreadsheet. These helpers turn each value into a human
 * readable cell using the object's field metadata.
 *
 * Contract: when no field metadata is available (schema lookup failed or carried
 * no fields) every helper is a pass-through, so the export stays byte-for-byte
 * identical to the un-formatted behaviour.
 *
 * Second contract, on the clock (#8373): a `datetime` cell renders in the
 * request's business timezone — the `timezone` the route's already-resolved
 * `ExecutionContext` carries — and falls back to UTC when there is none, which
 * is byte-identical to the pre-#8373 output. A `date` cell is a timezone-naive
 * calendar day and never reads it (ADR-0053). See {@link formatDate}.
 *
 * Third contract, same clock, OPPOSITE fallback (#8484): the download
 * filename's timestamp reads that same business timezone, so the name a
 * browser saves agrees with the rows inside the file. Its no-timezone fallback
 * is the PROCESS-LOCAL clock, not UTC — see {@link exportContentDisposition}
 * for why the two contracts deliberately differ, and {@link zonedWallClock}
 * for where that choice is left to each caller.
 *
 * Fourth contract, on the year (#20602): every `date` and `datetime` cell takes
 * its day from core's `temporalStorageForm` `date` rule — see
 * {@link calendarDay} — so the year keeps four digits and the export re-imports.
 *
 * Fifth contract, CSV only (#25078): the value formatters above stay
 * pass-throughs on the raw path, but the CSV writer applies the CSV text-cell
 * rule ({@link markCsvTextCell}) to every text cell on BOTH paths, and the CSV
 * import parse reverses it ({@link unmarkCsvTextCell}). xlsx and json never
 * read it.
 */

import { temporalStorageForm, type ExportFieldMeta } from '@objectstack/core';
import {
  resolveDisplayField,
  NUMERIC_VALUE_TYPES,
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
} from '@objectstack/spec/data';
import { templateText, type TemplateText } from './import-template.js';

// `ExportFieldMeta` and `buildFieldMetaMap` live in `@objectstack/core`
// (`utils/import-field-meta.ts`), beside the import runner that reads them.
export { buildFieldMetaMap, type ExportFieldMeta } from '@objectstack/core';

/**
 * The field metadata the export renderers read: core's {@link ExportFieldMeta}
 * plus one export-only key, the title field of a reference field's TARGET
 * object. It is resolved by the route ({@link withReferenceTitleFields}), never
 * by the formatter, so the cell renderer holds no title rule of its own.
 */
export interface ExportCellMeta extends ExportFieldMeta {
  /**
   * The field that titles a record of this reference field's target object:
   * ADR-0079's `resolveDisplayField` over the target schema the protocol
   * serves (`nameField`, then the deprecated `displayNameField` alias — the
   * pointer the registry designates on every object it holds). `undefined`
   * when the target schema could not be read or resolves no title.
   */
  titleField?: string;
}

/**
 * One candidate for the first part of a download's name, cleaned: characters a
 * file system or the header would read as syntax become `_`, unicode letters
 * (CJK labels) stay, and 80 characters are kept. A half of a surrogate pair,
 * sent alone or left by that cut, is dropped: `encodeURIComponent` throws on
 * one, which failed the export. Empty when nothing usable is left.
 */
function fileNameBase(text: string | undefined): string {
  return String(text ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
    .slice(0, 80)
    .replace(/\p{Surrogate}/gu, '');
}

/**
 * Build the `Content-Disposition` header for an export download.
 *
 * The suggested filename is `<label>-<YYYYMMDD>-<HHMMSS>.<ext>` where the
 * label is the object's (locale-translated) display label — so a browser
 * saves e.g. `合同-20260714-153045.xlsx` instead of `contracts-2026-07-14.xlsx`.
 * Non-ASCII labels ride the RFC 5987/6266 `filename*` parameter; the plain
 * `filename` keeps an ASCII-safe fallback derived from the object API name
 * for clients that don't understand `filename*`.
 *
 * **The caller's own name (#46199).** `fileNamePrefix` takes the label's place,
 * cleaned by the same rule ({@link fileNameBase}); one that leaves nothing
 * usable gives way to the label. The plain `filename` carries it too when it is
 * ASCII, and keeps the object API name when it is not. The text is the
 * request's own, and what is left of it cannot end either header parameter.
 *
 * **The stamp's clock (#8484).** `timezone` is the request's business timezone
 * (`ExecutionContext.timezone`, the platform-default → global → tenant
 * cascade) — the SAME value the cells are rendered in. Before #8373 both the
 * name and the contents were wrong in different directions; #8373 moved the
 * contents onto the business zone and left this the last export surface on the
 * host clock, so a container at `TZ=UTC` serving an Asia/Shanghai tenant
 * downloaded `orders-20260731-220000.csv` whose first row read
 * `2026-08-01 06:00:00`. Reading one clock for both is the whole point.
 *
 * **⚠️ The no-timezone fallback is PROCESS-LOCAL, not UTC — deliberately the
 * opposite of {@link formatDate}'s.** Each fallback preserves ITS OWN surface's
 * historical output, and the two surfaces have different histories: the cells
 * were hardcoded to UTC, this filename has always used the process clock. UTC
 * here would look like the "safe default" and would in fact re-time the
 * filename of every deployment that sets a host `TZ` but resolves no business
 * timezone — a silent change to a user-visible name, for zero correctness gain.
 * A deployment that explicitly resolves `'UTC'` is a resolved zone, not a
 * missing one, and does get UTC.
 */
export function exportContentDisposition(
  objectName: string,
  label: string | undefined,
  ext: string,
  timezone?: string,
  now: Date = new Date(),
  fileNamePrefix?: string,
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const zoned = zonedWallClock(now, timezone);
  const stamp = zoned
    ? `${zoned.ymd.replace(/-/g, '')}-${zoned.hms.replace(/:/g, '')}`
    : `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const prefix = fileNameBase(fileNamePrefix);
  const asciiSource = /^[\x20-\x7e]+$/.test(prefix) ? prefix : objectName;
  const asciiBase = asciiSource.replace(/[^A-Za-z0-9_.-]/g, '_') || 'export';
  const utf8Base = prefix || fileNameBase(label) || asciiBase;
  const asciiName = `${asciiBase}-${stamp}.${ext}`;
  const utf8Name = `${utf8Base}-${stamp}.${ext}`;
  // RFC 5987 pct-encoding: encodeURIComponent leaves `'()*` unescaped but
  // they are not attr-chars, so escape them explicitly.
  const encoded = encodeURIComponent(utf8Name)
    .replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`;
}

/** Field types whose stored value points at another record. */
const REFERENCE_TYPES = new Set(['lookup', 'master_detail', 'user', 'reference', 'tree']);

/** Field types whose stored value maps to a static option label. */
const OPTION_TYPES = new Set(['select', 'radio']);
const MULTI_OPTION_TYPES = new Set(['multiselect', 'checkboxes', 'tags']);

/**
 * Keys tried, in order, to derive a referenced record's display value when the
 * field carries no explicit `displayField` AND the target object resolves no
 * title field ({@link ExportCellMeta.titleField}). Only a target with no title
 * pointer reaches this list: a declared title is never second-guessed by it.
 */
const NAME_KEY_FALLBACKS = [
  'name', 'title', 'label', 'full_name', 'fullName', 'display_name', 'username', 'email',
];


/**
 * Reference-typed field names that should be `$expand`-ed so their stored ids
 * resolve to the referenced record (and thus to a readable name).
 */
export function referenceFieldNames(metaMap: Map<string, ExportFieldMeta>): string[] {
  const out: string[] = [];
  for (const meta of metaMap.values()) {
    if (meta.type && REFERENCE_TYPES.has(meta.type) && meta.reference) out.push(meta.name);
  }
  return out;
}

/**
 * Stamp every reference field's {@link ExportCellMeta.titleField}: the title
 * field of its target object, read once per distinct target per export.
 *
 * The rule is ADR-0079's `resolveDisplayField`, the spec's single arbiter of
 * "which field titles a record of this object" — the same function the
 * registry designates `nameField` with at registration, so over a schema the
 * protocol serves it answers that designated pointer. A lookup cell therefore
 * names the record the way the record names itself, rather than by whichever
 * key of a fixed list the expanded record happens to carry (a contact's job
 * `title` ahead of its `full_name` title).
 *
 * Best-effort, per target: a schema read that throws or returns nothing leaves
 * that target's fields without a `titleField`, so their cells keep the
 * key-list fallback exactly as before. Never throws.
 */
export async function withReferenceTitleFields(
  metaMap: Map<string, ExportFieldMeta>,
  readSchema: (object: string) => Promise<unknown>,
): Promise<Map<string, ExportCellMeta>> {
  const titles = new Map<string, Promise<string | undefined>>();
  const titleOf = (target: string): Promise<string | undefined> => {
    let pending = titles.get(target);
    if (!pending) {
      pending = readSchema(target).then(
        (schema) => (schema && typeof schema === 'object' ? resolveDisplayField(schema as never) : undefined),
        () => undefined,
      );
      titles.set(target, pending);
    }
    return pending;
  };
  const out = new Map<string, ExportCellMeta>();
  for (const [key, meta] of metaMap) {
    if (meta.type && REFERENCE_TYPES.has(meta.type) && meta.reference) {
      const titleField = await titleOf(meta.reference);
      out.set(key, titleField ? { ...meta, titleField } : meta);
    } else {
      out.set(key, meta);
    }
  }
  return out;
}

/** Header label for a column: schema label when present, else the field name. */
export function headerLabel(field: string, metaMap: Map<string, ExportFieldMeta>): string {
  return metaMap.get(field)?.label || field;
}

// ─────────────────────────────────────────────────────────────────────────────
// [#25078] The CSV text-cell rule — defined ONCE, read by both directions.
//
// The CSV export writes a TEXT cell that the program its consumer opens the
// file in would interpret, rather than read as text, in a form that program
// reads as text: one {@link CSV_TEXT_CELL_MARK} in front of the cell's content
// ({@link markCsvTextCell}, called by the CSV writer `rowsToCsv` in
// `./rest-server.ts`). The CSV import parse (`parseCsvToRows` in
// `./import-prepare.ts`) reverses exactly that ({@link unmarkCsvTextCell}), so
// an export → import round trip returns the stored value, with the one
// exception {@link unmarkCsvTextCell} states.
//
// Scope, by construction: CSV only — the xlsx and json formats and the json
// import door never read this rule. Which cells are TEXT cells is the writer's
// question and is answered by the field's DECLARED type
// ({@link isCsvTextColumn}), never by the value's JS type. The import side
// cannot ask the same question before a named mapping has renamed its columns
// (core's `applyMappingToRows` runs after the parse), so it asks only what the
// cell's text says: the trigger is a property of the text alone, and the set of
// cells it can reverse is exactly the set the export can have marked.
// ─────────────────────────────────────────────────────────────────────────────

/** The one character the CSV export puts in front of a text cell it marks (U+0027). */
export const CSV_TEXT_CELL_MARK = "'";

/**
 * The first characters that make a CSV text cell one its consumer would
 * interpret. TAB and CR are spelled as escapes, never as raw bytes.
 */
const CSV_TEXT_CELL_LEADS: ReadonlySet<string> = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * A cell made ONLY of these characters is left as written whatever its first
 * character: digits, space, `+`, `-`, `(`, `)`, `.` and `,` — the characters a
 * signed amount or a phone number is written with, which stay byte-identical.
 */
const CSV_NUMERIC_TEXT_ONLY = /^[0-9 +\-().,]*$/;

/**
 * The trigger, both halves required: the text's first character is one of
 * {@link CSV_TEXT_CELL_LEADS}, AND the text holds at least one character
 * outside {@link CSV_NUMERIC_TEXT_ONLY}'s set (the first character counts).
 */
export function csvTextCellNeedsMark(text: string): boolean {
  return text.length > 0 && CSV_TEXT_CELL_LEADS.has(text[0]) && !CSV_NUMERIC_TEXT_ONLY.test(text);
}

/** Export direction: the text cell as the CSV writer writes it, before RFC-4180 quoting. */
export function markCsvTextCell(text: string): string {
  return csvTextCellNeedsMark(text) ? CSV_TEXT_CELL_MARK + text : text;
}

/**
 * Import direction: removes exactly ONE leading {@link CSV_TEXT_CELL_MARK}
 * when the remainder satisfies {@link csvTextCellNeedsMark}, and returns every
 * other cell unchanged. Applied to every cell of a parsed CSV, header row
 * included, so a user-authored cell of that same shape loses its leading mark
 * too: the file cannot tell the two apart, and the rule is one rule. The same
 * holds for a STORED text value of that shape — the writer leaves it as is
 * (its first character is the mark, not a trigger), so it is the one value an
 * export → import round trip does not return unchanged.
 */
export function unmarkCsvTextCell(cell: string): string {
  return cell.startsWith(CSV_TEXT_CELL_MARK) && csvTextCellNeedsMark(cell.slice(CSV_TEXT_CELL_MARK.length))
    ? cell.slice(CSV_TEXT_CELL_MARK.length)
    : cell;
}

/**
 * Declared types whose CSV cell is NOT a text cell: numeric, boolean, date and
 * datetime — the spec's own value classes, composed rather than re-listed.
 */
const CSV_NON_TEXT_TYPES: ReadonlySet<string> = new Set([
  ...NUMERIC_VALUE_TYPES,
  ...BOOLEAN_VALUE_TYPES,
  ...CALENDAR_DATE_TYPES,
  ...INSTANT_TYPES,
]);

/**
 * Whether a column's string cells are TEXT cells under the CSV text-cell rule:
 * every column whose field is not declared numeric, boolean, date or datetime,
 * reference display titles included. A column with no metadata (the raw path,
 * an empty meta map, or a field the map does not hold) is a text column.
 */
export function isCsvTextColumn(meta: ExportFieldMeta | undefined): boolean {
  return !meta?.type || !CSV_NON_TEXT_TYPES.has(meta.type);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * `Intl.DateTimeFormat` instances keyed by IANA zone, with `null` memoizing a
 * zone the platform rejected. A 50k-row export formats one cell per datetime
 * column per row, so constructing a formatter per cell is the difference
 * between a stream and a stall; the key set is bounded by the deployment's
 * configured zones.
 */
const ZONED_FORMATTERS = new Map<string, Intl.DateTimeFormat | null>();

function zonedFormatter(timezone: string): Intl.DateTimeFormat | null {
  const cached = ZONED_FORMATTERS.get(timezone);
  if (cached !== undefined) return cached;
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      // `h23` (not `hour12: false`) — midnight must read `00`, never `24`.
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    fmt = null; // not a valid IANA zone → callers fall back to UTC
  }
  ZONED_FORMATTERS.set(timezone, fmt);
  return fmt;
}

/**
 * [#20602] The `YYYY-MM-DD` of `day`'s UTC calendar day, spelled by core's
 * `temporalStorageForm` `date` rule, imported rather than mirrored: the
 * storage form the write doors keep and the one `/import`'s reader
 * (`parseDateCell`) spells an instant's day with. Every export `date` and
 * `datetime` cell takes its day from here.
 *
 * The rule pads the year to four digits. `getUTCFullYear()` and `Intl`'s
 * `year` part are unpadded numbers, so a `date` `0500-01-01` used to export as
 * `500-01-01` and a `datetime` on that day as `500-01-01 10:00:00`, and
 * `/import`, which reads a four-digit year only, refused the file's row as
 * `invalid_date`. A year outside 0001..9999 has no `YYYY-MM-DD` form: the rule
 * leaves it unpadded (`0-12-31`, `10000-01-01`), as the export always spelled
 * it, and the import refuses it.
 */
function calendarDay(day: Date): string {
  return String(temporalStorageForm(day, 'date'));
}

/** The UTC wall clock of an instant — `YYYY-MM-DD` + `HH:mm:ss`. */
function utcWallClock(d: Date): { ymd: string; hms: string } {
  return {
    ymd: calendarDay(d),
    hms: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`,
  };
}

/**
 * The wall clock an instant shows in `timezone`, or **`null` when there is no
 * usable zone** — `timezone` absent, or not a zone this platform knows.
 *
 * Reads the calendar components from `Intl.DateTimeFormat().formatToParts()`
 * so DST transitions come from the platform's tz database rather than
 * hand-rolled offset arithmetic (the same primitive `@objectstack/core`'s
 * `calendarPartsInTz` and `@objectstack/spec`'s autonumber date tokens use).
 *
 * WHY THIS RETURNS `null` INSTEAD OF FALLING BACK: its two callers need
 * OPPOSITE fallbacks, and that difference is a contract rather than a detail.
 * The cell path ({@link formatDate}) falls back to UTC — its pre-#8373 output;
 * the filename stamp ({@link exportContentDisposition}) falls back to the
 * process-local clock — its own pre-#8484 output. Each preserves the history of
 * the surface it serves. Baking either one in here would silently re-time the
 * other surface for every deployment that resolves no business timezone, so the
 * choice is left at each call site where it can be read and pinned.
 *
 * `'UTC'` is a RESOLVED zone, not a missing one, so it yields UTC parts rather
 * than `null`: a deployment that configures UTC gets UTC on both surfaces
 * whatever the host `TZ` says.
 */
function zonedWallClock(d: Date, timezone?: string): { ymd: string; hms: string } | null {
  if (!timezone) return null;
  if (timezone === 'UTC') return utcWallClock(d);
  const fmt = zonedFormatter(timezone);
  if (!fmt) return null;
  const parts = fmt.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  const y = get('year');
  const mo = get('month');
  const da = get('day');
  const h = get('hour');
  const mi = get('minute');
  const s = get('second');
  if (!(y && mo && da && h && mi && s)) return null;
  // [#20602] The zone's calendar day, spelled by the same rule as every other
  // cell ({@link calendarDay}). Its year is NOT `Intl`'s `year` part, which is
  // an ERA year: year 0 (1 BC) reads `1` there, so padding it would spell
  // `0001-01-01T03:00Z` in New York as the last day of year 1, a day a year
  // later than the instant's. An offset is under a day, so the zone's
  // year is the instant's UTC year, one more when the zone has reached January
  // and UTC is still in December, one less the other way round.
  const month = Number(mo);
  const utcMonth = d.getUTCMonth() + 1;
  const year = d.getUTCFullYear() + (month === 1 && utcMonth === 12 ? 1 : month === 12 && utcMonth === 1 ? -1 : 0);
  const day = new Date(0);
  // `setUTCFullYear`, never `Date.UTC`, which reads a year 0..99 as 1900..1999.
  day.setUTCFullYear(year, month - 1, Number(da));
  return { ymd: calendarDay(day), hms: `${h}:${mi}:${s}` };
}

/**
 * The wall clock an instant shows in `timezone`, falling back to UTC whenever
 * `timezone` is absent, `'UTC'`, or not a zone this platform knows — the
 * pre-#8373 behaviour, kept as the backward-compatibility contract for
 * deployments that never set one. See {@link zonedWallClock} for why the
 * fallback lives here rather than inside it.
 */
function wallClock(d: Date, timezone?: string): { ymd: string; hms: string } {
  return zonedWallClock(d, timezone) ?? utcWallClock(d);
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' || typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * `YYYY-MM-DD` (date) or `YYYY-MM-DD HH:mm:ss` (datetime).
 *
 * The two branches read DIFFERENT clocks, because ADR-0053 gives the two field
 * types different meanings:
 *
 * - **`datetime` is an instant**, rendered in a reference timezone — so it is
 *   rendered here in the caller's business timezone (`ExecutionContext.timezone`,
 *   the platform-default → global → tenant cascade), matching what the UI shows.
 *   Before #8373 this was hardcoded to UTC while the UI rendered the business
 *   zone, so an export of `2026-08-01 06:00 +08` read `2026-07-31 22:00` — a
 *   row that crossed a day boundary crossed a MONTH boundary with it, and a
 *   downstream monthly reconciliation stopped balancing. `getUTC*` ignores the
 *   process `TZ`, so there was no deployment-side workaround either.
 * - **`date` is a timezone-naive calendar day** — never re-projected into a
 *   zone. `@objectstack/driver-sql`'s `toDateOnly` is the single source of
 *   truth for what a `date` *is* (`YYYY-MM-DD`, a `Date` collapsed on its UTC
 *   calendar day) and the filter/write/read paths all agree with it. Passing a
 *   date-only value through a zone would shift `2026-08-01` to `2026-07-31` for
 *   every deployment west of UTC — inventing the very off-by-one-day defect
 *   ADR-0053 removed. So this branch is deliberately unchanged.
 *
 * `timezone` absent (or unknown to the platform) ⇒ UTC, i.e. exactly the
 * pre-#8373 output.
 *
 * Both branches spell the day through {@link calendarDay}, so the year keeps
 * four digits (#20602).
 */
function formatDate(value: unknown, withTime: boolean, timezone?: string): unknown {
  const d = toDate(value);
  if (!d) return value;
  if (!withTime) return calendarDay(d);
  const { ymd, hms } = wallClock(d, timezone);
  return `${ymd} ${hms}`;
}

function optionLabel(value: unknown, options?: Array<{ label?: string; value?: unknown }>): unknown {
  if (!options) return value;
  const hit = options.find((o) => o && o.value === value);
  return hit?.label ?? value;
}

/**
 * Normalize a CSS-ish hex color to exceljs' 8-digit ARGB (`FFRRGGBB`, opaque).
 * Accepts `#RGB` / `#RRGGBB` with or without the leading `#`, any case.
 * Returns `undefined` for anything else (empty, named colors, rgb(), garbage)
 * so callers simply skip styling rather than emit an invalid workbook.
 */
export function toArgb(color: unknown): string | undefined {
  if (typeof color !== 'string') return undefined;
  const hex = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    const [r, g, b] = hex;
    return `FF${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return `FF${hex}`.toUpperCase();
  return undefined;
}

/**
 * Font color (exceljs ARGB) for one cell, driven by the matched select/radio
 * option's `color`. Returns `undefined` when the field is not option-typed, no
 * option matches, the option has no color, or the color is not a valid hex —
 * i.e. whenever the cell should stay unstyled.
 */
export function cellFontColor(value: unknown, meta?: ExportFieldMeta): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (!meta || !meta.type || !OPTION_TYPES.has(meta.type) || !meta.options) return undefined;
  const hit = meta.options.find((o) => o && o.value === value);
  return toArgb(hit?.color);
}

/**
 * The display text of one expanded referenced record.
 *
 * In order: the lookup field's own `displayField` (the field author's explicit
 * choice); else the target object's resolved `titleField`; else — only for a
 * target that resolves no title — the first scalar hit of
 * {@link NAME_KEY_FALLBACKS}; else the record's id.
 *
 * A target that HAS a title field never consults the key list, also when the
 * title is absent from this record: field-level security deletes an unreadable
 * field from the expanded record, and the key list would then put another
 * column in the name's place (a contact named by its job title). The id is the
 * cell's floor instead.
 */
function displayFromRecord(rec: Record<string, unknown>, displayField?: string, titleField?: string): string {
  if (displayField && rec[displayField] != null) return String(rec[displayField]);
  if (titleField) {
    const v = rec[titleField];
    if (v != null && typeof v !== 'object') return String(v);
  } else {
    for (const k of NAME_KEY_FALLBACKS) {
      const v = rec[k];
      if (v != null && typeof v !== 'object') return String(v);
    }
  }
  if (rec.id != null) return String(rec.id);
  try { return JSON.stringify(rec); } catch { return String(rec); }
}

function formatReference(value: unknown, displayField?: string, titleField?: string): unknown {
  const one = (v: unknown): unknown =>
    v && typeof v === 'object' ? displayFromRecord(v as Record<string, unknown>, displayField, titleField) : v;
  if (Array.isArray(value)) return value.map(one).join(', ');
  return one(value);
}

/**
 * The words a boolean / toggle cell is written as, `[true, false]`.
 *
 * [#24945] The export route resolves them once per export, as
 * `templateText(locale).booleanWords` (`./import-template.ts`) for the locale
 * its header row is translated to, so the header and the cells of one file read
 * one language. That is the table the import template already offers the same
 * words from, and the importer reads both of its languages back
 * (`IMPORT_BOOLEAN_TRUE_TOKENS` / `IMPORT_BOOLEAN_FALSE_TOKENS`), so a file
 * exported in either language re-imports. ⛔ No second table here.
 */
export type ExportBooleanWords = TemplateText['booleanWords'];

/**
 * Format one storage value into a display value using its field metadata.
 *
 * `timezone` is the request's business timezone (`ExecutionContext.timezone`).
 * It reaches only the `datetime` branch; absent, the cell renders in UTC —
 * see {@link formatDate} for why `date` never reads it at all.
 *
 * `booleanWords` ({@link ExportBooleanWords}) reaches only the boolean /
 * toggle branch; absent, the cell is written in the words the table answers
 * for no locale at all.
 */
export function formatCellValue(
  value: unknown,
  meta?: ExportCellMeta,
  timezone?: string,
  booleanWords: ExportBooleanWords = templateText(undefined).booleanWords,
): unknown {
  if (value === null || value === undefined) return value;
  if (!meta || !meta.type) return value;
  const t = meta.type;
  if (t === 'boolean' || t === 'toggle') {
    const [yes, no] = booleanWords;
    if (value === true || value === 'true' || value === 1) return yes;
    if (value === false || value === 'false' || value === 0) return no;
    return value;
  }
  if (OPTION_TYPES.has(t)) return optionLabel(value, meta.options);
  if (MULTI_OPTION_TYPES.has(t)) {
    const arr = Array.isArray(value) ? value : [value];
    return arr.map((v) => optionLabel(v, meta.options)).join(', ');
  }
  if (t === 'date') return formatDate(value, false);
  if (t === 'datetime') return formatDate(value, true, timezone);
  if (REFERENCE_TYPES.has(t)) return formatReference(value, meta.displayField, meta.titleField);
  return value;
}

/**
 * Ordered display cells for one row — the CSV / XLSX column path.
 *
 * `timezone` and `booleanWords` are threaded straight through to
 * {@link formatCellValue}; the export route reads the timezone off the
 * `ExecutionContext` it already resolved, and the words off the request locale.
 */
export function formatRowCells(
  row: Record<string, unknown>,
  fields: string[],
  metaMap: Map<string, ExportCellMeta>,
  timezone?: string,
  booleanWords?: ExportBooleanWords,
): unknown[] {
  return fields.map((f) => formatCellValue(row?.[f], metaMap.get(f), timezone, booleanWords));
}

/**
 * Format a row for JSON output: readable values for known fields, every other
 * key left untouched. Returns the original object reference when nothing needs
 * formatting so the stream stays byte-identical to the un-formatted path.
 */
export function formatRowForJson(
  row: Record<string, unknown>,
  metaMap: Map<string, ExportCellMeta>,
  timezone?: string,
  booleanWords?: ExportBooleanWords,
): Record<string, unknown> {
  if (metaMap.size === 0 || !row || typeof row !== 'object') return row;
  let copy: Record<string, unknown> | null = null;
  for (const key of Object.keys(row)) {
    const meta = metaMap.get(key);
    if (!meta) continue;
    const formatted = formatCellValue(row[key], meta, timezone, booleanWords);
    if (formatted !== row[key]) {
      if (!copy) copy = { ...row };
      copy[key] = formatted;
    }
  }
  return copy ?? row;
}
