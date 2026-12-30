// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isMultiValueField, NUMERIC_VALUE_TYPES, STRUCTURED_JSON_TYPES } from '@objectstack/spec/data';
import { isMatchKeySets } from '@objectstack/spec/api';
import { isFederatedObject, resolveTenantFieldName } from '../security/tenant-field.js';
import { isInexactInteger } from './exact-number.js';
import { isInexactNumberCell } from './import-coerce.js';
import { temporalComparandKind } from './temporal-comparand.js';
import { temporalStorageForm } from './temporal-storage-form.js';

/**
 * match-key — how a write that names its record by FIELD VALUES finds it.
 *
 * Two doors take a `matchFields` key: the bulk import (`runImport`, the
 * `POST /data/:object/import` route and the import-job worker) and the batch
 * upsert (`POST /data/:object/batch`, `operation: 'upsert'`, #41614 ruling
 * 7777750322). They match by ONE implementation, this module: which key set a
 * row is matched by, what the lookup filters on (the key plus the caller's
 * organization), how many records it may find, which rows of one request
 * share a key, and which fields can never be a key. Each door keeps only what
 * is its own: the import coerces cells before it asks and renders its row
 * sentences; the batch reads its rows' `data` as sent and answers per row in
 * the batch envelope.
 *
 * ⛔ The lookup is the CALLER's read. Neither door asks it under a system
 * context: {@link findExisting} takes the door's reader, and both doors read
 * with the caller's own context (the batch, in its atomic mode, with the
 * transaction's), so RLS, sharing, field-level security and the organization
 * wall all apply. A record the caller cannot read is a record that is not
 * there, as on every write door (ruling 5985885287 on #21771); a key field the
 * caller cannot read is refused by the engine's field-predicate guard and the
 * row fails, which is the door's catch, not this module's business.
 *
 * ⛔ A key value is one plain value per field, never an object or an array
 * (ruling 7792937708 on #39764): handed to the lookup as sent, an object reads
 * as a filter operator and an array as a list, so the row would match by a
 * condition it never stated. A `Date` is the one object that is a key value
 * (`isNonScalarMatchValue`). Such a row is answered `'non_scalar'` before any
 * lookup, is no key for {@link rowsSharingKey}, and each door refuses it with
 * its own row code, `NON_SCALAR_MATCH_KEY`: it never matches and never creates.
 *
 * ⛔ A key value whose digits a number does not hold names no record (#42994).
 * In a number field, an integer past 2^53, or a decimal with more digits than a
 * double carries, reads as a number other values read as too; and a value that
 * arrives as a JavaScript number past 2^53 already is one, whatever the field's
 * type. The lookup found another record and overwrote it. The key set a row is
 * matched by is judged, not the others; the row is answered `'inexact'` before
 * any lookup, is no key for {@link rowsSharingKey}, and each door refuses it
 * with `INEXACT_MATCH_KEY`.
 */

/** The ordered key sets a `matchFields` value names: one set is the one-element case. */
export function matchKeySetsOf(matchFields: string[] | string[][]): string[][] {
  return isMatchKeySets(matchFields) ? matchFields : [matchFields as string[]];
}

/**
 * [#39764 R-c] Is this key value an object or an array, which no key compares
 * as one value? Every array and every object is, except a `Date`: the one
 * object the engine reads as a single value (a date or datetime key, as an
 * in-process caller may hand it). A plain object (an operator-shaped
 * `{ $ne: null }` included) and a class instance from an in-process caller (a
 * `Map`, a `Set`, a `Buffer`, a `RegExp`, a boxed string) are not one value
 * the lookup could compare. `null`, `undefined` and `''` are blank
 * ({@link keySetOf}), not this.
 */
function isNonScalarMatchValue(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  return !(value instanceof Date);
}

/**
 * [#39764 R-c, ruling 7792937708] The fields of any key set whose value on the
 * row is an object or an array (`isNonScalarMatchValue`), each once, in
 * the order the key sets name them; `[]` when every key value is plain. Every
 * key set is read, not only the one the row would be matched by: the ruling
 * refuses a row whose `matchFields` value is an object or an array, whichever
 * set names the field.
 */
function nonScalarMatchKeyFields(
  keySets: readonly string[][],
  data: Readonly<Record<string, unknown>>,
): string[] {
  const fields: string[] = [];
  for (const f of new Set(keySets.flat())) {
    if (Object.prototype.hasOwnProperty.call(data, f) && isNonScalarMatchValue(data[f])) fields.push(f);
  }
  return fields;
}

