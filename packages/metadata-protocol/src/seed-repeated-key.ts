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
 * [#41986] A seed record whose key an earlier WRITING dataset of the same
 * object and the same source (package) already wrote in this load, with a
 * value for a column both name that would not settle.
 *
 * The load reads an object's rows once per DATASET. Two `upsert` / `update`
 * datasets of one object that name one key therefore each find the row and
 * write it: when they set a column both name to values the row cannot hold at
 * once, the row was written twice on every load, once with each value, and no
 * replay was ever a no-op. The later record is refused, before anything of it
 * is written.
 *
 * Only that shape is refused, because only that shape never settles
 * (measured): the same key with columns the two records do not share, or with
 * values the replay reads as one, settles after the first load, and so does any
 * pair with an `ignore` side (it never writes a matched row).
 *
 * One source at a time. Two datasets are judged against each other only when
 * they come from one source: the same `_packageId` (the ADR-0010 envelope the
 * metadata registration stamps on a seed item, in place), or neither stamped.
 * Measured through real registration (`AppPlugin` on a `LiteKernel`): two
 * single-package config apps reach the shared seed list stamped with their own
 * ids, and so do the bodies of a `composeStacks(…, { manifest: 'preserve' })`
 * artifact that carries no flattened top level, so their datasets are never
 * judged together, at boot or on the per-organization replay. The additive
 * shape (top-level `data` beside `packages[]`, which `'preserve'` emits
 * whenever an input has no manifest or the bodies do not reproduce the
 * flattened half) seeds from the top-level copies. Booted from its built
 * artifact those copies are separate objects registration leaves unstamped:
 * every package of it is one source here, and a clash between two of its
 * packages is refused. Booted from source, the copies are the very objects
 * registration stamps in place, so its packages are judged apart. A top-level
 * dataset no package body carries is unstamped at either boot. A clash
 * between two stamped packages is not refused, and that row is still written
 * twice, once with each value, on every load: no spec text says which
 * package's value wins.
 *
 * Not judged either: two datasets whose `env` lists share no environment, or
 * whose `locale` lists share no tag. Under a load that names one, only one of
 * the two loads; under a load that cannot (no `NODE_ENV`, no locale) both do,
 * and they are left alone there too, as the author-time rule leaves them.
 *
 * "Differs" is the load's own replay compare (`isNoOpReplay`), which the
 * loader hands in as `differs`: a temporal column in its stored form, a blank
 * in the form the write door stores it. So two spellings of one time, one day
 * or one instant are one value. A column is compared only where both authored
 * values are literals (a string, number or boolean, or `null`) of one type; an
 * expression, a list, an object or a file reference on either side is not
 * compared. Never compared: `id`, a roll-up (`summary`) column, a column the
 * read path masks (`secret`, `password`), a reference column and a pointer
 * column (a `text` field with `referenceVia`; the load resolves a natural key and an
 * id to one row), and a column either dataset writes on create only
 * (`columns.<name>.applyOn: 'create'`). The refusal names only compared
 * columns, so a masked column's value is never printed. Never compared is not
 * settled: two datasets that name two different targets in one reference
 * column or one pointer column, or set a masked column to two values (or one
 * of them blanks it), still rewrite the row on every load, and are not
 * refused.
 *
 * A record holds its key only once the load knows it wrote or matched its row:
 * a record dropped further down (an unresolvable reference, a write that
 * throws) or an `update` record that found no row holds nothing, and a later
 * record of the key is judged as if it were not there. A dry run reads no
 * rows, so there an earlier `update` record never holds its key, and such a
 * pair is reported by the real load alone.
 */

/** One later record's clash with an earlier writing record of the same key. */
export interface SeedCrossDatasetConflict {
  /** The earlier record: its dataset's position in this load, its mode and index. */
  readonly firstDataset: number;
  readonly firstMode: string;
  readonly firstIndex: number;
  /** Every compared column the two records set to values that do not settle, in the later record's order. */
  readonly columns: ReadonlyArray<{ column: string; firstValue: unknown; laterValue: unknown }>;
}

/** One record of a writing dataset, as `SeedLoadKeys` judges and keeps it. */
export interface SeedWriteClaim {
  /** The dataset's position in this load's list of datasets, from 0. */
  readonly dataset: number;
  /** The package the dataset came from (`_packageId`), or `undefined` when unstamped (one source). */
  readonly source: string | undefined;
  readonly mode: string;
  readonly recordIndex: number;
  readonly authored: Record<string, unknown>;
  /** Columns this dataset's records are never compared by (see the header). */
  readonly uncompared: ReadonlySet<string>;
  readonly env: readonly string[] | undefined;
  readonly locale: readonly string[] | undefined;
}

/**
 * The load's own answer to "would these two values of `column` leave the row
 * changed on a replay": `true` when they differ in the form the column stores.
 */
export type SeedColumnValuesDiffer = (column: string, first: unknown, later: unknown) => boolean;

const isSeedLiteral = (value: unknown): boolean =>
  value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/**
 * Whether two authored values of one column may be compared at all: both
 * literals, and of one type unless one is `null` (a blank).
 */
export function seedLiteralsComparable(first: unknown, later: unknown): boolean {
  if (!isSeedLiteral(first) || !isSeedLiteral(later)) return false;
  if (first === null || later === null) return true;
  return typeof first === typeof later;
}

/** Whether two declared scopes share no entry (absent = every entry; case-insensitive). */
export function seedScopesApart(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const tags = new Set(a.map((tag) => String(tag).toLowerCase()));
  return !b.some((tag) => tags.has(String(tag).toLowerCase()));
}

/**
 * The slot a record's key takes among the writing datasets of one load: the
 * object, the key fields SORTED and each one's value as text, so a composite
 * key listed in another field order is one key (as the author-time rule reads
 * it). `undefined` when a key field is blank (refused before this is asked).
 */
export function seedLoadKeySlot(
  objectName: string,
  externalId: string | string[],
  record: Record<string, unknown>,
): string | undefined {
  const fields = [...(Array.isArray(externalId) ? externalId : [externalId])].sort();
  const pairs: Array<[string, string]> = [];
  for (const field of fields) {
    const value = record[field];
    if (value === undefined || value === null || value === '') return undefined;
    pairs.push([field, String(value)]);
  }
  return JSON.stringify([objectName, pairs]);
}

/**
 * The records the `upsert` / `update` datasets of one load wrote or matched,
 * by key slot. `check` answers the earlier record a record clashes with;
 * `record` keeps a record once the load knows it wrote or matched its row.
 */
export class SeedLoadKeys {
  private readonly positionOf = new Map<unknown, number>();
  private readonly claimsBySlot = new Map<string, SeedWriteClaim[]>();

  /** `datasets` is the load's list, so each dataset is named by its position in it. */
  constructor(datasets: readonly unknown[] = []) {
    datasets.forEach((dataset, position) => {
      if (!this.positionOf.has(dataset)) this.positionOf.set(dataset, position);
    });
  }

  /** The dataset's position in the load's list, from 0 (a dataset not on it is numbered after the list). */
  datasetPosition(dataset: unknown): number {
    const known = this.positionOf.get(dataset);
    if (known !== undefined) return known;
    const position = this.positionOf.size;
    this.positionOf.set(dataset, position);
    return position;
  }

  check(slot: string, claim: SeedWriteClaim, differs: SeedColumnValuesDiffer): SeedCrossDatasetConflict | undefined {
    for (const first of this.claimsBySlot.get(slot) ?? []) {
      if (first.dataset === claim.dataset) continue;
      if (first.source !== claim.source) continue;
      if (seedScopesApart(first.env, claim.env) || seedScopesApart(first.locale, claim.locale)) continue;
      const columns: Array<{ column: string; firstValue: unknown; laterValue: unknown }> = [];
      for (const column of Object.keys(claim.authored)) {
        if (first.uncompared.has(column) || claim.uncompared.has(column)) continue;
        if (!Object.prototype.hasOwnProperty.call(first.authored, column)) continue;
        const firstValue = first.authored[column];
        const laterValue = claim.authored[column];
        if (!seedLiteralsComparable(firstValue, laterValue)) continue;
        if (differs(column, firstValue, laterValue)) columns.push({ column, firstValue, laterValue });
      }
      if (columns.length > 0) {
        return { firstDataset: first.dataset, firstMode: first.mode, firstIndex: first.recordIndex, columns };
      }
    }
    return undefined;
  }

  record(slot: string, claim: SeedWriteClaim): void {
    const claims = this.claimsBySlot.get(slot) ?? [];
    claims.push(claim);
    this.claimsBySlot.set(slot, claims);
  }
}

/**
 * The refusal of seed record `recordIndex` of the dataset at position
 * `dataset` (an `upsert` or `update` dataset of `objectName`), whose key an
 * earlier writing dataset of the same object and source already wrote in this
 * load with a value for a column both name that would not settle. Reported in
 * the load result; the record is not written. Only compared columns are named,
 * so a masked column's value never reaches the text or `attemptedValue`.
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
  const first = `record #${conflict.firstIndex} of '${objectName}' data[${conflict.firstDataset}] ('${conflict.firstMode}')`;
  return {
    sourceObject: objectName,
    field: conflict.columns[0].column,
    targetObject: objectName,
    targetField: '(externalId)',
    attemptedValue: conflict.columns[0].laterValue,
    recordIndex,
    message:
      `Seed record #${recordIndex} of '${objectName}' data[${dataset}] ('${mode}') was NOT loaded: its key ` +
      `externalId '${fields.join('+')}' (${values}) is also the key of ${first} in this load, and the two set ` +
      `${clashes}. Both datasets write the row their key finds, so every load would write that row twice, once ` +
      `with each value, and no replay would leave it alone. The earlier ${first} loads. Keep one value: set the ` +
      `column in one of the two records only, give both the same value, or make one dataset 'ignore'. data[n] is ` +
      `the dataset's position in this load's list of datasets, counted from 0: for one package's own load, its ` +
      `index in the package's \`data\`.`,
  };
}
