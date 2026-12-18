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
 * value, and never settled. The rule judges the datasets of one stack (one
 * package) against each other and refuses the later record of that shape only,
 * as the load (`crossDatasetSeedKeyRefusal`) does for the datasets of one
 * package in one load; neither judges two packages against each other. Left
 * alone, because they settle: the same key with columns the two records do not
 * share, equal values, and any pair with an `ignore` dataset. Two datasets
 * whose `env` lists share no environment, or whose `locale` lists share no
 * tag, are not compared (the load leaves them alone too).
 *
 * No stricter than the load: a column is compared only where the stack
 * declares the object and the field, the field is one the load compares by
 * value, and both values are literals of one type (`null` and `''` are one
 * blank), compared as the load compares them. So nothing is compared on an
 * object this stack does not declare, nor on `id`, a reference field, a
 * roll-up (`summary`), a field the read path masks (`secret`, `password`), a
 * `date` / `datetime` / `time` field (the load compares those in stored form,
 * where two spellings are one value), or a column either dataset writes on
 * create only (`columns.<name>.applyOn: 'create'`). A masked field's value is
 * therefore never printed. An expression, a file reference, a list or an object
 * on either side is not compared. The key is the sorted key fields' values, so
 * a composite key in any field order is one key. The runtime door judges one
 * `seed` item, so it sees no second dataset: there the load is the judge.
 */

import { isMaskedOnReadFieldType } from '@objectstack/spec/data';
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

/** Whether two authored values are different literals (`false` when equal or not comparable). */
function literalsDiffer(first: unknown, later: unknown): boolean {
  if (!isLiteral(first) || !isLiteral(later)) return false;
  const firstBlank = first === null || first === '';
  const laterBlank = later === null || later === '';
  if (firstBlank || laterBlank) return firstBlank !== laterBlank;
  if (typeof first !== typeof later) return false;
  return first !== later;
}

/** Field types the load does not compare by authored value (stored form, roll-up). */
const UNCOMPARED_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'time', 'summary']);

/**
 * [#41986] The fields of `object` a cross-dataset clash may be judged on: the
 * fields the stack declares on it that the load compares by value. Empty for
 * an object the stack does not declare.
 */
function comparableFieldsOf(stack: AnyRec, object: string): ReadonlySet<string> {
  const fields = new Set<string>();
  const declared = recordsOf(stack.objects).find((o) => o.name === object);
  if (!declared || !isRec(declared.fields)) return fields;
  for (const [name, field] of Object.entries(declared.fields)) {
    if (name === 'id' || !isRec(field) || typeof field.type !== 'string') continue;
    if (UNCOMPARED_FIELD_TYPES.has(field.type) || RELATIONSHIP_FIELD_TYPES.has(field.type)) continue;
    if (isMaskedOnReadFieldType(field.type, declared.managedBy)) continue;
    fields.add(name);
  }
  return fields;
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
  comparable: ReadonlySet<string>;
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
    const env = dataset.env ?? ALL_ENVS;

    recordsOf(dataset.records).forEach((record, ri) => {
      const key = literalKeyOf(record, fields);
      if (key === undefined) return;
      const first = firstIndexByKey.get(key);
      if (first === undefined) {
        firstIndexByKey.set(key, ri);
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
      && literalsDiffer(first.record[column], later.record[column]));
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