/**
 * [#42994] The fields of any key set whose value on this row no longer names
 * one record: a number field whose value it cannot hold exactly
 * (`isInexactNumberCell`), or a field of any type sent a JavaScript number past
 * 2^53. For a door that reads its rows' `data` as sent. The import asks its
 * cell coercion instead (`coerceRow`'s `inexactNumbers`), which has read the
 * cell already.
 */
export function inexactKeyFields(
  keySets: readonly string[][],
  data: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, { type?: string } | undefined>>,
): string[] {
  return [...new Set(keySets.flat())].filter((f) =>
    isInexactInteger(data[f]) || (NUMERIC_VALUE_TYPES.has(fields[f]?.type ?? '') && isInexactNumberCell(data[f])));
}

/**
 * [#42994] The sentence an `'inexact'` row is refused with, and the fields it
 * names. A number field cannot keep the value, so the way out is a text field
 * (`import_inexact_match_key`). Any other field could, and was sent a number:
 * the way out is to send the digits as a string
 * (`import_inexact_match_key_sent_as_number`), said first where a key has both.
 */
export function inexactKeyRefusal(
  inexactFields: readonly string[],
  typeOf: (field: string) => string | undefined,
): { messageKey: string; fields: readonly string[] } {
  const sentAsNumber = inexactFields.filter((f) => !NUMERIC_VALUE_TYPES.has(typeOf(f) ?? ''));
  return sentAsNumber.length > 0
    ? { messageKey: 'import_inexact_match_key_sent_as_number', fields: sentAsNumber }
    : { messageKey: 'import_inexact_match_key', fields: inexactFields };
}

/** Is this key value blank: `undefined`, `null` or `''`? */
const isBlankKeyValue = (value: unknown): boolean => value === undefined || value === null || value === '';

/**
 * The key set a row is matched by: the first set whose fields are all
 * non-blank on the row (`undefined`, `null` and `''` are blank), and only that
 * set — a miss on it is a miss, not a reason to try the next. `undefined`
 * when every set has a blank field.
 *
 * [#44912] A field named in `blankKeyFields` may be blank: the row is then
 * matched by the set all the same, and the blank is part of its key. At least
 * one field of the set still holds a value, whatever the list names: a row
 * blank on all of them has no key.
 */
export function keySetOf(
  keySets: readonly string[][],
  data: Readonly<Record<string, unknown>>,
  blankKeyFields: readonly string[] = [],
): string[] | undefined {
  return keySets.find((set) => {
    const blank = set.filter((f) => isBlankKeyValue(data[f]));
    return blank.length === 0 || (blank.length < set.length && blank.every((f) => blankKeyFields.includes(f)));
  });
}

/**
 * The column a match lookup scopes by, and the organization it scopes to;
 * `null` when the lookup is the key alone. Read off the TARGET's declaration
 * and the caller's context.
 *
 * Why: the record a key names is the one in the organization a created row
 * would be stamped with, the context's `tenantId` (the engine's write target
 * in every posture). The key's unique index leads with that column, and under
 * the `single` posture the engine adds no tenant scope to a read (ADR-0131
 * D11), so a lookup on the key alone scanned the table once per row. Scoped,
 * it is one index probe.
 *
 * The column is the engine's own answer, read off the target's declaration:
 * a federated object (`isFederatedObject`) has none the platform may scope by,
 * and otherwise `resolveTenantFieldName` decides (`tenancy.enabled: false`,
 * then a declared `tenancy.tenantField`, then `organization_id`). Both are the
 * engine's bindings, which live in this package for exactly this asker.
 *
 * ⛔ The scope only ever narrows the lookup, never widens it: no organization
 * in the context or no declaration to read, and the lookup is the key alone.
 * A NULL tenant value is matched by nothing here: NULL is not an owner
 * (ADR-0131 D1), so it is not the caller's organization.
 */
export function matchScopeOf(
  declaration: unknown,
  context: { tenantId?: unknown } | undefined,
): { field: string; organization: string } | null {
  const tenantId = context?.tenantId;
  if (typeof tenantId !== 'string' || tenantId === '') return null;
  if (!declaration || typeof declaration !== 'object' || isFederatedObject(declaration)) return null;
  const field = resolveTenantFieldName(declaration);
  return field ? { field, organization: tenantId } : null;
}

