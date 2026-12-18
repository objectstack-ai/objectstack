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

/*
 * [#41986] A seed record whose key another WRITING dataset of the same object
 * already writes in this load, with a different value for a column both name.
 *
 * The load reads an object's rows once per DATASET. Two `upsert` / `update`
 * datasets of one object that name one key therefore each find the row and
 * write it: when they set a column both name to different values, the row was
 * written twice on every load, once with each value, and no replay was ever a
 * no-op. The later record is refused, before anything of it is written.
 *
 * Only that shape is refused, because only that shape never settles (measured):
 * the same key with columns the two records do not share, or with equal values,
 * settles after the first load, and so does any pair with an `ignore` side (it
 * never writes a matched row). Two datasets scoped to locales that share no tag
 * are not judged: under a load that names a locale only one of them loads.
 *
 * What is compared, conservatively: the key as the per-dataset refusal reads it
 * (after expressions, before references), and each other column BOTH records
 * name, by the value as authored, only where both values are literals of one
 * type (a string, number or boolean; `null` and `''` count as one blank). A
 * column whose value is an expression, a list, an object or a file reference on
 * either side, or literals of two types, is not compared. A reference column is
 * compared by the name it is authored with, which is what the load resolves.
 * A column either dataset writes on create only (`columns.<name>.applyOn:
 * 'create'`) is not compared: no replay writes it.
 */

/** One later record's clash with an earlier writing record of the same key. */
export interface SeedCrossDatasetConflict {
  /** The earlier record: its dataset's ordinal among the object's datasets, its mode and index. */
  readonly firstDataset: number;
  readonly firstMode: string;
  readonly firstIndex: number;
  /** Every column both name with two different literal values, in the later record's order. */
  readonly columns: ReadonlyArray<{ column: string; firstValue: unknown; laterValue: unknown }>;
}

/** One record a writing dataset of the load wrote, as `SeedLoadKeys` keeps it. */
export interface SeedWriteClaim {
  readonly dataset: number;
  readonly mode: string;
  readonly recordIndex: number;
  readonly authored: Record<string, unknown>;
  readonly createOnly: ReadonlySet<string>;
  readonly locale: readonly string[] | undefined;
}

const isBlankLiteral = (value: unknown): boolean => value === null || value === '';

/**
 * Whether two authored values of one column are different literals: `true`
 * only when both are comparable and differ, `false` when equal or when either
 * cannot be compared reliably.
 */
export function seedLiteralsDiffer(first: unknown, later: unknown): boolean {
  const comparable = (value: unknown): boolean =>
    value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  if (!comparable(first) || !comparable(later)) return false;
  const firstBlank = isBlankLiteral(first);
  const laterBlank = isBlankLiteral(later);
  if (firstBlank || laterBlank) return firstBlank !== laterBlank;
  if (typeof first !== typeof later) return false;
  return first !== later;
}

/** Whether two declared locale scopes share no tag (absent = every locale). */
export function seedLocalesApart(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const tags = new Set(a.map((tag) => String(tag).toLowerCase()));
  return !b.some((tag) => tags.has(String(tag).toLowerCase()));
}

/**
 * The records the `upsert` / `update` datasets of one load write, by object,
 * key fields and key value: each dataset is counted per object as it opens,
 * and `claim` either records a record or answers the earlier record it clashes
 * with. A refused record is not recorded.
 */
export class SeedLoadKeys {
  private readonly datasetsByObject = new Map<string, number>();
  private readonly claimsByKey = new Map<string, SeedWriteClaim[]>();

  /** Counts a dataset of `objectName` and answers its ordinal among the object's datasets, from 1. */
  openDataset(objectName: string): number {
    const ordinal = (this.datasetsByObject.get(objectName) ?? 0) + 1;
    this.datasetsByObject.set(objectName, ordinal);
    return ordinal;
  }

  claim(
    objectName: string,
    externalId: string | string[],
    key: string,
    claim: SeedWriteClaim,
  ): SeedCrossDatasetConflict | undefined {
    const fields = Array.isArray(externalId) ? externalId : [externalId];
    const slot = JSON.stringify([objectName, [...fields].sort(), key]);
    const earlier = this.claimsByKey.get(slot) ?? [];
    for (const first of earlier) {
      if (first.dataset === claim.dataset) continue;
      if (seedLocalesApart(first.locale, claim.locale)) continue;
      const columns: Array<{ column: string; firstValue: unknown; laterValue: unknown }> = [];
      for (const column of Object.keys(claim.authored)) {
        if (fields.includes(column)) continue;
        if (first.createOnly.has(column) || claim.createOnly.has(column)) continue;
        if (!Object.prototype.hasOwnProperty.call(first.authored, column)) continue;
        const firstValue = first.authored[column];
        const laterValue = claim.authored[column];
        if (seedLiteralsDiffer(firstValue, laterValue)) columns.push({ column, firstValue, laterValue });
      }
      if (columns.length > 0) {
        return { firstDataset: first.dataset, firstMode: first.mode, firstIndex: first.recordIndex, columns };
      }
    }
    earlier.push(claim);
    this.claimsByKey.set(slot, earlier);
    return undefined;
  }
}

/**
 * The refusal of seed record `recordIndex` of dataset `dataset` (an `upsert` or
 * `update` dataset of `objectName`), whose key an earlier writing dataset of
 * the same object already writes in this load with a different value for a
 * column both name. Reported in the load result; the record is not written.
 */
export function crossDatasetSeedKeyRefusal(
  objectName: string,
  dataset: number,
  mode: string,
  recordIndex: number,
  externalId: string | string[],
  record: Record<string, unknown>,
  conflict: SeedCrossDatasetConflict,
): ReferenceResolutionError {
  const fields = Array.isArray(externalId) ? externalId : [externalId];
  const values = fields.map((field) => `${field} = ${JSON.stringify(record[field])}`).join(', ');
  const clashes = conflict.columns
    .map(({ column, firstValue, laterValue }) =>
      `'${column}' (${JSON.stringify(laterValue)} here, ${JSON.stringify(firstValue)} there)`)
    .join(', ');
  const first = `record #${conflict.firstIndex} of '${objectName}' dataset #${conflict.firstDataset} ('${conflict.firstMode}')`;
  return {
    sourceObject: objectName,
    field: conflict.columns[0].column,
    targetObject: objectName,
    targetField: '(externalId)',
    attemptedValue: conflict.columns[0].laterValue,
    recordIndex,
    message:
      `Seed record #${recordIndex} of '${objectName}' dataset #${dataset} ('${mode}') was NOT loaded: its key ` +
      `externalId '${fields.join('+')}' (${values}) is also the key of ${first} in this load, and the two set ` +
      `${clashes}. Both datasets write the row their key finds, so every load would write that row twice, once ` +
      `with each value, and no replay would leave it alone. The earlier ${first} loads. Keep one value: set the ` +
      `column in one of the two records only, give both the same value, or make one dataset 'ignore'. Datasets are ` +
      `counted from 1 among the datasets of '${objectName}' this load reads, in the order it reads them.`,
  };
}
