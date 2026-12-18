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
 */

import { recordsOf } from './object-graph.js';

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

/** Every seed record that repeats the key of an earlier record of its dataset. */
export function validateSeedRepeatedKeys(stack: AnyRec): SeedRepeatedKeyFinding[] {
  const findings: SeedRepeatedKeyFinding[] = [];
  if (!isRec(stack) || !Array.isArray(stack.data)) return findings;

  stack.data.forEach((dataset: unknown, di: number) => {
    if (!isRec(dataset) || typeof dataset.object !== 'string') return;
    const object = dataset.object;
    // `ignore` (the parse's default when the dataset names no mode) never writes a matched row.
    if (dataset.mode !== 'upsert' && dataset.mode !== 'update') return;
    const fields = keyFieldsOf(dataset);
    if (!fields) return;
    const keyLabel = fields.join('+');
    const firstIndexByKey = new Map<string, number>();

    recordsOf(dataset.records).forEach((record, ri) => {
      const key = literalKeyOf(record, fields);
      if (key === undefined) return;
      const first = firstIndexByKey.get(key);
      if (first === undefined) {
        firstIndexByKey.set(key, ri);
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