/** What {@link findExisting} answers for one row. */
export type MatchVerdict = Record<string, any> | 'blank' | 'none' | 'ambiguous' | 'non_scalar' | 'inexact';

/**
 * Locate the existing record a row names by its key: the row's key set
 * ({@link keySetOf}), its values, and the scope ({@link matchScopeOf}) — a key
 * set that names the tenant column keeps the row's own value. At most two
 * records are asked for. Answers the record, or a sentinel: `'non_scalar'`
 * (a key field holds an object or an array, `nonScalarMatchKeyFields`;
 * judged first, and nothing is read), `'blank'` (every key set has a blank
 * field), `'inexact'` (the row's key set names one of `inexactFields`; nothing
 * is read), `'none'` (no record the caller can read matches), `'ambiguous'`
 * (more than one does — too risky to update); and the key set the row was
 * matched by (`[]` when blank or non-scalar). `nonScalarFields` names the
 * fields for a `'non_scalar'` answer, `inexactFields` those for an
 * `'inexact'` one; each is absent otherwise.
 *
 * [#44912] A blank field of the key set, which only `blankKeyFields` lets
 * through, matches the records where the field is empty, by the filter operator
 * `$empty`: the field's declared type says what empty is, so a text field
 * holding `''` is found as one holding `null` is. The tenant column is the
 * exception: left blank, it is the caller's organization, which a created row
 * would be stamped with.
 *
 * `read` is the door's own read, run as the caller (see the module header):
 * it receives the filter and the limit and answers the records it found.
 */
export async function findExisting(args: {
  keySets: readonly string[][];
  data: Readonly<Record<string, unknown>>;
  scope: { field: string; organization: string } | null;
  /** The row's fields whose value no longer names one record (#42994, {@link inexactKeyFields}). */
  inexactFields?: readonly string[];
  /** The key fields a row may leave blank (#44912, {@link keySetOf}); none by default. */
  blankKeyFields?: readonly string[];
  read: (where: Record<string, unknown>, limit: number) => Promise<readonly Record<string, any>[]>;
}): Promise<{ match: MatchVerdict; keySet: string[]; nonScalarFields?: string[]; inexactFields?: string[] }> {
  const { keySets, data, scope, inexactFields = [], blankKeyFields, read } = args;
  const nonScalarFields = nonScalarMatchKeyFields(keySets, data);
  if (nonScalarFields.length > 0) return { match: 'non_scalar', keySet: [], nonScalarFields };
  const keySet = keySetOf(keySets, data, blankKeyFields);
  if (!keySet) return { match: 'blank', keySet: [] };
  const inexact = keySet.filter((f) => inexactFields.includes(f));
  if (inexact.length > 0) return { match: 'inexact', keySet, inexactFields: inexact };
  const filter: Record<string, unknown> = {};
  if (scope && (!keySet.includes(scope.field) || isBlankKeyValue(data[scope.field]))) filter[scope.field] = scope.organization;
  for (const f of keySet) {
    if (!isBlankKeyValue(data[f])) filter[f] = data[f];
    else if (f !== scope?.field) filter[f] = { $empty: true };
  }
  const recs = await read(filter, 2);
  if (recs.length === 0) return { match: 'none', keySet };
  if (recs.length > 1) return { match: 'ambiguous', keySet };
  return { match: recs[0]!, keySet };
}

/** Does the record hold this key value already? What cannot be told apart from a change is a change. */
export function holdsKeyValue(stored: unknown, sent: unknown, type: string | undefined): boolean {
  if (isBlankKeyValue(sent) || isBlankKeyValue(stored)) return isBlankKeyValue(sent) && isBlankKeyValue(stored);
  if (stored === sent) return true;
  const kind = temporalComparandKind(type);
  if (kind) {
    const form = temporalStorageForm(sent, kind);
    return typeof form === 'string' && form === temporalStorageForm(stored, kind);
  }
  // A database may answer a decimal as text (`'12.50'`).
  if (NUMERIC_VALUE_TYPES.has(type ?? '')) return Number(stored) === Number(sent);
  return typeof stored !== 'object' && typeof sent !== 'object' && String(stored) === String(sent);
}

