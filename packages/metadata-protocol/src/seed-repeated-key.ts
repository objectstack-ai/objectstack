// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41938] A seed record that repeats the key of an earlier record of the
 * same dataset.
 *
 * ## Why
 *
 * A load reads the rows the dataset's object already holds ONCE, before its
 * first record, and matches each record against that read by the dataset's
 * `externalId`. Under `upsert`, two records of one dataset that share a key
 * value therefore both missed on the first load and both were inserted: two
 * rows for one key, with a success receipt. Every later load (and every
 * `update` load) found the one row the key read keeps and wrote both records
 * over it in turn, so the row's values flipped between the two records and
 * every replay wrote (the churn the no-op replay skip exists to prevent).
 *
 * In those two modes the load now keeps the first record of a key and
 * refuses each later record that repeats it, before anything of it is
 * written: the load result carries one error per refused record naming the
 * object, both record indexes, the key and its value, and the boot log says it
 * once per dataset. Every other record still loads. The key is read as the
 * blank-key refusal reads it: as authored, after expressions resolve and
 * before references do.
 *
 * `ignore` (the default mode) is left as it was: it never writes a row it
 * matched, so two records with one key land as two rows on the first load and
 * every replay leaves both alone. Whether that should be refused too is a
 * product question this refusal does not answer.
 *
 * The author-time rule `seed-record-key-repeated` (`@objectstack/lint`) asks
 * the same question of the literal values at the publish door and in
 * `os validate`; this refusal is the load's own, for a seed stored before that
 * rule or written with an expression in its key.
 */

import type { ReferenceResolutionError } from '@objectstack/spec/data';

/** The parse's default `externalId` (`SeedSchema`), also the loader's fallback. */
const DEFAULT_EXTERNAL_ID_FIELD = 'name';

/**
 * The first record index each key of one dataset was taken by. `claim`
 * answers `undefined` for a key no earlier record took (and records it), or
 * the index of the record that took it first.
 */
export class SeedDatasetKeys {
  private readonly firstIndexByKey = new Map<string, number>();

  claim(key: string, recordIndex: number): number | undefined {
    const first = this.firstIndexByKey.get(key);
    if (first !== undefined) return first;
    this.firstIndexByKey.set(key, recordIndex);
    return undefined;
  }
}

/**
 * The refusal of seed record `recordIndex` of an `upsert` or `update`
 * dataset, which repeats the key record `firstIndex` of the same dataset
 * already took. Reported in the load result; the record is not written.
 */
export function repeatedSeedKeyRefusal(
  objectName: string,
  recordIndex: number,
  firstIndex: number,
  externalId: string | string[],
  record: Record<string, unknown>,
  mode: 'upsert' | 'update',
): ReferenceResolutionError {
  const fields = Array.isArray(externalId) ? externalId : [externalId];
  const defaultKey = fields.length === 1 && fields[0] === DEFAULT_EXTERNAL_ID_FIELD;
  const keyLabel = `externalId '${fields.join('+')}'${defaultKey ? ' (also the key a dataset gets when it names none)' : ''}`;
  const values = fields.map((field) => `${field} = ${JSON.stringify(record[field])}`).join(', ');
  return {
    sourceObject: objectName,
    field: fields.join(', '),
    targetObject: objectName,
    targetField: '(externalId)',
    attemptedValue: fields.length === 1 ? record[fields[0]] : fields.map((field) => record[field]),
    recordIndex,
    message:
      `Seed record #${recordIndex} of '${objectName}' was NOT loaded: it is keyed on ${keyLabel} and repeats the ` +
      `key of record #${firstIndex} (${values}). An '${mode}' dataset holds one record per key: loaded together, ` +
      (mode === 'upsert'
        ? 'both records would be inserted as two rows on the first load, and every load after it would write both '
        : 'every load would write both ') +
      `over the one row the key finds. Record #${firstIndex} loads. Remove one of the two records, or give record ` +
      `#${recordIndex} a key value of its own.`,
  };
}
