// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The import TEMPLATE that `GET {basePath}/data/:object/export?template=true`
 * answers: an xlsx workbook with no data rows, whose columns are the ones an
 * import can actually write.
 *
 * ## Why the template has its own column rule
 *
 * The export's default columns are every field of the object not declared
 * `hidden`, narrowed by what the caller may READ. That is right for an export,
 * whose reader wants to SEE the data, and wrong for a template, whose reader
 * wants to FILL it: the
 * registry injects `created_at`, `created_by`, `organization_id` and the other
 * platform columns onto every object, and a value typed into one of them never
 * lands. So the export's rule is left exactly as it is, and the template takes
 * {@link templateColumns} — one question per column: "if I fill this in, does
 * the import store it?"
 *
 * Each exclusion in {@link TEMPLATE_COLUMN_EXCLUSIONS} names the write-path
 * behaviour that makes the answer "no", measured through `POST /data/:object/import`
 * on the SQL driver (better-sqlite3) under a non-system caller:
 *
 * | rule         | what the write path does with a value in that column          |
 * |--------------|----------------------------------------------------------------|
 * | `readonly`   | `stripReadonlyFields` drops it on insert and update, with a    |
 * |              | `warn` and the field's `defaultValue` in its place             |
 * | `autonumber` | `stripRuntimeOwnedFields` drops it; the sequence issues one    |
 * | `computed`   | `formula`: SQL refuses the row, memory creates it. `summary`:  |
 * |              | stored, then overwritten by the next write of a child record   |
 * | `system`     | the injected columns are all `readonly` save `owner_id`, which |
 * |              | the security middleware refuses (403) when it names anyone     |
 * |              | but the caller and the caller holds no transfer grant          |
 *
 * `hidden` is NOT an exclusion: an author-declared `hidden: true` field that
 * is writable is stored by the import, so it is a column ([#18386] ruling,
 * Q2 C). The injected hidden columns are `readonly`, so the `readonly` row
 * keeps them out.
 *
 * Field-level security narrows the rest to what the caller may WRITE — see
 * {@link resolveTemplateProjection}.
 *
 * An explicit `?fields=` list is honoured exactly as asked: the caller named
 * the columns, so no rule narrows them (the export treats `?fields=` the same).
 *
 * ## What the instructions sheet says is what the reader does
 *
 * Every accepted spelling the instructions state is taken from the import
 * reader's own vocabulary — the boolean tokens are the spec's
 * `IMPORT_BOOLEAN_TRUE_TOKENS` / `IMPORT_BOOLEAN_FALSE_TOKENS`, and each
 * example spelling for numbers, dates and times lives in
 * {@link TEMPLATE_READER_CLAIMS}, which the tests run through
 * `import-coerce.ts`'s own parsers. A sentence here that the reader does not
 * honour is a failing test, not a stale comment.
 *
 * ## Why not the streaming writer
 *
 * A template has no rows to stream, and the export's `WorkbookWriter` path has
 * never been measured with data validations. This builds an ordinary
 * `Workbook` and writes it once.
 */

import {
  BOOLEAN_VALUE_TYPES,
  FILE_REFERENCE_TYPES,
  IMPORT_BOOLEAN_FALSE_TOKENS,
  IMPORT_BOOLEAN_TRUE_TOKENS,
  IMPORT_REFERENCE_TYPES,
  IMPORT_REQUIRED_HEADER_MARK,
  MULTI_OPTION_TYPES,
  NUMERIC_VALUE_TYPES,
  PHONE_FIELD_VALUE_RE,
  SINGLE_OPTION_TYPES,
  STANDARD_UNITS,
  UNIT_DIMENSIONS,
  UNIT_DIMENSION_BASE_CODES,
  URL_FIELD_STORED_VALUE_RE,
  isExpressionEnvelopeDefault,
  isMultiValueField,
  normalizeUrlFieldValue,
  standardUnitName,
  type UnitDimension,
  type ValueShapeFieldDef,
} from '@objectstack/spec/data';
import type { ISecurityService, SecurityContext } from '@objectstack/spec/contracts';
import { isValueDomainMember, type ValueDomain } from '@objectstack/spec/shared';
// From core, where they live, not through `./export-format.js`'s re-export:
// that module reads `templateText` from here (#24945), and the two modules do
// not import each other.
import { buildFieldMetaMap, isEmptyForRequired, missingRequiredParts, type ExportFieldMeta } from '@objectstack/core';
import { loadExcelJs, type Workbook, type Worksheet } from './xlsx-module.js';

// ── the column rule ─────────────────────────────────────────────────

/** The keys of a field definition the column rule and the instructions read. */
export interface TemplateFieldDef {
  type?: unknown;
  readonly?: unknown;
  system?: unknown;
  required?: unknown;
  /** What the app says about the field. See {@link templateDescription}. */
  description?: unknown;
  inlineHelpText?: unknown;
  /** What the app shows in the empty input, and the field's bounds on it. See {@link appExample}. */
  placeholder?: unknown;
  minLength?: unknown;
  maxLength?: unknown;
  maskingRule?: unknown;
  /** The parts a filled-in address must carry. */
  requiredParts?: unknown;
  defaultValue?: unknown;
  /** Read for the option marked `default: true` — see {@link templateInsertDefault}. */
  options?: unknown;
  multiple?: unknown;
  min?: unknown;
  max?: unknown;
  /** `iso_4217_currency` marks a currency code column; each domain bounds {@link appExample}. */
  valueDomain?: unknown;
  /** Read for the code field an amount or a quantity points at. See {@link templateCodeColumns}. */
  currencyConfig?: unknown;
  unitConfig?: unknown;
}

/** One exclusion of the template's column rule. */
export interface TemplateColumnExclusion {
  /** Stable id, one per row of the column-rule table in the module header. */
  readonly id: 'system' | 'readonly' | 'computed' | 'autonumber';
  /** Does this rule keep the field out of the template? */
  readonly excludes: (def: TemplateFieldDef) => boolean;
}

/**
 * The template's exclusions, one per row of the table in the module header.
 * A field any of them excludes is not a template column.
 */
export const TEMPLATE_COLUMN_EXCLUSIONS: readonly TemplateColumnExclusion[] = Object.freeze([
  { id: 'system', excludes: (def) => def.system === true },
  { id: 'readonly', excludes: (def) => def.readonly === true },
  { id: 'computed', excludes: (def) => def.type === 'formula' || def.type === 'summary' },
  { id: 'autonumber', excludes: (def) => def.type === 'autonumber' },
]);

/**
 * The object's field definitions by name, in the order the object declares
 * them. Accepts both shapes `fields` takes across the stack — the object map
 * the registry serves and a `FieldDefinition[]` — exactly as
 * `buildFieldMetaMap` does, so a name here is a name there.
 */
export function templateFieldDefs(schema: unknown): Map<string, TemplateFieldDef> {
  const out = new Map<string, TemplateFieldDef>();
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  const entries: Array<[string, unknown]> = Array.isArray(fields)
    ? fields.map((f) => [typeof (f as { name?: unknown })?.name === 'string' ? String((f as { name: string }).name) : '', f])
    : fields && typeof fields === 'object'
      ? Object.entries(fields as Record<string, unknown>).map(([key, def]) => [
        def && typeof def === 'object' && typeof (def as { name?: unknown }).name === 'string'
          ? String((def as { name: string }).name)
          : key,
        def,
      ])
      : [];
  for (const [name, def] of entries) {
    if (!name || !def || typeof def !== 'object') continue;
    out.set(name, def as TemplateFieldDef);
  }
  return out;
}

export interface TemplateColumnsOptions {
  /** `?fields=` as the caller sent it. Non-empty ⇒ honoured verbatim. */
  explicitFields?: readonly string[];
  /**
   * The field names the caller's field-level security admits, or `undefined`
   * when no field-level security applies (no security service is composed).
   * Ignored for an explicit `?fields=` list.
   */
  permitted?: ReadonlySet<string>;
}

/**
 * The template's columns, in the order the object declares its fields —
 * never reordered: a required column is marked in its header, not moved.
 */
export function templateColumns(schema: unknown, opts: TemplateColumnsOptions = {}): string[] {
  if (opts.explicitFields && opts.explicitFields.length > 0) return [...opts.explicitFields];
  const out: string[] = [];
  for (const [name, def] of templateFieldDefs(schema)) {
    if (TEMPLATE_COLUMN_EXCLUSIONS.some((rule) => rule.excludes(def))) continue;
    if (opts.permitted && !opts.permitted.has(name)) continue;
    out.push(name);
  }
  return out;
}

// ── field-level security ────────────────────────────────────────────

/**
 * Which field-level-security projection narrowed the columns: `writable` (the
 * security service's write projection), `readable` (its read projection — the
 * contract's soft-fail case, which the response states), or `none` (no
 * projection applies: no security service, or an explicit `?fields=`).
 */
export type TemplateProjectionSource = 'writable' | 'readable' | 'none';

export type TemplateProjection =
  | { source: 'writable' | 'readable'; permitted: ReadonlySet<string> }
  | { source: 'none' }
  | { source: 'unanswered' };

/**
 * Ask the security service which fields the template may offer.
 *
 * `getWritableFields` first: the fields a write may name without field-level
 * security refusing the row. A service without it, or one that gives no answer,
 * is the contract's soft-fail case — the READ projection narrows instead, and
 * `readable` obliges the caller to say so. `unanswered`: a service is present
 * and gave neither answer, so the caller refuses rather than widen silently.
 */
export async function resolveTemplateProjection(
  security: Partial<Pick<ISecurityService, 'getWritableFields' | 'getReadableFields'>> | undefined,
  objectName: string,
  context: SecurityContext | undefined,
): Promise<TemplateProjection> {
  if (!security) return { source: 'none' };
  if (typeof security.getWritableFields === 'function') {
    const writable = await security.getWritableFields(objectName, context);
    if (Array.isArray(writable)) return { source: 'writable', permitted: new Set(writable) };
  }
  if (typeof security.getReadableFields === 'function') {
    const readable = await security.getReadableFields(objectName, context);
    if (Array.isArray(readable)) return { source: 'readable', permitted: new Set(readable) };
  }
  return { source: 'unanswered' };
}

// ── the required mark ───────────────────────────────────────────────
//
// The `*` and the instructions' "a row that leaves one of them blank is
// refused" are a claim about the engine's INSERT, so they are judged the way
// the insert judges: `ObjectQL.applyFieldDefaults` fills a blank field from its
// default first, and only then does `validateRecord` run `required`.
//
// That default is read here by a MIRROR of the engine's rule, not by a call
// into it: `resolveOptionDefault` and `applyFieldDefaults` are private members
// of the `ObjectQL` class, and `@objectstack/objectql` is only a
// devDependency of this package, never a runtime one. So the mirror is held
// to the engine by `import-template-route.test.ts`, which imports a blank cell
// of every shape below through the real import door and requires the engine's
// verdict and this module's `*` to agree.

/**
 * The default the engine applies on INSERT to a field the row leaves blank, as
 * DECLARED — or `undefined` when the field declares none. The mirror of
 * `ObjectQL.applyFieldDefaults` and its option fallback `resolveOptionDefault`
 * (`packages/objectql/src/engine.ts`):
 *
 *  - `defaultValue` wins whenever it is not `null`/`undefined` — the engine's
 *    presence test is `defaultValue == null`, so `''` is a real default and
 *    `null` is none. A token or expression default is returned as declared;
 *    the engine evaluates it at insert time.
 *  - Otherwise the option marked `default: true` — the canonical spelling
 *    only, on any field type that carries `options`, an option without a
 *    `value` skipped. A multi-valued field takes every marked value as an
 *    array; a single-valued one takes the first marked.
 */
export function templateInsertDefault(def: TemplateFieldDef | undefined): unknown {
  if (!def) return undefined;
  if (def.defaultValue != null) return def.defaultValue;
  if (!Array.isArray(def.options)) return undefined;
  const marked: unknown[] = [];
  for (const o of def.options) {
    if (!o || typeof o !== 'object') continue;
    if ((o as { default?: unknown }).default !== true) continue;
    const value = (o as { value?: unknown }).value;
    if (value === undefined || value === null) continue;
    marked.push(value);
  }
  if (marked.length === 0) return undefined;
  return isMultiValueField(valueShapeDef(def)) ? marked : marked[0];
}

/** The two keys the shared value rules read. A `type` that is missing is no type at all, so no type's own rule applies. */
function valueShapeDef(def: TemplateFieldDef): ValueShapeFieldDef {
  return { type: typeof def.type === 'string' ? def.type : '', multiple: def.multiple === true };
}

/**
 * Whether an insert that leaves the field blank still has no value for it, once
 * its default is applied. What counts as empty is `isEmptyForRequired` of
 * `@objectstack/core`, the rule the insert itself asks.
 */
function isEmptyAfterDefault(def: TemplateFieldDef): boolean {
  return isEmptyForRequired(valueShapeDef(def), templateInsertDefault(def));
}

/**
 * Whether the default an insert fills a blank address with is itself refused,
 * because it leaves out a part `requiredParts` lists. The parts are judged by
 * `missingRequiredParts` of `@objectstack/core`, the rule the insert itself
 * asks. An expression default is evaluated at insert time, so its envelope is
 * not an address to judge.
 */
function defaultMissesRequiredPart(def: TemplateFieldDef): boolean {
  const value = templateInsertDefault(def);
  if (!Array.isArray(def.requiredParts) || isExpressionEnvelopeDefault(value)) return false;
  return missingRequiredParts({ type: valueShapeDef(def).type, requiredParts: def.requiredParts }, value).length > 0;
}

/**
 * Whether a column is marked required (`*`) in the template: exactly when an
 * insert that leaves it blank is refused. So a `required` field is NOT marked
 * when the engine fills it from a default ({@link templateInsertDefault}:
 * `defaultValue`, or the option marked `default: true`), nor when the insert
 * never runs `required` on it (`system`, `readonly` and `autonumber` fields —
 * reachable here only through an explicit `?fields=`). A default the required
 * check itself counts as empty (`''`, `[]` on a multi-valued field, or an address
 * with no filled part) fills nothing, so its field stays marked.
 *
 * An address is also marked when its default leaves out a part `requiredParts`
 * lists ({@link defaultMissesRequiredPart}). The insert refuses that default
 * whatever the field's own `required` says, so an optional field is marked too.
 */
export function isTemplateRequired(def: TemplateFieldDef | undefined): boolean {
  if (!def || def.system === true || def.readonly === true || def.type === 'autonumber') return false;
  return (def.required === true && isEmptyAfterDefault(def)) || defaultMissesRequiredPart(def);
}

// ── the code columns: units and currencies ──────────────────────────

/** What a text column holding a unit code or a currency code accepts. */
export interface TemplateCodeColumn {
  readonly kind: 'unit' | 'currency';
  /** The one dimension a unit code must be of, when the object declares one. */
  readonly dimension?: UnitDimension;
  /** The quantity or amount fields whose code this column holds. */
  readonly valueFields: readonly string[];
}

const isUnitDimension = (value: unknown): value is UnitDimension =>
  (UNIT_DIMENSIONS as readonly unknown[]).includes(value);

/**
 * The columns that hold a code, by field name: a unit code (a `text` field
 * declaring `unitMode: 'code'`, or the one a `record`-mode quantity's
 * `unitField` names) and a currency code (a `text` field declaring
 * `valueDomain: 'iso_4217_currency'`).
 *
 * The unit half mirrors `unitCodeSources` of `@objectstack/objectql`, which is
 * only a devDependency here, so `import-template-route.test.ts` holds it to
 * the engine: it imports a filled template through the real import door.
 */
export function templateCodeColumns(schema: unknown): Map<string, TemplateCodeColumn> {
  const defs = templateFieldDefs(schema);
  const units = new Map<string, { dimension?: UnitDimension; valueFields: string[] }>();
  const amounts = new Map<string, string[]>();
  for (const [name, def] of defs) {
    const unit = (def.unitConfig ?? {}) as { unitMode?: unknown; unitField?: unknown; unitDimension?: unknown };
    const quantity = def.type === 'number' && unit.unitMode === 'record' && typeof unit.unitField === 'string';
    if (quantity || (def.type === 'text' && unit.unitMode === 'code')) {
      const codeField = quantity ? String(unit.unitField) : name;
      const held = units.get(codeField) ?? { valueFields: [] };
      if (quantity) held.valueFields.push(name);
      // The first declared dimension wins, as in the engine.
      if (held.dimension === undefined && isUnitDimension(unit.unitDimension)) held.dimension = unit.unitDimension;
      units.set(codeField, held);
    }
    const currency = (def.currencyConfig ?? {}) as { currencyMode?: unknown; currencyField?: unknown };
    if (def.type === 'currency' && currency.currencyMode === 'record' && typeof currency.currencyField === 'string') {
      amounts.set(currency.currencyField, [...(amounts.get(currency.currencyField) ?? []), name]);
    }
  }
  const out = new Map<string, TemplateCodeColumn>();
  for (const [name, def] of defs) {
    if (def.type !== 'text') continue;
    const unit = units.get(name);
    if (unit) out.set(name, { kind: 'unit', ...unit });
    else if (def.valueDomain === 'iso_4217_currency') out.set(name, { kind: 'currency', valueFields: amounts.get(name) ?? [] });
  }
  return out;
}

/** The unit code the template shows for a dimension: its base unit, a box for `package`, a piece when none is declared. */
export function templateUnitExample(dimension: UnitDimension | undefined): string {
  if (dimension === undefined) return UNIT_DIMENSION_BASE_CODES.count;
  return dimension === 'package' ? 'XBX' : UNIT_DIMENSION_BASE_CODES[dimension];
}

/** Every standard unit code of one dimension, in the standard table's order. */
export function templateUnitCodes(dimension: UnitDimension): string[] {
  return Object.keys(STANDARD_UNITS).filter((code) => STANDARD_UNITS[code].dimension === dimension);
}

// ── request reading ─────────────────────────────────────────────────

/**
 * The export parameters that select or page ROWS, or toggle the header. A
 * template has no data rows and always carries its header, so on a template
 * request each of these would be ignored — and an ignored parameter is refused
 * on this route rather than dropped.
 */
export const TEMPLATE_INAPPLICABLE_PARAMS: readonly string[] = Object.freeze([
  'limit', 'page', 'filter', 'search', 'searchFields', 'orderby', 'header',
]);

export type TemplateModeRead =
  | { kind: 'export' }
  | { kind: 'template' }
  | { kind: 'refused'; message: string };

/**
 * Read `?template=` and the parameters it constrains. `true` / `false` in any
 * letter case; `false` and absence both answer the ordinary export. Anything
 * else is refused rather than read as `false`, because reading it as `false`
 * answers a data export to a caller who asked for a template.
 */
export function readTemplateMode(query: Record<string, unknown>): TemplateModeRead {
  const raw = query.template;
  const exported: TemplateModeRead = query.mappingName === undefined ? { kind: 'export' } : {
    kind: 'refused',
    message: 'The "mappingName" query parameter names the mapping an import template is for, so it takes template=true beside it. '
      + 'A data export has no mapping: remove it, or send template=true.',
  };
  if (raw === undefined) return exported;
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : undefined;
  if (value === 'false') return exported;
  if (value !== 'true') {
    return {
      kind: 'refused',
      message: `The "template" query parameter takes true or false, got ${JSON.stringify(raw)}. `
        + 'template=true answers an xlsx import template; template=false, or no template parameter, '
        + 'answers the data export.',
    };
  }
  const inapplicable = TEMPLATE_INAPPLICABLE_PARAMS.filter((name) => query[name] !== undefined);
  if (inapplicable.length > 0) {
    const names = inapplicable.map((n) => `"${n}"`).join(', ');
    return {
      kind: 'refused',
      message: `template=true answers an import template, which has no data rows and always carries its header, `
        + `so ${inapplicable.length === 1 ? `the ${names} query parameter has` : `the query parameters ${names} have`} `
        + 'nothing to apply to. Remove them, or drop template=true to export data.',
    };
  }
  const format = query.format;
  if (format !== undefined && String(format).trim().toLowerCase() !== 'xlsx') {
    return {
      kind: 'refused',
      message: `template=true answers an xlsx workbook, and format ${JSON.stringify(format)} cannot carry `
        + 'its dropdowns or its instructions sheet. Omit format, or send format=xlsx.',
    };
  }
  if (query.mappingName !== undefined && query.fields !== undefined) {
    return { kind: 'refused', message: 'The mapping named by "mappingName" decides the columns of its template. Remove the "fields" query parameter.' };
  }
  return { kind: 'template' };
}

// ── what the instructions claim about the reader ────────────────────

/**
 * Every example spelling the instructions sheet quotes, with the value the
 * import reader produces for it (or `undefined` for a refused one). The text
 * is BUILT from these, and the tests run each one through the reader
 * (`parseNumberCell`, `parseDateCell`, `splitMulti`) — so the sheet cannot
 * claim a spelling the reader does not honour.
 */
export const TEMPLATE_READER_CLAIMS = Object.freeze({
  number: {
    thousands: [['1,000', 1000], ['12,345.67', 12345.67]] as ReadonlyArray<readonly [string, number]>,
    decimalCommaRefused: '3,14',
    /** Three digits after the comma, but a group of thousands never begins with 0 (#44691). */
    leadingZeroRefused: '0,755',
    decimalPoint: ['3.14', 3.14] as readonly [string, number],
    currencySymbols: ['$', '¥', '€', '£', '￥'] as readonly string[],
    percent: ['25%', 25] as readonly [string, number],
    negative: ['(1,234)', -1234] as readonly [string, number],
  },
  date: {
    accepted: [['2026-01-31', '2026-01-31'], ['2026/1/31', '2026-01-31']] as ReadonlyArray<readonly [string, string]>,
    refused: ['01/31/2026', '31/01/2026', '26/1/31', '2026-02-30'] as readonly string[],
  },
  datetime: {
    /** Zone-naive: read in the business timezone, so only the reading's existence is claimed. */
    naive: ['2026-01-31 09:30:00', '2026/1/31 9:30'] as readonly string[],
    /** Offset-bearing: read as written. */
    offset: ['2026-01-31T09:30:00+08:00', '2026-01-31T01:30:00.000Z'] as readonly [string, string],
  },
  time: {
    accepted: [['09:30', '09:30:00'], ['09:30:00', '09:30:00']] as ReadonlyArray<readonly [string, string]>,
  },
  /** Currency codes the write door takes, and spellings it refuses. The first is the example value. */
  currency: {
    accepted: ['USD', 'EUR', 'CNY'] as readonly string[],
    refused: ['usd', '$', 'US dollar'] as readonly string[],
  },
  /**
   * An address has no one-cell form: its value is an object. Each entry is a
   * part that a column headed `mailing_address.street` fills, with an example
   * cell.
   */
  address: {
    parts: [
      ['street', '1 Main Street'], ['city', 'Springfield'], ['state', 'IL'],
      ['postalCode', '62701'], ['country', 'United States'],
    ] as ReadonlyArray<readonly [string, string]>,
  },
  /** The separators a multi-value cell is split on, as the sheet names them. */
  multiSeparators: ['、', ',', ';'] as readonly string[],
});

// ── localized text ──────────────────────────────────────────────────

export interface TemplateText {
  templateSheet: string;
  instructionsSheet: string;
  filenameSuffix: string;
  notes: readonly string[];
  /** The note stating the soft-fail: the columns are the READ projection. */
  readProjectionNote: string;
  headings: readonly [string, string, string, string, string];
  /** The heading of the column that shows what the app says about each field. */
  descriptionHeading: string;
  required: string;
  optional: string;
  booleanWords: readonly [string, string];
  multiJoiner: string;
  text: string;
  sampleText: string;
  email: string;
  url: string;
  phone: string;
  number: string;
  range: (min: unknown, max: unknown) => string;
  boolean: (trueTokens: string, falseTokens: string) => string;
  singleOption: (labels: string) => string;
  multiOption: (labels: string) => string;
  freeMulti: string;
  date: string;
  datetime: string;
  time: string;
  reference: (target: string) => string;
  multiReference: (target: string) => string;
  /**
   * `example` is a unit code and `name` its unit's, absent for a reader whose
   * import takes codes only; `dimension` and its `codes` are given for a column
   * bound to one dimension.
   */
  unit: (example: string, name: string | undefined, bound?: { dimension: UnitDimension; codes: readonly string[] }) => string;
  currencyCode: string;
  /** Follows `unit` / `currencyCode` when a value column needs the code beside it. */
  codeNeededBy: (labels: readonly string[]) => string;
  address: (field: string) => string;
  /** Follows `address` when the field requires parts: on every row, or on a row that fills any part. */
  addressPartsNeeded: (targets: readonly string[], everyRow: boolean) => string;
  file: string;
  multiFile: string;
  unknownField: string;
  /** What a named mapping's transform makes of a cell (`import-template-mapping.ts`), and how a file of documents is filled. */
  mapping: {
    mapped: (values: string) => string;
    split: (targets: readonly string[], separator: string) => string;
    join: (target: string, sources: readonly string[], separator: string) => string;
    addressPart: string;
    /** In place of `notes`, for a template of documents with their lines. */
    documentNotes: (document: string, line: string) => readonly string[];
  };
}

const C = TEMPLATE_READER_CLAIMS;
const SEPARATORS_EN = `${C.multiSeparators.join(' ')} or a line break`;
const SEPARATORS_ZH = `${C.multiSeparators.join(' ')} 或换行`;
const THOUSANDS = C.number.thousands.map(([s]) => s);

const addressTargets = (field: string, open: string, close: string, joiner: string): string =>
  C.address.parts.map(([part, cell]) => `${field}.${part}${open}${cell}${close}`).join(joiner);

const UNIT_DIMENSION_WORDS_ZH: Readonly<Record<UnitDimension, string>> = Object.freeze({
  mass: '质量', length: '长度', area: '面积', volume: '体积', time: '时间', count: '计数', package: '包装',
});

const EN: TemplateText = {
  templateSheet: 'Template',
  instructionsSheet: 'Instructions',
  filenameSuffix: 'import template',
  notes: [
    'Fill one record per row on the Template sheet, starting at row 2. Row 2 holds an example value for each column: '
      + 'replace it or delete it before you import, or it is imported as a record.',
    'Columns marked * are required: a row that leaves one of them blank is refused.',
  ],
  readProjectionNote: 'These columns are the fields you can read: this deployment cannot say which fields you can edit. '
    + 'A row that fills a field you can read but not edit is refused.',
  headings: ['Column', 'Field', 'Type', 'Required', 'How to fill it'],
  descriptionHeading: 'Description',
  required: 'Yes',
  optional: 'No',
  booleanWords: ['yes', 'no'],
  multiJoiner: ', ',
  text: 'Text.',
  sampleText: 'Sample',
  email: 'An email address.',
  url: 'A URL.',
  phone: 'A phone number.',
  number: `A number. Type it as a number, or as text in which a comma may only group thousands: 1 to 3 digits, the first `
    + `not 0, then groups of exactly 3, and only before any "." (${THOUSANDS.join(' or ')}; ${C.number.leadingZeroRefused} is refused). Any other comma is refused, a decimal `
    + `comma included: write ${C.number.decimalPoint[0]}, not ${C.number.decimalCommaRefused}. Also read: a leading `
    + `currency symbol (${C.number.currencySymbols.join(' ')}), a trailing % (removed, so ${C.number.percent[0]} is read `
    + `as ${C.number.percent[1]}), and parentheses for a negative (${C.number.negative[0]} is read as `
    + `${C.number.negative[1]}).`,
  range: (min, max) => (min !== undefined && max !== undefined
    ? ` Between ${min} and ${max}.`
    : min !== undefined ? ` At least ${min}.` : ` At most ${max}.`),
  boolean: (t, f) => `Yes or no. Also read, in any letter case: ${t} for yes, and ${f} for no.`,
  singleOption: (labels) => `One option from the dropdown: ${labels}. The option code is read too, and letter case is ignored.`,
  multiOption: (labels) => `One or more of: ${labels}. Separate several with ${SEPARATORS_EN}.`,
  freeMulti: `One or more values. Separate several with ${SEPARATORS_EN}.`,
  date: `A date: ${C.date.accepted[0][0]}, or year first: ${C.date.accepted[1][0]}. A date cell is read as the day it shows. `
    + `Month-first and day-first dates (${C.date.refused[0]}, ${C.date.refused[1]}), two-digit years (${C.date.refused[2]}) `
    + `and a day that does not exist (${C.date.refused[3]}) are refused.`,
  datetime: `A date and time: ${C.datetime.naive[0]}, or year first: ${C.datetime.naive[1]}, read in your organization's `
    + `business time zone (UTC when none is set); or ISO 8601 with an offset, read as written: ${C.datetime.offset[0]}.`,
  time: `A time of day: ${C.time.accepted.map(([s]) => s).join(' or ')}.`,
  reference: (target) => `The name of a ${target} record, or its id. A value that matches more than one record is refused `
    + 'as ambiguous (reference_ambiguous).',
  multiReference: (target) => `One or more ${target} record names or ids, separated by ${SEPARATORS_EN}. A value that `
    + 'matches more than one record is refused as ambiguous (reference_ambiguous).',
  unit: (example, name, bound) => (name === undefined
    ? `A unit code in capital letters, not the unit's name: ${example} (${standardUnitName(example)}), for example.`
    : `A unit: its code in capital letters, or its name or symbol. For example, ${example} or ${name}. `
      + 'A name that fits more than one unit is refused: write the code.')
    + (bound ? ` Only units of ${bound.dimension} are accepted; the standard codes are ${bound.codes.join(', ')}.` : '')
    + ` The codes ${name === undefined ? '' : 'and names '}of your organization's own units are in Setup, under Units of Measure.`,
  currencyCode: `An ISO 4217 currency code, three capital letters: ${C.currency.accepted.join(', ')}, for example. `
    + `Any other spelling is refused (${C.currency.refused.join(', ')}).`,
  codeNeededBy: (labels) => ` Fill it on every row that fills ${labels.join(' or ')}: without it the row is refused.`,
  address: (field) => 'One cell cannot hold an address, so leave this column blank. An address is imported in parts, one '
    + 'column for each part. Add the columns you need with these headings, and the import matches them: '
    + `${addressTargets(field, ' (for example ', ')', ', ')}.`,
  addressPartsNeeded: (targets, everyRow) => ` Fill ${targets.join(', ')} on every row${everyRow ? '' : ' that fills any part of the address'}: `
    + 'without it the row is refused.',
  file: 'A file id or URL.',
  multiFile: `One or more file ids or URLs, separated by ${SEPARATORS_EN}.`,
  unknownField: 'Not a field of this object.',
  mapping: {
    mapped: (values) => `One of: ${values}. Any other value is taken as it is written.`,
    split: (targets, separator) => `Fills ${targets.join(', ')}: write them in this order, separated by ${separator === ' ' ? 'a space' : `"${separator}"`}.`,
    join: (target, sources, separator) => `One part of ${target}: ${sources.join(', ')} are joined in this order with ${separator === ' ' ? 'a space' : `"${separator}"`}.`,
    addressPart: 'One part of the address.',
    documentNotes: (document, line) => [
      `Each row is one line (${line}) of one document (${document}), starting at row 2. Fill the columns of the ${document}, the first group, on its first row; `
        + 'on the rows below, leave them blank or repeat them. Rows 2 and 3 show one document with two lines: replace or delete them before you import, or they are imported.',
      `Columns marked * are required: those of the ${document} on its first row, those of the ${line} on every row. A document with one wrong row is not imported at all; the others are.`,
    ],
  },
};

const ZH: TemplateText = {
  templateSheet: '模板',
  instructionsSheet: '填写说明',
  filenameSuffix: '导入模板',
  notes: [
    '在「模板」工作表中每行填写一条记录,从第 2 行开始。第 2 行是每一列的示例值:导入前请替换或删除,否则它会作为一条记录被导入。',
    '带 * 的列为必填:其中任一列留空的行会被拒绝。',
  ],
  readProjectionNote: '这些列是你可读的字段:当前部署无法判断你可编辑哪些字段。填写了可读但不可编辑字段的行会被拒绝。',
  headings: ['列', '字段', '类型', '必填', '填写方式'],
  descriptionHeading: '字段说明',
  required: '是',
  optional: '否',
  booleanWords: ['是', '否'],
  multiJoiner: '、',
  text: '文本。',
  sampleText: '示例',
  email: '邮箱地址。',
  url: '网址(URL)。',
  phone: '电话号码。',
  number: `数字。可以填数值,也可以填文本;文本中的逗号只能作千分位:开头 1 到 3 位数字且首位不为 0,之后每组恰好 3 位,且只能出现在「.」之前`
    + `(${THOUSANDS.join(' 或 ')};${C.number.leadingZeroRefused} 会被拒绝)。其他任何逗号都会被拒绝,包括小数逗号:请写 ${C.number.decimalPoint[0]},`
    + `不要写 ${C.number.decimalCommaRefused}。另外可以识别:开头的货币符号(${C.number.currencySymbols.join(' ')})、`
    + `结尾的 %(会被去掉,${C.number.percent[0]} 读作 ${C.number.percent[1]})、表示负数的括号`
    + `(${C.number.negative[0]} 读作 ${C.number.negative[1]})。`,
  range: (min, max) => (min !== undefined && max !== undefined
    ? ` 取值范围 ${min} 到 ${max}。`
    : min !== undefined ? ` 最小 ${min}。` : ` 最大 ${max}。`),
  boolean: (t, f) => `是或否。以下写法也可识别(不区分大小写):表示「是」的 ${t};表示「否」的 ${f}。`,
  singleOption: (labels) => `从下拉列表中选择一项:${labels}。也可以填选项代码,不区分大小写。`,
  multiOption: (labels) => `填一项或多项:${labels}。多项之间用 ${SEPARATORS_ZH} 分隔。`,
  freeMulti: `填一个或多个值,多个之间用 ${SEPARATORS_ZH} 分隔。`,
  date: `日期:${C.date.accepted[0][0]},或年份在前的 ${C.date.accepted[1][0]}。日期单元格按其显示的日期读取。`
    + `月份或日期在前的写法(${C.date.refused[0]}、${C.date.refused[1]})、两位数年份(${C.date.refused[2]})`
    + `以及不存在的日期(${C.date.refused[3]})都会被拒绝。`,
  datetime: `日期时间:${C.datetime.naive[0]},或年份在前的 ${C.datetime.naive[1]},按组织的业务时区读取`
    + `(未设置时区时按 UTC);也可以填带时区偏移的 ISO 8601,按所写时区读取:${C.datetime.offset[0]}。`,
  time: `时间:${C.time.accepted.map(([s]) => s).join(' 或 ')}。`,
  reference: (target) => `填「${target}」记录的名称,或其 ID。匹配到多条记录的值会因有歧义被拒绝(reference_ambiguous)。`,
  multiReference: (target) => `填一个或多个「${target}」记录的名称或 ID,用 ${SEPARATORS_ZH} 分隔。`
    + '匹配到多条记录的值会因有歧义被拒绝(reference_ambiguous)。',
  unit: (example, name, bound) => (name === undefined
    ? `计量单位代码,用大写字母填写,不要填单位名称。例如 ${example}。`
    : `计量单位:填写大写的单位代码,也可以填单位名称或符号。例如 ${example} 或 ${name}。`
      + '名称对应多个单位时该行会被拒绝,请改填代码。')
    + (bound ? `只接受「${UNIT_DIMENSION_WORDS_ZH[bound.dimension]}」类的单位,标准代码有 ${bound.codes.join('、')}。` : '')
    + `本组织自定义单位的代码${name === undefined ? '' : '和名称'},请在「系统设置」的「计量单位」中查看。`,
  currencyCode: `ISO 4217 货币代码,三个大写字母,例如 ${C.currency.accepted.join('、')}。`
    + `其他写法都会被拒绝(${C.currency.refused.join('、')})。`,
  codeNeededBy: (labels) => `填写了${labels.map((l) => `「${l}」`).join('或')}的行必须同时填写此列,否则该行会被拒绝。`,
  address: (field) => '一个单元格放不下地址,此列请留空。地址按组成部分导入,每个部分一列。请添加需要的列,'
    + `列名写成下面的样子,导入时会自动对应:${addressTargets(field, '(例如 ', ')', '、')}。`,
  addressPartsNeeded: (targets, everyRow) =>
    `${everyRow ? '每一行' : '填写了地址任一部分的行'}都必须填写 ${targets.join('、')},否则该行会被拒绝。`,
  file: '文件 ID 或 URL。',
  multiFile: `一个或多个文件 ID 或 URL,用 ${SEPARATORS_ZH} 分隔。`,
  unknownField: '不是该对象的字段。',
  mapping: {
    mapped: (values) => `填其中一项:${values}。填写其他值时按原样读取。`,
    split: (targets, separator) => `对应 ${targets.join('、')}:按此顺序填写,用${separator === ' ' ? '空格' : `「${separator}」`}分隔。`,
    join: (target, sources, separator) => `${target} 的一部分:${sources.join('、')} 按此顺序用${separator === ' ' ? '空格' : `「${separator}」`}连接。`,
    addressPart: '地址的一个组成部分。',
    documentNotes: (document, line) => [
      `从第 2 行开始,每一行是一张「${document}」的一条「${line}」。「${document}」的各列(第一组)在它的第一行填写,下面的行留空或重复填写都可以。`
        + '第 2、3 行示例是同一张单据的两条明细:导入前请替换或删除,否则会被导入。',
      `带 * 的列为必填:「${document}」的列在它的第一行填写,「${line}」的列每行都要填写。一张单据只要有一行出错,这张单据就整张不导入,其他单据照常导入。`,
    ],
  },
};

/** The template's language: Chinese for a `zh*` request locale, English otherwise. */
export function templateText(locale: string | undefined): TemplateText {
  return typeof locale === 'string' && locale.trim().toLowerCase().startsWith('zh') ? ZH : EN;
}

// ── describing one column ───────────────────────────────────────────

/** Everything the workbook writes about one template column. */
export interface TemplateColumn {
  field: string;
  /** The header cell: the (localized) label, with ` *` when required. */
  header: string;
  type: string;
  required: boolean;
  /** The "How to fill it" cell of the instructions sheet. */
  howToFill: string;
  /** What the app says about the field, in the caller's language. Absent when it says nothing. */
  description?: string;
  /** The example cell under the header. `undefined` leaves it blank. */
  example: string | number | undefined;
  /**
   * The platform's word for the cell, present when `example` is the app's own. A
   * mapping whose column holds more or less than this one field shows this one.
   */
  standInExample?: string;
  /** The values a dropdown offers, for a closed single-valued domain. */
  dropdown?: readonly string[];
  /** Format the column as text, so a value like `00123` keeps its zeros. */
  textFormat: boolean;
}

export interface DescribeTemplateOptions {
  locale?: string;
  /** The display label of each referenced object, by object name. */
  referenceLabels?: ReadonlyMap<string, string>;
  /**
   * A standard unit's name in the language the caller's import reads names in.
   * Absent when that import reads no names: the column then asks for a code.
   */
  unitName?: (code: string) => string | undefined;
  /**
   * The fields whose help text and placeholder are shown, or `undefined` for every one: they are
   * shown for a field the caller may read, as the object's own definition is.
   */
  describable?: ReadonlySet<string>;
}

/**
 * What the app says about a field: the help line its form draws, by the form's
 * own rule (`fieldHelpText` of `@object-ui/fields`): `inlineHelpText`, else
 * `description`, an empty one reading as absent. It is also the one of the two
 * a translation reaches: `translateObject` serves the bundle's `help` on
 * `inlineHelpText` when the field authors one, and on `description` otherwise.
 */
function templateDescription(def: TemplateFieldDef): string | undefined {
  for (const value of [def.inlineHelpText, def.description]) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function optionLabels(meta: ExportFieldMeta | undefined): string[] {
  const out: string[] = [];
  for (const o of meta?.options ?? []) {
    if (!o) continue;
    const label = typeof o.label === 'string' && o.label.trim().length > 0 ? o.label : o.value;
    if (label === undefined || label === null) continue;
    const s = String(label);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

function numberExample(def: TemplateFieldDef | undefined): number {
  let n = 1;
  if (typeof def?.min === 'number' && n < def.min) n = def.min;
  if (typeof def?.max === 'number' && n > def.max) n = def.max;
  return n;
}

const TIME_OF_DAY_TYPES = new Set(['date', 'datetime', 'time']);

/** Free-text types whose example is the app's own ({@link appExample}), else the localized word for "sample". */
const SAMPLE_TEXT_TYPES = new Set(['text', 'textarea', 'markdown', 'richtext', 'html']);

/** Example values that satisfy the write door's format check for their type. */
const FORMATTED_TEXT_EXAMPLES: Readonly<Record<string, string>> = Object.freeze({
  email: 'name@example.com',
  url: 'https://example.com',
  phone: '+1 202 555 0100',
});

/** The import's own check of an email field, for which the spec exports no pattern (`record-validator.ts`). */
const EMAIL_VALUE_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
/** The `phone` of a `format` validation rule, which is not the phone FIELD's pattern (`rule-validator.ts`). */
const PHONE_RULE_RE = /^\+?[\d\s().-]{7,20}$/;

const parses = (read: () => unknown): boolean => {
  try { read(); return true; } catch { return false; }
};

/** Does a `format` validation rule of the object refuse this value of the field on insert? */
function formatRuleRefuses(rule: Record<string, unknown>, field: string, value: string): boolean {
  if (rule?.type !== 'format' || rule.field !== field || rule.active === false) return false;
  if (rule.severity !== undefined && rule.severity !== 'error') return false;
  if (Array.isArray(rule.events) && !rule.events.includes('insert')) return false;
  const { regex } = rule;
  if (typeof regex === 'string' && regex) {
    // The write door skips a rule whose pattern does not compile, its `format` too.
    if (!parses(() => new RegExp(regex))) return false;
    if (!new RegExp(regex).test(value)) return true;
  }
  switch (rule.format) {
    case 'email': return !EMAIL_VALUE_RE.test(value);
    case 'phone': return !PHONE_RULE_RE.test(value);
    case 'url': return !parses(() => new URL(value));
    case 'json': return !parses(() => JSON.parse(value));
    default: return false;
  }
}

/**
 * [#47115] The example the app itself gives for a free-text column: the field's
 * `placeholder`, which the form shows in the empty input and a translation
 * reaches. `undefined` when there is none, and when the field's own rules would
 * refuse it: its length, its domain, the format of its type, and the object's
 * `format` rules on it. An example the import refuses teaches the wrong
 * spelling. No other kind of rule is asked: most need the rest of the record.
 */
function appExample(field: string, type: string, def: TemplateFieldDef, rules: unknown): string | undefined {
  const example = typeof def.placeholder === 'string' ? def.placeholder.trim() : '';
  if (example.length === 0) return undefined;
  // The write door completes a bare domain (`acme.com`) before it judges it.
  const value = type === 'url' ? normalizeUrlFieldValue(example) : example;
  if (typeof def.maxLength === 'number' && value.length > def.maxLength) return undefined;
  if (typeof def.minLength === 'number' && value.length < def.minLength) return undefined;
  if (type === 'text' && typeof def.valueDomain === 'string' && !isValueDomainMember(def.valueDomain as ValueDomain, value)) return undefined;
  if (type === 'email' && !EMAIL_VALUE_RE.test(value)) return undefined;
  if (type === 'url' && !URL_FIELD_STORED_VALUE_RE.test(value)) return undefined;
  if (type === 'phone' && !PHONE_FIELD_VALUE_RE.test(value)) return undefined;
  // A masked field refuses a value that looks masked already.
  if (def.maskingRule !== undefined && value.includes('*')) return undefined;
  return Array.isArray(rules) && rules.some((rule) => formatRuleRefuses(rule, field, value)) ? undefined : example;
}

/**
 * Describe each template column: its header, the instructions row and the
 * example value. `schema` is the object as the caller reads it (labels
 * already localized).
 */
export function describeTemplateColumns(
  schema: unknown,
  fields: readonly string[],
  opts: DescribeTemplateOptions = {},
): TemplateColumn[] {
  const text = templateText(opts.locale);
  const defs = templateFieldDefs(schema);
  const metaMap = buildFieldMetaMap(schema);
  const codeColumns = templateCodeColumns(schema);
  // Only a column of this template is named: a value field the caller may not write stays unnamed.
  const neededBy = (def: TemplateFieldDef, code: TemplateCodeColumn): string => {
    const labels = code.valueFields.filter((f) => fields.includes(f)).map((f) => metaMap.get(f)?.label?.trim() || f);
    return labels.length > 0 && isEmptyAfterDefault(def) ? text.codeNeededBy(labels) : '';
  };
  const trueTokens = [...IMPORT_BOOLEAN_TRUE_TOKENS].join(' ');
  const falseTokens = [...IMPORT_BOOLEAN_FALSE_TOKENS].join(' ');

  return fields.map((field) => {
    const def = defs.get(field);
    const meta = metaMap.get(field);
    const type = meta?.type ?? '';
    const required = isTemplateRequired(def);
    const label = meta?.label?.trim() || field;
    const column: TemplateColumn = {
      field,
      header: required ? `${label}${IMPORT_REQUIRED_HEADER_MARK}` : label,
      type,
      required,
      howToFill: text.text,
      example: undefined,
      textFormat: true,
    };
    if (!def || !meta) {
      column.howToFill = text.unknownField;
      return column;
    }
    const describable = !opts.describable || opts.describable.has(field);
    if (describable) column.description = templateDescription(def);
    const showExample = (standIn: string): void => {
      const own = describable ? appExample(field, type, def, (schema as { validations?: unknown }).validations) : undefined;
      column.example = own ?? standIn;
      if (own !== undefined) column.standInExample = standIn;
    };
    const multi = isMultiValueField({ type, multiple: meta.multiple });
    const code = codeColumns.get(field);

    if (code?.kind === 'unit') {
      column.example = templateUnitExample(code.dimension);
      column.howToFill = text.unit(
        column.example,
        opts.unitName?.(column.example),
        code.dimension && { dimension: code.dimension, codes: templateUnitCodes(code.dimension) },
      ) + neededBy(def, code);
    } else if (code?.kind === 'currency') {
      column.example = C.currency.accepted[0];
      column.howToFill = text.currencyCode + neededBy(def, code);
    } else if (type === 'address') {
      const needed = Array.isArray(def.requiredParts) ? def.requiredParts.map((part) => `${field}.${part}`) : [];
      column.howToFill = text.address(field) + (needed.length > 0 ? text.addressPartsNeeded(needed, required) : '');
    } else if (NUMERIC_VALUE_TYPES.has(type)) {
      const hasRange = typeof def.min === 'number' || typeof def.max === 'number';
      column.howToFill = text.number + (hasRange
        ? text.range(typeof def.min === 'number' ? def.min : undefined, typeof def.max === 'number' ? def.max : undefined)
        : '');
      column.example = numberExample(def);
      column.textFormat = false;
    } else if (BOOLEAN_VALUE_TYPES.has(type)) {
      column.howToFill = text.boolean(trueTokens, falseTokens);
      column.example = text.booleanWords[0];
      column.dropdown = text.booleanWords;
    } else if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
      const labels = optionLabels(meta);
      if (multi) {
        column.howToFill = labels.length > 0 ? text.multiOption(labels.join(', ')) : text.freeMulti;
        column.example = labels.length > 0 ? labels.slice(0, 2).join(text.multiJoiner) : undefined;
      } else {
        column.howToFill = text.singleOption(labels.join(', '));
        column.example = labels[0];
        if (labels.length > 0) column.dropdown = labels;
      }
    } else if (TIME_OF_DAY_TYPES.has(type)) {
      column.howToFill = type === 'date' ? text.date : type === 'datetime' ? text.datetime : text.time;
      column.example = type === 'date' ? C.date.accepted[0][0]
        : type === 'datetime' ? C.datetime.naive[0]
          : C.time.accepted[0][0];
      column.textFormat = false;
    } else if (IMPORT_REFERENCE_TYPES.has(type)) {
      const target = meta.reference ?? '';
      const targetLabel = opts.referenceLabels?.get(target) || target;
      column.howToFill = multi ? text.multiReference(targetLabel) : text.reference(targetLabel);
    } else if (FILE_REFERENCE_TYPES.has(type)) {
      column.howToFill = multi ? text.multiFile : text.file;
    } else if (SAMPLE_TEXT_TYPES.has(type)) {
      showExample(text.sampleText);
    } else if (type in FORMATTED_TEXT_EXAMPLES) {
      column.howToFill = type === 'email' ? text.email : type === 'url' ? text.url : text.phone;
      showExample(FORMATTED_TEXT_EXAMPLES[type]!);
    }
    return column;
  });
}

// ── the workbook ────────────────────────────────────────────────────

/**
 * The first row the dropdowns cover is the example row; the last is this many
 * rows below the header. It matches the import job's row cap, so a template
 * filled to what the import will take has a dropdown on every row.
 */
export const TEMPLATE_VALIDATED_ROWS = 50_000;

/**
 * The longest error title and error message Excel's own data-validation dialog
 * lets an author type. A dropdown's title (the column header) and message (the
 * "How to fill it" text) are cut to fit, so the workbook never carries a value
 * that editor could not have written.
 */
export const TEMPLATE_VALIDATION_ERROR_TITLE_MAX = 32;
export const TEMPLATE_VALIDATION_ERROR_MAX = 255;

/** The data validation a worksheet cell carries, read off exceljs' own `Cell` type. */
type TemplateDataValidation = ReturnType<Worksheet['getCell']>['dataValidation'];

/**
 * exceljs' worksheet-level range validations.
 *
 * `Worksheet` constructs `this.dataValidations = new DataValidations()`
 * (`exceljs/lib/doc/worksheet.js`), and the sheet writer emits a range-keyed
 * entry as ONE `<dataValidation sqref="C2:C50001">` — but `exceljs@4.4.0`'s
 * published `index.d.ts` comments the member out. The per-cell alternative
 * (`getCell(...).dataValidation`) would create an empty cell for every covered
 * row, which a spreadsheet then reports as 50 000 used rows. So the member is
 * reached through this one assertion, and a runtime without it fails loudly
 * instead of shipping a template whose dropdowns silently vanished.
 */
function rangeValidations(ws: Worksheet): { add(address: string, validation: TemplateDataValidation): unknown } {
  const dv = (ws as unknown as { dataValidations?: { add?: unknown } }).dataValidations;
  if (!dv || typeof dv.add !== 'function') {
    throw new Error('exceljs no longer exposes Worksheet.dataValidations; the import template cannot declare its dropdowns');
  }
  return dv as { add(address: string, validation: TemplateDataValidation): unknown };
}

/** Column letters for a 1-based column index (1 → A, 27 → AA). */
export function columnLetter(index: number): string {
  let n = index;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Where the instructions sheet's field table starts, and where its dropdown lists start. */
const INSTRUCTIONS_TABLE_HEADER_ROW = 4;
const DESCRIPTION_COLUMN = 6;
const DROPDOWN_FIRST_COLUMN = 8;

export interface BuildTemplateOptions {
  locale?: string;
  /** `readable` adds the note that states the soft-fail. */
  projection?: TemplateProjectionSource;
  /**
   * [#44963] The columns are those of a document followed, from `firstLineColumn`
   * (0-based) on, by those of its lines: the two are coloured apart, and the
   * example is one document with two lines.
   */
  document?: { label: string; lineLabel: string; firstLineColumn: number };
}

/** The header colours of a document's columns and of its lines'. */
const DOCUMENT_HEADER_COLORS = ['FFDDEBF7', 'FFE2EFDA'] as const;

/**
 * Build the template workbook. The first sheet is the template — the import
 * reader reads the first worksheet when no `sheet` is named — with the header
 * row and one example row; the second is the instructions, whose columns to
 * the right of the field table double as the dropdowns' source ranges (an
 * inline list is capped at 255 characters, a range is not).
 */
export async function buildImportTemplateWorkbook(
  columns: readonly TemplateColumn[],
  opts: BuildTemplateOptions = {},
): Promise<Workbook> {
  const text = templateText(opts.locale);
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(text.templateSheet, { views: [{ state: 'frozen', ySplit: 1 }] });
  const guide = wb.addWorksheet(text.instructionsSheet);

  // Template: header + example row.
  const header = sheet.addRow(columns.map((c) => c.header));
  header.font = { bold: true };
  const { document } = opts;
  const examples = [sheet.addRow(columns.map((c) => c.example ?? null))];
  if (document) {
    examples.push(sheet.addRow(columns.map((c, i) => (i < document.firstLineColumn ? null : c.example ?? null))));
    columns.forEach((_, i) => {
      header.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DOCUMENT_HEADER_COLORS[i < document.firstLineColumn ? 0 : 1] } };
    });
  }
  for (const row of examples) row.font = { italic: true, color: { argb: 'FF808080' } };
  columns.forEach((c, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = Math.min(Math.max(c.header.length + 4, 12), 40);
    if (c.textFormat) col.numFmt = '@';
  });

  // Instructions: notes, then one row per column.
  const howTo = document ? text.mapping.documentNotes(document.label, document.lineLabel) : text.notes;
  const notes = opts.projection === 'readable' ? [...howTo, text.readProjectionNote] : howTo;
  notes.forEach((note, i) => { guide.getCell(i + 1, 1).value = note; });
  const headingRow = guide.getRow(INSTRUCTIONS_TABLE_HEADER_ROW);
  text.headings.forEach((h, i) => { headingRow.getCell(i + 1).value = h; });
  const described = columns.some((c) => c.description !== undefined);
  if (described) headingRow.getCell(DESCRIPTION_COLUMN).value = text.descriptionHeading;
  headingRow.font = { bold: true };
  columns.forEach((c, i) => {
    const row = guide.getRow(INSTRUCTIONS_TABLE_HEADER_ROW + 1 + i);
    row.getCell(1).value = c.header;
    row.getCell(2).value = c.field;
    row.getCell(3).value = c.type;
    row.getCell(4).value = c.required ? text.required : text.optional;
    row.getCell(5).value = c.howToFill;
    row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
    if (c.description !== undefined) {
      row.getCell(DESCRIPTION_COLUMN).value = c.description;
      row.getCell(DESCRIPTION_COLUMN).alignment = { wrapText: true, vertical: 'top' };
    }
  });
  guide.getColumn(1).width = 24;
  guide.getColumn(2).width = 24;
  guide.getColumn(3).width = 14;
  guide.getColumn(4).width = 10;
  guide.getColumn(5).width = 80;
  if (described) guide.getColumn(DESCRIPTION_COLUMN).width = 50;

  // Dropdowns: each list in its own column of the instructions sheet, and a
  // list validation over the template column that references it.
  const validations = rangeValidations(sheet);
  const quotedGuide = `'${text.instructionsSheet.replace(/'/g, "''")}'`;
  let listColumn = DROPDOWN_FIRST_COLUMN;
  columns.forEach((c, i) => {
    if (!c.dropdown || c.dropdown.length === 0) return;
    const letter = columnLetter(listColumn);
    guide.getCell(INSTRUCTIONS_TABLE_HEADER_ROW, listColumn).value = c.header;
    guide.getCell(INSTRUCTIONS_TABLE_HEADER_ROW, listColumn).font = { bold: true };
    c.dropdown.forEach((v, j) => { guide.getCell(INSTRUCTIONS_TABLE_HEADER_ROW + 1 + j, listColumn).value = v; });
    const first = INSTRUCTIONS_TABLE_HEADER_ROW + 1;
    const last = INSTRUCTIONS_TABLE_HEADER_ROW + c.dropdown.length;
    const target = columnLetter(i + 1);
    validations.add(`${target}2:${target}${TEMPLATE_VALIDATED_ROWS + 1}`, {
      type: 'list',
      allowBlank: true,
      formulae: [`${quotedGuide}!$${letter}$${first}:$${letter}$${last}`],
      showErrorMessage: true,
      // `warning`, not `stop`: the reader also takes an option's code and
      // every boolean token, so a value outside the list may still be right.
      errorStyle: 'warning',
      errorTitle: c.header.slice(0, TEMPLATE_VALIDATION_ERROR_TITLE_MAX),
      error: c.howToFill.slice(0, TEMPLATE_VALIDATION_ERROR_MAX),
    });
    listColumn += 1;
  });

  return wb;
}