/**
 * [#45679] What an update writes of a row that was matched by `keySet`: the row
 * without the key fields whose value is the one the record holds. The row names
 * the record by them and changes nothing in them, so a caller who may not edit
 * the key may still write the rest. A key field the record holds in another
 * form stays, and is written and judged as any field: a database that does not
 * tell cases apart finds `ab-1` by `AB-1`.
 */
export function withoutHeldKey(
  data: Readonly<Record<string, any>>,
  keySet: readonly string[],
  record: Readonly<Record<string, unknown>>,
  typeOf: (field: string) => string | undefined,
): Record<string, any> {
  const patch = { ...data };
  for (const f of keySet) {
    // A field the caller's read leaves out is not known to be the same.
    if (Object.prototype.hasOwnProperty.call(record, f) && holdsKeyValue(record[f], data[f], typeOf(f))) delete patch[f];
  }
  return patch;
}

/**
 * [#26133] The rows of one request that share a match key, each mapped to the
 * (1-based) row numbers carrying that key and the key set it was read by.
 * Asked once, before any row is written: every row of a shared key then fails
 * with `DUPLICATE_MATCH_KEY` and none of them is written. Writing one of them
 * would leave the rest to update it (a silent merge that hides which row was
 * right) or, for a key no stored record carries yet, to create a second
 * record that every later run answers `AMBIGUOUS_MATCH` for. Judged the same
 * on every object, a unique index over the key included: the duplicate is a
 * fact about the request, and no copy of the engine's uniqueness rules is
 * kept here.
 *
 * A key is the key set a row is matched by ({@link keySetOf}) plus the values
 * of its fields, as the door will query with them: the import hands its
 * COERCED cells, the batch its rows' `data`. A row handed as `undefined` (its
 * key columns failed coercion) or blank on every key set has no key here; its
 * own row report answers for it, and so does a row with a key value that is an
 * object or an array (`nonScalarMatchKeyFields`), which is refused as
 * such and not as a duplicate. So does a row whose key lost its digits to a
 * number (`inexactFieldsPerRow`, index-aligned): two such rows look alike only
 * after the rounding.
 *
 * [#44912] A field of `blankKeyFields` left blank is one value of the key, so
 * two rows with the same other fields and that one blank share a key.
 */
export function rowsSharingKey(
  keyedRows: ReadonlyArray<Readonly<Record<string, unknown>> | undefined>,
  keySets: readonly string[][],
  inexactFieldsPerRow: ReadonlyArray<readonly string[] | undefined> = [],
  blankKeyFields: readonly string[] = [],
): Map<number, { rowNos: number[]; keySet: string[] }> {
  const shared = new Map<number, { rowNos: number[]; keySet: string[] }>();
  const byKey = new Map<string, { at: number[]; keySet: string[] }>();
  for (let i = 0; i < keyedRows.length; i++) {
    const data = keyedRows[i];
    if (!data || nonScalarMatchKeyFields(keySets, data).length > 0) continue;
    const keySet = keySetOf(keySets, data, blankKeyFields);
    if (!keySet || keySet.some((f) => inexactFieldsPerRow[i]?.includes(f))) continue;
    const key = JSON.stringify([keySets.indexOf(keySet), keySet.map((f) => (isBlankKeyValue(data[f]) ? null : data[f]))]);
    const group = byKey.get(key);
    if (group) group.at.push(i); else byKey.set(key, { at: [i], keySet });
  }
  for (const { at, keySet } of byKey.values()) {
    if (at.length < 2) continue;
    const rowNos = at.map((i) => i + 1);
    for (const i of at) shared.set(i, { rowNos, keySet });
  }
  return shared;
}

/** The slice of a field declaration {@link multiValueMatchKeyRefusal} reads. */
export interface MatchKeyFieldMeta {
  type?: string;
  multiple?: boolean;
}

