// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A seed record that repeats the key of an earlier record of the same dataset
 * (#41938).
 *
 * ## Why
 *
 * `upsert` and `update` match a record to the row an earlier load wrote by the
 * dataset's `externalId` and write that row. The load reads the object's rows
 * once, before the dataset's first record, so under `upsert` two records of
 * one dataset that share a key value both missed on the first load and both
 * were inserted, with a success receipt; every later load (and every `update`
 * load) wrote both over the one row the key finds, so the row flipped between
 * the two records' values and no replay was ever a no-op. The seed load now
 * keeps the first record of a key and refuses each later one in those two
 * modes (`repeatedSeedKeyRefusal`,
 * `packages/metadata-protocol/src/seed-repeated-key.ts`). This rule asks the
 * same question before the load: at `os validate` / `os build` / `os lint`
 * and at the runtime publish gate for a `seed`.
 *
 * `ignore` (the default mode) is not judged: it never writes a row it matched,
 * so two records with one key land as two rows and every replay leaves both
 * alone, as the load still does.
 *
 * ## What is judged
 *
 * The key as authored, as the load reads it: the dataset's `externalId`
 * (`name` when it names none), each field's literal value. A string, number or
 * boolean value is compared as the load compares it, as text, so `1` and `'1'`
 * are one key (a key column stores one type).
 *
 * Not judged: a record that leaves a key field blank (no value, `null` or
 * `''`), which the load refuses for that reason first; and a record whose key
 * field holds a value the load computes or resolves before it is a literal
 * (an expression envelope, a `seedFile` reference, an object or a list). The
 * load still judges those, after it resolves them.
 *
 * ## Across datasets of one object (#41986)
 *
 * The load reads an object's rows once per DATASET, so two `upsert` /
 * `update` datasets of one object that name one key each write the row the
 * key finds. When the two records set a column both name to values the row
 * cannot hold at once, the row was written twice on every load, once with each
 * value, and never settled. The rule refuses the later record of that shape
 * only, and judges the datasets of ONE PACKAGE against each other here
 * (`judgedAcrossDatasets`), and two package bodies once, by the union run
 * (`crossPackageClashes`, #42086):
 *
 * - a stack with no `packages[]` is one package;
 * - on a composed multi-package stack the doors run the rule over the union
 *   fold and again over each package body; the union run leaves every
 *   dataset a package body carries to the per-package run, so a clash inside
 *   one package is reported by that package's run, naming the dataset by its
 *   index in that package's `data`; a clash between two packages is reported
 *   by the union run, in the load order (dependency order, then `packages[]`;
 *   ruling 7865226946), naming both packages, the earlier one's value kept;
 * - the additive shape (top-level `data` beside `packages[]`, which
 *   `composeStacks(…, { manifest: 'preserve' })` emits whenever an input has
 *   no manifest or the bodies do not reproduce the flattened half): a
 *   top-level dataset that is a copy of a body's dataset, matched by content
 *   at every door alike, is that package's, and is judged in its run only; a
 *   top-level dataset no body carries is judged with the other such datasets
 *   as one source, by the union run, naming the dataset by its index in the
 *   top-level `data` (the flattened list, the copies included).
 *
 * That is the load of a composition booted from source, where the flattened
 * copies are the very objects registration stamps with their package, and
 * the datasets no body carries stay unstamped. A boot of the BUILT additive
 * artifact seeds from the top-level copies, which are separate and unstamped,
 * so there a clash between two packages' copies (or between a copy and a
 * dataset no body carries) is refused as one source: author time is looser
 * than that load until the copies are stamped too (#42071).
 *
 * Left alone, because they settle: the same key with columns the two records
 * do not share, equal values, and any pair with an `ignore` dataset. Two
 * datasets whose `env` lists share no environment, or whose `locale` lists
 * share no tag, are not compared (the load leaves them alone too).
 *
 * No stricter than the load: a column is compared only where the object and
 * the field are declared (in this stack, or in a sibling package of the
 * artifact's `packages[]`), the field is one the load compares by value, and
 * both values are literals of one type, compared as the load compares them:
 * `null` compares with any literal, two values of two types are not compared,
 * and `null` and `''` are one blank; on a numeric or boolean field a
 * whitespace-only string is that blank too (the write door stores every blank
 * of those types as `null`). So nothing is compared on an object no package
 * declares, nor on `id`, a reference field, a pointer column (`text` with
 * `referenceVia`), a roll-up (`summary`), a field the read path masks
 * (`secret`, `password`), a `date` / `datetime` / `time` field (the load
 * compares those in stored form, where two spellings are one value), or a
 * column either dataset writes on create only (`columns.<name>.applyOn:
 * 'create'`). A masked field's value is therefore never printed. An
 * expression, a file reference, a list or an object on either side is not
 * compared. The key is the sorted key fields' values, so a composite key in
 * any field order is one key. The runtime door judges one `seed` item, so it
 * sees no second dataset: there the load is the judge.
 *
 * Never compared is not settled: two datasets that name two different targets
 * in one reference column or one pointer column, or two datasets of one
 * package that set a masked column to two values (or one of them blanks it),
 * still rewrite the row on every load; neither door refuses them. Between two
 * packages a masked column both set on one key is refused without comparing
 * the values (#42086), named by its column alone.
 */

import { NON_TEXT_STORED_VALUE_TYPES, isMaskedOnReadFieldType } from '@objectstack/spec/data';
import { RELATIONSHIP_FIELD_TYPES, recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

export const SEED_RECORD_KEY_REPEATED = 'seed-record-key-repeated';

/** The parse's default `externalId` (`SeedSchema`), also the loader's fallback. */
const DEFAULT_EXTERNAL_ID_FIELD = 'name';

export interface SeedRepeatedKeyFinding {
  severity: 'error';
  rule: typeof SEED_RECORD_KEY_REPEATED;
  where: string;
  path: string;
  message: string;
  hint: string;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** The key fields a dataset declares, or `undefined` for a shape the schema refuses. */
function keyFieldsOf(dataset: AnyRec): string[] | undefined {
  const externalId = dataset.externalId ?? DEFAULT_EXTERNAL_ID_FIELD;
  if (typeof externalId === 'string') return [externalId];
  if (Array.isArray(externalId) && externalId.length > 0 && externalId.every((f) => typeof f === 'string')) {
    return externalId as string[];
  }
  return undefined;
}

/**
 * The record's key as the load compares it — each key field's value as text —
 * or `undefined` when a key field is blank or holds a value the load computes
 * or resolves first (not judged here).
 */
function literalKeyOf(record: AnyRec, fields: readonly string[]): string | undefined {
  const parts: Array<[string, string]> = [];
  for (const field of fields) {
    const value = record[field];
    if (value === undefined || value === null || value === '') return undefined;
    // An expression envelope or a `seedFile` reference is an object: computed or stored first, not judged.
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return undefined;
    parts.push([field, String(value)]);
  }
  return JSON.stringify(parts);
}

const ALL_ENVS = ['prod', 'dev', 'test'];

/** A comparable literal: a string, number or boolean, or `null` (a blank, as `''` is). */
const isLiteral = (v: unknown): boolean =>
  v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * Whether a value is a blank: `null` or `''`, and on a column the write door
 * stores every blank string of as `null` (`blankAsWhitespace`), a
 * whitespace-only string too.
 */
const isBlank = (v: unknown, blankAsWhitespace: boolean): boolean =>
  v === null || v === '' || (blankAsWhitespace && typeof v === 'string' && v.trim() === '');

/**
 * Whether two authored values are different literals (`false` when equal or
 * not comparable). "One type" is asked before "blank", as the load asks it
 * (`seedLiteralsComparable`): `null` compares with any literal, and otherwise
 * two values of two types are not compared, so a blank string (`''`, or a
 * whitespace-only one on a number or boolean field) against a number or a
 * boolean is not read as a difference.
 */
function literalsDiffer(first: unknown, later: unknown, blankAsWhitespace: boolean): boolean {
  if (!isLiteral(first) || !isLiteral(later)) return false;
  if (first !== null && later !== null && typeof first !== typeof later) return false;
  const firstBlank = isBlank(first, blankAsWhitespace);
  const laterBlank = isBlank(later, blankAsWhitespace);
  if (firstBlank || laterBlank) return firstBlank !== laterBlank;
  return first !== later;
}

/** Field types the load does not compare by authored value (stored form, roll-up). */
const UNCOMPARED_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'time', 'summary']);

/**
 * [#41986] The fields of `object` a cross-dataset clash may be judged on: the
 * fields the stack declares on it that the load compares by value. Empty for
 * an object the stack does not declare.
 */
function comparableFieldsOf(stack: AnyRec, object: string): ComparableFields {
  const fields = new Map<string, boolean>();
  // A package judged alone resolves an object a sibling package declares
  // through the artifact's `packages[]` (the per-package pass's resolution
  // context), as the load resolves it against the one registry.
  const declared = recordsOf(stack.objects).find((o) => o.name === object)
    ?? packageBodiesOf(stack).flatMap((body) => recordsOf(body.objects)).find((o) => o.name === object);
  if (!declared || !isRec(declared.fields)) return fields;
  for (const [name, field] of Object.entries(declared.fields)) {
    if (name === 'id' || !isRec(field) || typeof field.type !== 'string') continue;
    if (UNCOMPARED_FIELD_TYPES.has(field.type) || RELATIONSHIP_FIELD_TYPES.has(field.type)) continue;
    if (isMaskedOnReadFieldType(field.type, declared.managedBy)) continue;
    // A pointer column (`text` with `referenceVia`, the loader's own pointer
    // predicate) holds a reference too: a natural key and an id resolve to one
    // row, so the load does not compare it.
    if (field.type === 'text' && typeof field.referenceVia === 'string' && field.referenceVia !== '') continue;
    fields.set(name, NON_TEXT_STORED_VALUE_TYPES.has(field.type));
  }
  return fields;
}

/**
 * [#42086] The fields of `object` the read path masks (`secret`, `password`):
 * compared between two packages by their authored literals, never printed.
 */
function maskedFieldsOf(stack: AnyRec, object: string): ComparableFields {
  const fields = new Map<string, boolean>();
  const declared = recordsOf(stack.objects).find((o) => o.name === object)
    ?? packageBodiesOf(stack).flatMap((body) => recordsOf(body.objects)).find((o) => o.name === object);
  if (!declared || !isRec(declared.fields)) return fields;
  for (const [name, field] of Object.entries(declared.fields)) {
    if (!isRec(field) || typeof field.type !== 'string') continue;
    if (isMaskedOnReadFieldType(field.type, declared.managedBy)) fields.set(name, false);
  }
  return fields;
}

/**
 * The fields of an object a clash may be judged on, each with whether the
 * write door stores any blank string of it (`''` or whitespace) as `null`
 * (`blankStorageForm`'s `'blank'` arm: numeric and boolean types).
 */
type ComparableFields = ReadonlyMap<string, boolean>;

/** The package bodies of the artifact's `packages[]` (`{ manifest }` entries). */
function packageBodiesOf(stack: AnyRec): AnyRec[] {
  if (!Array.isArray(stack.packages)) return [];
  return stack.packages
    .map((entry: unknown) => (isRec(entry) && isRec(entry.manifest) ? entry.manifest : undefined))
    .filter((body): body is AnyRec => body !== undefined);
}

/**
 * A deterministic text of a dataset, object keys sorted, so two copies of one
 * dataset compare equal whichever door made them: a schema parse (`os
 * validate`, `os build`, `os verify`) hands the rule a flattened copy and a
 * body copy that are two objects, and `os lint`, which never parses, hands it
 * the one object composition put in both places. The same reading the
 * composer uses to decide whether the bodies reproduce the flattened half
 * (`stableCollectionIdentity`, `@objectstack/spec`'s `composeStacks`). A
 * callable reads as one token and a cycle as `[circular]`; never throws.
 */
function datasetIdentity(dataset: unknown): string {
  if (isRec(dataset)) {
    const cached = identityCache.get(dataset);
    if (cached !== undefined) return cached;
  }
  const seen = new WeakSet<object>();
  const encode = (v: unknown): unknown => {
    if (typeof v === 'function') return '[function]';
    if (typeof v === 'bigint') return `${v}n`;
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v as object)) return '[circular]';
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(encode);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(v as AnyRec).sort()) out[key] = encode((v as AnyRec)[key]);
    return out;
  };
  let text: string;
  try {
    text = JSON.stringify(encode(dataset)) ?? 'undefined';
  } catch {
    text = '[unserializable]';
  }
  if (isRec(dataset)) identityCache.set(dataset, text);
  return text;
}
const identityCache = new WeakMap<object, string>();

/** Whether two lists of datasets are, item for item and in order, the same datasets. */
function sameDatasets(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((dataset, i) => datasetIdentity(dataset) === datasetIdentity(b[i]));
}

/**
 * [#41986] Which datasets of `stack.data` the cross-dataset half judges here,
 * so that two package bodies are never judged against each other. Read from
 * content, never from object identity, so every door answers the same for one
 * stack whether it parsed it or not.
 *
 * - No `packages[]`: the stack is one package, and every dataset is judged.
 * - One package's run: the per-package pass hands the rule one body as a
 *   stack whose `manifest` IS that body (`packageBodyAsStack`), so its
 *   `manifest.data` and its `data` are, item for item, one body's `data`.
 *   Every dataset is judged.
 * - Otherwise the stack is the artifact's union. A dataset a package body
 *   carries, matched by content (each body dataset matches one top-level
 *   dataset at most), is left to that package's run: in an option-B stack
 *   that is every dataset the fold brought in, and in an additive stack
 *   (top-level `data` beside `packages[]`) every flattened copy of a body's
 *   dataset. A top-level dataset no body carries belongs to no package and
 *   is judged with the other such datasets, as one source.
 */
function judgedAcrossDatasets(stack: AnyRec): (index: number) => boolean {
  const bodies = packageBodiesOf(stack);
  if (bodies.length === 0) return () => true;
  const own = stack.data;
  if (isRec(stack.manifest) && sameDatasets(stack.manifest.data, own)
    && bodies.some((body) => sameDatasets(body.data, own))) return () => true;
  const carried = new Map<string, number>();
  for (const body of bodies) {
    if (!Array.isArray(body.data)) continue;
    for (const dataset of body.data) {
      const id = datasetIdentity(dataset);
      carried.set(id, (carried.get(id) ?? 0) + 1);
    }
  }
  const judged = new Set<number>();
  if (Array.isArray(own)) {
    own.forEach((dataset: unknown, index: number) => {
      const id = datasetIdentity(dataset);
      const left = carried.get(id) ?? 0;
      if (left > 0) carried.set(id, left - 1);
      else judged.add(index);
    });
  }
  return (index) => judged.has(index);
}

/** Whether two declared scopes share no entry (absent = every entry; case-insensitive). */
function scopesApart(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const tags = new Set(a.map((tag) => String(tag).toLowerCase()));
  return !b.some((tag) => tags.has(String(tag).toLowerCase()));
}

/** The columns a dataset writes on create only (never on a replay). */
function createOnlyColumnsOf(dataset: AnyRec): Set<string> {
  const columns = new Set<string>();
  if (!isRec(dataset.columns)) return columns;
  for (const [column, policy] of Object.entries(dataset.columns)) {
    if (isRec(policy) && policy.applyOn === 'create') columns.add(column);
  }
  return columns;
}

interface WrittenRecord {
  di: number;
  ri: number;
  mode: string;
  record: AnyRec;
  createOnly: Set<string>;
  comparable: ComparableFields;
  env: unknown;
  locale: unknown;
}

/**
 * Every seed record that repeats the key of an earlier record of its dataset,
 * and every record whose key an earlier writing dataset of the same object
 * writes with a different value for a column both name.
 */
export function validateSeedRepeatedKeys(stack: AnyRec): SeedRepeatedKeyFinding[] {
  const findings: SeedRepeatedKeyFinding[] = [];
  if (!isRec(stack) || !Array.isArray(stack.data)) return findings;
  /** [#41986] Object, sorted key fields and key value → the records writing datasets wrote under it. */
  const writtenByKey = new Map<string, WrittenRecord[]>();
  const judgedAcross = judgedAcrossDatasets(stack);

  stack.data.forEach((dataset: unknown, di: number) => {
    if (!isRec(dataset) || typeof dataset.object !== 'string') return;
    const object = dataset.object;
    // `ignore` (the parse's default when the dataset names no mode) never writes a matched row.
    if (dataset.mode !== 'upsert' && dataset.mode !== 'update') return;
    const fields = keyFieldsOf(dataset);
    if (!fields) return;
    const keyLabel = fields.join('+');
    const firstIndexByKey = new Map<string, number>();

    const createOnly = createOnlyColumnsOf(dataset);
    const comparable = comparableFieldsOf(stack, object);
    const across = judgedAcross(di);
    const env = dataset.env ?? ALL_ENVS;

    recordsOf(dataset.records).forEach((record, ri) => {
      const key = literalKeyOf(record, fields);
      if (key === undefined) return;
      const first = firstIndexByKey.get(key);
      if (first === undefined) {
        firstIndexByKey.set(key, ri);
        if (!across) return;
        const clash = crossDatasetClash(writtenByKey, object, fields, {
          di, ri, mode: dataset.mode as string, record, createOnly, comparable, env, locale: dataset.locale,
        });
        if (clash) findings.push(clash);
        return;
      }
      const values = fields.map((field) => `${field} = ${JSON.stringify(record[field])}`).join(', ');
      findings.push({
        severity: 'error',
        rule: SEED_RECORD_KEY_REPEATED,
        where: `seed "${object}" · records[${ri}]`,
        path: `data[${di}].records[${ri}].${fields[0]}`,
        message:
          `seed record ${ri} repeats the externalId '${keyLabel}' key of record ${first} (${values}). The seed ` +
          `load keeps record ${first} and refuses this one: an '${dataset.mode}' dataset holds one record per key, ` +
          'and two records of one key would rewrite the one row the key finds on every load' +
          (dataset.mode === 'upsert' ? ', after the first load inserted both as two rows.' : '.'),
        hint:
          `Remove one of records ${first} and ${ri}, or give record ${ri} a key value of its own. When the records ` +
          `are meant to be different rows, key the dataset on a field (or a list of fields) whose values differ.`,
      });
    });
  });

  findings.push(...crossPackageClashes(stack));
  return findings;
}

/** Whether `stack` is one package's run of the per-package pass (`packageBodyAsStack`). */
function isOnePackageRun(stack: AnyRec, bodies: readonly AnyRec[]): boolean {
  return isRec(stack.manifest) && sameDatasets(stack.manifest.data, stack.data)
    && bodies.some((body) => sameDatasets(body.data, stack.data));
}

/**
 * [#42086] The key a union stack carries its bodies' load order under (ids in
 * dependency order), set by the cli's union fold (`@objectstack/cli`
 * `stack-collections.ts`). Read only here.
 */
const PACKAGE_LOAD_ORDER = Symbol.for('objectstack.stack.package-load-order');

interface PackageWrittenRecord extends WrittenRecord {
  /** The body's position in `packages[]`, and how a finding names it. */
  pi: number;
  label: string;
}

/**
 * [#39769] What two packages can do about a clash, in the words of the load's
 * refusal (`crossSourceRemedy`, `@objectstack/metadata-protocol`). A masked
 * column both set is refused without comparing the values, so giving it the
 * same value is offered for the plain columns alone.
 */
function crossPackageRemedy(columns: readonly string[], masked: ComparableFields): string {
  const plain = columns.filter((column) => !masked.has(column));
  if (plain.length === columns.length) {
    return 'Keep one value: one of the two packages stops setting the column on this record, gives it the same value, ' +
      "or makes its dataset 'ignore'.";
  }
  if (plain.length === 0) {
    return "Keep one value: one of the two packages stops setting the column on this record, or makes its dataset 'ignore'.";
  }
  const names = plain.map((column) => `'${column}'`).join(', ');
  return 'Keep one value per column: one of the two packages stops setting the column on this record, or makes its ' +
    `dataset 'ignore'. Giving both the same value settles ${names} only: a masked column is refused whatever its values.`;
}

/**
 * [#42086] The clashes between two package bodies of one composition, judged
 * by the union run once (never by a package's own run), in the load order:
 * dependency order, then `packages[]` where no dependency decides (ruling
 * 7865226946: the environment's load order decides which value stays). A record of a later body whose key an `upsert` / `update` record of
 * an earlier body writes, with a different literal for a column both name, is
 * reported naming both packages. The comparable columns are #41986's; a
 * masked column (`secret`, `password`) both packages set on the key is
 * refused without comparing the values, named by its column alone. A clash inside one body is that body's run's
 * (above); a top-level dataset no body carries is not judged against a body
 * here (the load judges it, by the order it loads them in).
 */
function crossPackageClashes(stack: AnyRec): SeedRepeatedKeyFinding[] {
  const findings: SeedRepeatedKeyFinding[] = [];
  const bodies = Array.isArray(stack.packages) ? stack.packages : [];
  const bodyList = packageBodiesOf(stack);
  if (bodyList.length < 2 || isOnePackageRun(stack, bodyList)) return findings;
  const writtenByKey = new Map<string, PackageWrittenRecord[]>();
  const idOf = (entry: unknown): string | undefined => {
    const body = isRec(entry) && isRec(entry.manifest) ? entry.manifest : undefined;
    if (!body) return undefined;
    return typeof body.id === 'string' && body.id !== ''
      ? body.id
      : isRec(body.manifest) && typeof body.manifest.id === 'string' && body.manifest.id !== '' ? body.manifest.id : undefined;
  };
  // [#42086] L2 S3: the load registers a composition's bodies in dependency
  // order (then `packages[]` order where no dependency decides). The cli's
  // union stack carries that order (`PACKAGE_LOAD_ORDER`); without it, the
  // array's order is read.
  const loadOrder = (stack as Record<symbol, unknown>)[PACKAGE_LOAD_ORDER];
  const rank = (pi: number): number => {
    if (!Array.isArray(loadOrder)) return pi;
    const at = loadOrder.indexOf(idOf(bodies[pi]));
    return at < 0 ? loadOrder.length + pi : at;
  };
  const order = bodies.map((_: unknown, pi: number) => pi).sort((a: number, b: number) => rank(a) - rank(b) || a - b);
  order.forEach((pi: number) => {
    const entry = bodies[pi];
    const body = isRec(entry) && isRec(entry.manifest) ? entry.manifest : undefined;
    if (!body || !Array.isArray(body.data)) return;
    const id = idOf(entry);
    const label = id !== undefined ? `package '${id}'` : `packages[${pi}]`;
    body.data.forEach((dataset: unknown, di: number) => {
      if (!isRec(dataset) || typeof dataset.object !== 'string') return;
      if (dataset.mode !== 'upsert' && dataset.mode !== 'update') return;
      const fields = keyFieldsOf(dataset);
      if (!fields) return;
      const object = dataset.object;
      const createOnly = createOnlyColumnsOf(dataset);
      const comparable = comparableFieldsOf(stack, object);
      const masked = maskedFieldsOf(stack, object);
      const sorted = [...fields].sort();
      recordsOf(dataset.records).forEach((record, ri) => {
        const key = literalKeyOf(record, sorted);
        if (key === undefined) return;
        const slot = JSON.stringify([object, sorted, key]);
        const later: PackageWrittenRecord = {
          pi, label, di, ri, mode: dataset.mode as string, record, createOnly, comparable,
          env: dataset.env ?? ALL_ENVS, locale: dataset.locale,
        };
        const earlier = writtenByKey.get(slot) ?? [];
        let refused = false;
        for (const first of earlier) {
          if (first.pi === pi) continue;
          if (scopesApart(first.env, later.env) || scopesApart(first.locale, later.locale)) continue;
          const columns = Object.keys(record).filter((column) =>
            !fields.includes(column)
            && (comparable.has(column) || masked.has(column))
            && !first.createOnly.has(column) && !createOnly.has(column)
            && Object.prototype.hasOwnProperty.call(first.record, column)
            // [#42086] Ruling 7868097295: a masked column both packages set is refused without comparing.
            && (masked.has(column) || literalsDiffer(first.record[column], record[column], comparable.get(column) === true)));
          if (columns.length === 0) continue;
          const values = fields.map((field) => `${field} = ${JSON.stringify(record[field])}`).join(', ');
          const clashes = columns
            .map((column) => masked.has(column)
              ? `'${column}' (a masked column both packages set: not compared, no value shown)`
              // Across two packages only this record's value is printed, as at the load.
              : `'${column}' (${JSON.stringify(record[column])} here, another value there)`)
            .join(', ');
          const there = `${first.label} data[${first.di}].records[${first.ri}] (a '${first.mode}' dataset)`;
          findings.push({
            severity: 'error',
            rule: SEED_RECORD_KEY_REPEATED,
            where: `seed "${object}" · ${label} data[${di}].records[${ri}]`,
            path: `packages[${pi}].manifest.data[${di}].records[${ri}].${columns[0]}`,
            message:
              `seed record ${ri} of ${label} data[${di}] (a '${dataset.mode}' dataset of "${object}") has the ` +
              `externalId '${fields.join('+')}' key (${values}) of ${there}, and the two set ${clashes}. Two ` +
              'packages\' seed data write the row that key finds, so every load would write it twice, once with ' +
              `each value. The seed load keeps the value of ${first.label}, which stands earlier in the load ` +
              'order (dependency order, then packages[]), and refuses this record, naming both packages.',
            hint:
              `${crossPackageRemedy(columns, masked)} Which value the load keeps follows the load order: a package ` +
              'loads after the packages it depends on, and reordering packages[] changes it only where neither ' +
              'depends on the other.',
          });
          refused = true;
          break;
        }
        // A refused record holds no key, as at the load.
        if (refused) return;
        earlier.push(later);
        writtenByKey.set(slot, earlier);
      });
    });
  });
  return findings;
}

/**
 * [#41986] Judge one record of a writing dataset against the records earlier
 * writing datasets of the same object wrote under the same key: a finding for
 * the first that sets a column both name to a different literal, or `undefined`
 * after recording this one.
 */
function crossDatasetClash(
  writtenByKey: Map<string, WrittenRecord[]>,
  object: string,
  fields: readonly string[],
  later: WrittenRecord,
): SeedRepeatedKeyFinding | undefined {
  // The key of the sorted fields, so `['a', 'b']` and `['b', 'a']` are one key.
  const sorted = [...fields].sort();
  const slot = JSON.stringify([object, sorted, literalKeyOf(later.record, sorted)]);
  const earlier = writtenByKey.get(slot) ?? [];
  for (const first of earlier) {
    if (first.di === later.di) continue;
    if (scopesApart(first.env, later.env) || scopesApart(first.locale, later.locale)) continue;
    const columns = Object.keys(later.record).filter((column) =>
      !fields.includes(column)
      && later.comparable.has(column)
      && !first.createOnly.has(column) && !later.createOnly.has(column)
      && Object.prototype.hasOwnProperty.call(first.record, column)
      && literalsDiffer(first.record[column], later.record[column], later.comparable.get(column) === true));
    if (columns.length === 0) continue;
    const values = fields.map((field) => `${field} = ${JSON.stringify(later.record[field])}`).join(', ');
    const clashes = columns
      .map((column) =>
        `'${column}' (${JSON.stringify(later.record[column])} here, ${JSON.stringify(first.record[column])} there)`)
      .join(', ');
    const there = `data[${first.di}].records[${first.ri}] (a '${first.mode}' dataset)`;
    return {
      severity: 'error',
      rule: SEED_RECORD_KEY_REPEATED,
      where: `seed "${object}" · data[${later.di}].records[${later.ri}]`,
      path: `data[${later.di}].records[${later.ri}].${columns[0]}`,
      message:
        `seed record ${later.ri} of data[${later.di}] (a '${later.mode}' dataset of "${object}") has the ` +
        `externalId '${fields.join('+')}' key (${values}) of ${there}, and the two set ${clashes}. Both datasets ` +
        'write the row their key finds, so every load would write that row twice, once with each value, and no ' +
        `replay would leave it alone. The seed load keeps ${there} and refuses this record when both load together.`,
      hint:
        'Keep one value: set the column in one of the two records only, give both the same value, or make one ' +
        "of the two datasets 'ignore'. When the records are meant to be different rows, give them different key values.",
    };
  }
  earlier.push(later);
  writtenByKey.set(slot, earlier);
  return undefined;
}