/**
 * [#27465] The refusal of a match key naming a field that holds a list or a
 * structured value, or `undefined` when every named field can be a key.
 *
 * A match key is an equality per field, and such a field has no one value to
 * compare: a `multiple: true` lookup cell coerces to an id ARRAY, which the
 * SQL driver refuses to bind for an implicit `$eq`, so every row of the import
 * failed on a raw driver message; and exact array or object equality would be
 * order- and serialization-sensitive even where a backend could evaluate it.
 * The population is the one stored as a JSON column, asked of the spec, never
 * re-spelled: `isMultiValueField` (a multi-capable type flagged `multiple:
 * true`, or an inherently multi option type: `multiselect`, `checkboxes`,
 * `tags`) and `STRUCTURED_JSON_TYPES` (`json`, `address`, `location`, …). A
 * single-value file field is a scalar id and stays a legal key. A name the
 * map does not carry is judged by nobody, as cell coercion passes it through.
 *
 * One rule, three callers: the import door refuses the request with it
 * (`prepareImportRequest`, `400 INVALID_REQUEST`, this `message`) before any
 * row; `runImport` fails every row on its `fields` for a caller that reaches
 * the runner without that door (the connector pull writes a mapping's
 * `upsertKey` straight through), before any row is read or written; and the
 * batch upsert refuses the request with it (`400 INVALID_REQUEST`) before any
 * row. `keyedBy` names what the door read the key from.
 */
export function multiValueMatchKeyRefusal(
  matchFields: string[] | string[][],
  metaMap: ReadonlyMap<string, MatchKeyFieldMeta>,
  keyedBy = 'matchFields',
): { fields: string[]; message: string } | undefined {
  const fields: string[] = [];
  const named: string[] = [];
  for (const f of new Set<string>((matchFields as Array<string | string[]>).flat())) {
    const meta = metaMap.get(f);
    if (typeof meta?.type !== 'string') continue;
    const multiple = meta.multiple === true;
    if (STRUCTURED_JSON_TYPES.has(meta.type)) {
      named.push(`"${f}" (${meta.type})`);
    } else if (isMultiValueField({ type: meta.type, multiple })) {
      named.push(`"${f}" (${meta.type}${multiple ? ', multiple: true' : ''})`);
    } else {
      continue;
    }
    fields.push(f);
  }
  if (fields.length === 0) return undefined;
  const one = fields.length === 1;
  return {
    fields,
    message: `${keyedBy} names ${named.join(', ')}, which ${one ? 'holds' : 'hold'} a list or a structured value, `
      + `so ${one ? 'it' : 'they'} cannot identify a record: a match key compares one value per field. `
      + 'Match on single-value fields (a code, a name, an email) instead.',
  };
}

/** The row refusals a match-keyed write answers, as the import's row codes spell them. */
export type MatchRowRefusalCode =
  | 'AMBIGUOUS_MATCH' | 'BLANK_MATCH_KEY' | 'DUPLICATE_MATCH_KEY' | 'INEXACT_MATCH_KEY' | 'NON_SCALAR_MATCH_KEY';

/**
 * A row refusal of a match-keyed write as a thrown error: the import's row
 * code (`AMBIGUOUS_MATCH`, `BLANK_MATCH_KEY`, `DUPLICATE_MATCH_KEY`,
 * `INEXACT_MATCH_KEY`, `NON_SCALAR_MATCH_KEY`, registered
 * for this package in the ADR-0112 ledger) with an HTTP status, for a door
 * whose per-row report is built from a thrown error (the batch upsert's row
 * builder). Nothing was written for the row. The import reports the same
 * codes on its own row shape and does not throw them.
 *
 * Status: `409` for a key that matches more than one record (the stored data
 * conflicts with the request), `400` for the four that are facts about the
 * request alone.
 */
export function matchRowRefusal(code: MatchRowRefusalCode, message: string): Error & { code: MatchRowRefusalCode; status: number } {
  // Each arm spells its code as a literal, so the wire-code scan
  // (`check:dispatcher-error-vocabulary`) reads the codes this stamps.
  switch (code) {
    case 'AMBIGUOUS_MATCH':
      return Object.assign(new Error(message), { code: 'AMBIGUOUS_MATCH' as const, status: 409 });
    case 'BLANK_MATCH_KEY':
      return Object.assign(new Error(message), { code: 'BLANK_MATCH_KEY' as const, status: 400 });
    case 'DUPLICATE_MATCH_KEY':
      return Object.assign(new Error(message), { code: 'DUPLICATE_MATCH_KEY' as const, status: 400 });
    case 'INEXACT_MATCH_KEY':
      return Object.assign(new Error(message), { code: 'INEXACT_MATCH_KEY' as const, status: 400 });
    case 'NON_SCALAR_MATCH_KEY':
      return Object.assign(new Error(message), { code: 'NON_SCALAR_MATCH_KEY' as const, status: 400 });
  }
}
