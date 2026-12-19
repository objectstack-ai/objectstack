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
 * Across packages (#42086, ruling 7865226946 reading 7859461694 on #41986).
 * Two datasets of different sources (two `_packageId`s, the ADR-0010 envelope
 * registration stamps on a seed item; or a stamped and an unstamped one) are
 * judged too, and so is a dataset of a source AHEAD of this load: the loader
 * is handed the writing datasets the running environment loads before this
 * load's own (`ahead`, {@link seedDatasetsAhead}): on the shared
 * `seed-datasets` list, the configured apps in their order, then the installed
 * packages in the order they merged (at a restart, the order the boot
 * registers them in). A boot seeds one app per load, an install one package
 * and a publish one package's items, so only that list puts the other package
 * beside this load's. Which value stays follows that order, not the time a
 * row was first written: after a restart or a configuration reorder that puts
 * the two the other way round, the other package's value is the one kept, the
 * row is written once with it, and it stays. A clash between two packages
 * names both. A column the read path masks (`secret`, `password`) is compared
 * between two packages by the authored literals (no stored value is read) and
 * named by its column only, never by a value; inside one package it is left
 * as #41986 left it (see below).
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
 * read path masks (`secret`, `password`) between two datasets of one source,
 * a reference column and a pointer
 * column (a `text` field with `referenceVia`; the load resolves a natural key and an
 * id to one row), and a column either dataset writes on create only
 * (`columns.<name>.applyOn: 'create'`). The refusal names only compared
 * columns, and a masked column by its name alone, so a masked column's value
 * is never printed. Never compared is not settled: two datasets that name two
 * different targets in one reference column or one pointer column, or two
 * datasets of ONE source that set a masked column to two values (or one of
 * them blanks it), still rewrite the row on every load, and are not refused.
 *
 * A record holds its key only once the load knows it wrote or matched its row:
 * a record dropped further down (an unresolvable reference, a write that
 * throws) or an `update` record that found no row holds nothing, and a later
 * record of the key is judged as if it were not there. A dry run reads no
 * rows, so there an earlier `update` record never holds its key, and such a
 * pair is reported by the real load alone. A record of a source ahead of this
 * load holds its key only where its value landed: the row its key finds, in
 * the rows this load read (its organization's), holds that record's values.
 * An `update` ahead that found no row, a source ahead that never seeded this
 * organization, or a row holding another value holds nothing; a dry run reads
 * no rows, so there no record ahead holds its key. The sources ahead are also
 * judged among themselves, in list order, as one load of them would judge
 * them: a record refused there holds no key ({@link SeedLoadKeys.check}).
 * Only literal keys are read (an expression key is that source's load's to
 * judge).
 */

/** One later record's clash with an earlier writing record of the same key. */
export interface SeedCrossDatasetConflict {
  /** The earlier record: its dataset's position in this load, its mode and index. */
  readonly firstDataset: number;
  readonly firstMode: string;
  readonly firstIndex: number;
  /** [#42086] The earlier record's source (`_packageId`), `undefined` when unstamped. */
  readonly firstSource: string | undefined;
  /** [#42086] The earlier record is of a source ahead of this load, not of this load. */
  readonly firstAhead: boolean;
  /** [#42086] The two records are of two sources (two packages, or a package and an unstamped dataset). */
  readonly crossSource: boolean;
  /** Every compared column the two records set to values that do not settle, in the later record's order. */
  readonly columns: ReadonlyArray<SeedClashColumn>;
}

/** One column of a clash; a masked column carries no value anyone may print. */
export interface SeedClashColumn {
  readonly column: string;
  readonly firstValue: unknown;
  readonly laterValue: unknown;
  /** [#42086] The read path masks the column: name it, never print either value. */
  readonly masked: boolean;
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
  /** [#42086] Columns the read path masks: compared between two sources only, and never printed. */
  readonly masked: ReadonlySet<string>;
  /** [#42086] The record is of a source ahead of this load ({@link seedDatasetsAhead}), not of this load. */
  readonly ahead?: boolean;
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
/**
 * The compared columns of `claim` that would not settle on `first`'s value:
 * neither side leaves the column uncompared, both name it with comparable
 * literals, and the values differ. A masked column (`masked`, or either
 * claim's own set) is compared only between two sources.
 */
function clashingColumns(
  first: SeedWriteClaim,
  claim: SeedWriteClaim,
  crossSource: boolean,
  masked: ReadonlySet<string>,
  differs: SeedColumnValuesDiffer,
): SeedClashColumn[] {
  if (seedScopesApart(first.env, claim.env) || seedScopesApart(first.locale, claim.locale)) return [];
  const columns: SeedClashColumn[] = [];
  for (const column of Object.keys(claim.authored)) {
    if (first.uncompared.has(column) || claim.uncompared.has(column)) continue;
    const isMasked = masked.has(column) || first.masked.has(column) || claim.masked.has(column);
    if (isMasked && !crossSource) continue;
    if (!Object.prototype.hasOwnProperty.call(first.authored, column)) continue;
    const firstValue = first.authored[column];
    const laterValue = claim.authored[column];
    if (!seedLiteralsComparable(firstValue, laterValue)) continue;
    if (differs(column, firstValue, laterValue)) columns.push({ column, firstValue, laterValue, masked: isMasked });
  }
  return columns;
}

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

  check(
    slot: string,
    claim: SeedWriteClaim,
    differs: SeedColumnValuesDiffer,
    landed: (ahead: SeedWriteClaim) => boolean = () => true,
  ): SeedCrossDatasetConflict | undefined {
    for (const first of this.liveClaims(slot, claim.masked, differs, landed)) {
      if (first.dataset === claim.dataset) continue;
      // [#42086] Two sources are judged too; the earlier in load order stays.
      const crossSource = first.ahead === true || first.source !== claim.source;
      const columns = clashingColumns(first, claim, crossSource, claim.masked, differs);
      if (columns.length > 0) {
        return {
          firstDataset: first.dataset, firstMode: first.mode, firstIndex: first.recordIndex,
          firstSource: first.source, firstAhead: first.ahead === true, crossSource, columns,
        };
      }
    }
    return undefined;
  }

  /**
   * [#42086] The claims of `slot` a record of this load is judged against.
   * This load's own claims are recorded only once their record wrote or
   * matched its row, so each is live. The claims of the sources ahead are
   * judged among themselves first, in list order, as one load of them would
   * judge them: a record refused there (another source ahead of it, or an
   * earlier dataset of its own source, gives the key another value) holds no
   * key. And a record ahead holds its key only where its value landed:
   * `landed` answers whether the row its key finds, in the rows this load
   * read (its organization's), holds that record's values. An `update` ahead
   * that found no row, a source ahead that never seeded this organization, or
   * a row still holding another value holds nothing, so the later record is
   * judged as the replay judges it. `masked` is the object's masked set (the
   * slot names one object), so a masked column is compared between two
   * sources only, as in a load.
   */
  private liveClaims(
    slot: string,
    masked: ReadonlySet<string>,
    differs: SeedColumnValuesDiffer,
    landed: (ahead: SeedWriteClaim) => boolean,
  ): SeedWriteClaim[] {
    const live: SeedWriteClaim[] = [];
    for (const candidate of this.claimsBySlot.get(slot) ?? []) {
      if (candidate.ahead === true) {
        if (!landed(candidate)) continue;
        const refused = live.some((first) => first.dataset !== candidate.dataset
          && clashingColumns(first, candidate, first.source !== candidate.source, masked, differs).length > 0);
        if (refused) continue;
      }
      live.push(candidate);
    }
    return live;
  }

  record(slot: string, claim: SeedWriteClaim): void {
    const claims = this.claimsBySlot.get(slot) ?? [];
    claims.push(claim);
    this.claimsBySlot.set(slot, claims);
  }
}

/** [#42086] How a refusal names a source: its package id, or that it carries none. */
function sourceLabel(source: string | undefined): string {
  return source === undefined ? 'a dataset no package is stamped on' : `package '${source}'`;
}

/**
 * The refusal of seed record `recordIndex` of the dataset at position
 * `dataset` (an `upsert` or `update` dataset of `objectName`), whose key an
 * earlier writing dataset of the same object already wrote, in this load or
 * in a source ahead of it, with a value for a column both name that would not
 * settle. Reported in the load result; the record is not written. Only
 * compared columns are named, and a masked one by its name alone, so a masked
 * column's value never reaches the text or `attemptedValue`. Two sources are
 * named both (#42086), and then only this load's value is printed: the other
 * source is named by its package, record and column, never its values.
 */
export function crossDatasetSeedKeyRefusal(
  objectName: string,
  dataset: number,
  mode: string,
  recordIndex: number,
  externalId: string | string[],
  record: Record<string, unknown>,
  conflict: SeedCrossDatasetConflict,
  source?: string,
): ReferenceResolutionError {
  const fields = Array.isArray(externalId) ? externalId : [externalId];
  const values = fields.map((field) => `${field} = ${JSON.stringify(record[field])}`).join(', ');
  const clashes = conflict.columns
    .map(({ column, firstValue, laterValue, masked }) => masked
      ? `'${column}' (a masked column: two different values, not shown)`
      : conflict.crossSource
        // [#42086] Across two sources only this load's value is printed: the
        // other package's values are not this load's to show.
        ? `'${column}' (${JSON.stringify(laterValue)} here, another value there)`
        : `'${column}' (${JSON.stringify(laterValue)} here, ${JSON.stringify(firstValue)} there)`)
    .join(', ');
  const firstColumn = conflict.columns[0];
  const shared = {
    sourceObject: objectName,
    field: firstColumn.column,
    targetObject: objectName,
    targetField: '(externalId)',
    attemptedValue: firstColumn.masked ? undefined : firstColumn.laterValue,
    recordIndex,
  };
  if (!conflict.crossSource) {
    const first = `record #${conflict.firstIndex} of '${objectName}' data[${conflict.firstDataset}] ('${conflict.firstMode}')`;
    return {
      ...shared,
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
  const here = sourceLabel(source);
  const there = sourceLabel(conflict.firstSource);
  const first = conflict.firstAhead
    ? `record #${conflict.firstIndex} of a '${conflict.firstMode}' dataset of '${objectName}' in ${there}, which ` +
      `this environment loads ahead of this load`
    : `record #${conflict.firstIndex} of '${objectName}' data[${conflict.firstDataset}] ('${conflict.firstMode}') ` +
      `of ${there}, ahead of this one in this load`;
  return {
    ...shared,
    message:
      `Seed record #${recordIndex} of '${objectName}' data[${dataset}] ('${mode}') of ${here} was NOT loaded: its ` +
      `key externalId '${fields.join('+')}' (${values}) is also the key of ${first}, and the two set ${clashes}. ` +
      `Two packages' seed data write the row that key finds, so every load would write it twice, once with each ` +
      `value. The value of ${there} stays: it stands earlier in this environment's load order (the configured ` +
      `apps in their order, then the installed packages), and a restart or a configuration reorder that puts the ` +
      `two the other way round keeps the other value once, then stays. Keep one value: one of the two packages ` +
      `stops setting the column on this record, gives it the same value, or makes its dataset 'ignore'. data[n] ` +
      `is the dataset's position in this load's list of datasets, counted from 0.`,
  };
}

/** The owner index `seed-datasets` keeps on the live list (`@objectstack/runtime`'s `seed-datasets.ts`). */
const SEED_DATASET_OWNERS = Symbol.for('objectstack.seed-datasets.owners');

const packageIdOf = (dataset: unknown): string | undefined => {
  const id = (dataset as { _packageId?: unknown } | null | undefined)?._packageId;
  return typeof id === 'string' && id !== '' ? id : undefined;
};

/**
 * [#42086] The datasets the running environment loads AHEAD of a load of
 * `own`, read off the shared `seed-datasets` list (`list`): the entries that
 * stand before `own`'s first entry on it, less `own`'s and less any of `own`'s
 * package. That list is the environment's load order: the configured apps in
 * their order, then the installed packages in the order they merged (an
 * upgraded package keeps its slot; at a restart, the order the boot
 * registers them in).
 *
 * `own` is found on the list by reference first (a boot, an install and a
 * replay hand the very entries they merged); else by `owner`, the id an
 * install-door merge files its entries under; else by `own`'s `_packageId` on
 * a list entry. A load whose datasets are on none (a package published from
 * Studio that never merged, a new artifact's first hot-reload seed) arrives
 * last: every entry of another source is ahead of it. A load of the whole
 * list (the per-organization replay) has nothing ahead: its own order judges.
 */
export function seedDatasetsAhead(
  list: ReadonlyArray<unknown> | undefined,
  own: ReadonlyArray<unknown>,
  owner?: string,
): unknown[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  const ownSet = new Set<unknown>(own);
  const ownPackages = new Set(own.map(packageIdOf).filter((id): id is string => id !== undefined));
  let position = list.findIndex((entry) => ownSet.has(entry));
  if (position < 0 && typeof owner === 'string' && owner !== '') {
    const index = (list as unknown as Record<symbol, unknown>)[SEED_DATASET_OWNERS];
    const owned = index instanceof Map ? (index.get(owner) as unknown[] | undefined) : undefined;
    if (Array.isArray(owned) && owned.length > 0) {
      const ownedSet = new Set<unknown>(owned);
      position = list.findIndex((entry) => ownedSet.has(entry));
    }
  }
  if (position < 0 && ownPackages.size > 0) {
    position = list.findIndex((entry) => {
      const id = packageIdOf(entry);
      return id !== undefined && ownPackages.has(id);
    });
  }
  const ahead = position < 0 ? list : list.slice(0, position);
  return ahead.filter((entry) => {
    if (ownSet.has(entry)) return false;
    const id = packageIdOf(entry);
    return id === undefined || !ownPackages.has(id);
  });
}

const isKeyLiteral = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/**
 * [#42086] The claims of the `upsert` / `update` records of datasets ahead of
 * this load (already scoped to its environment and locale), each in its key
 * slot and before any of this load's own, so a record of this load whose key
 * one of them writes with a value that does not settle is refused. Only
 * literal keys are read.
 */
export function aheadSeedClaims(
  datasets: ReadonlyArray<unknown>,
  defaultMode: string | undefined,
): Array<{ slot: string; claim: SeedWriteClaim }> {
  const claims: Array<{ slot: string; claim: SeedWriteClaim }> = [];
  datasets.forEach((raw, position) => {
    const dataset = raw as {
      object?: unknown; mode?: unknown; externalId?: unknown; records?: unknown;
      columns?: Record<string, { applyOn?: unknown } | undefined>; env?: unknown; locale?: unknown;
    } | null | undefined;
    if (!dataset || typeof dataset.object !== 'string' || !Array.isArray(dataset.records)) return;
    const mode = typeof dataset.mode === 'string' ? dataset.mode : defaultMode;
    if (mode !== 'upsert' && mode !== 'update') return;
    const externalId = typeof dataset.externalId === 'string' || Array.isArray(dataset.externalId)
      ? dataset.externalId as string | string[]
      : DEFAULT_EXTERNAL_ID_FIELD;
    const keyFields = Array.isArray(externalId) ? externalId : [externalId];
    const uncompared = new Set<string>(['id']);
    for (const [column, policy] of Object.entries(dataset.columns ?? {})) {
      if (policy?.applyOn === 'create' && !keyFields.includes(column)) uncompared.add(column);
    }
    dataset.records.forEach((record, recordIndex) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) return;
      const authored = record as Record<string, unknown>;
      if (!keyFields.every((field) => isKeyLiteral(authored[field]))) return;
      const slot = seedLoadKeySlot(dataset.object as string, externalId, authored);
      if (slot === undefined) return;
      claims.push({
        slot,
        claim: {
          // Never a position of this load: an ahead dataset is numbered below 0.
          dataset: -1 - position,
          source: packageIdOf(dataset),
          mode,
          recordIndex,
          authored,
          uncompared,
          masked: new Set<string>(),
          ahead: true,
          env: Array.isArray(dataset.env) ? dataset.env as string[] : undefined,
          locale: Array.isArray(dataset.locale) ? dataset.locale as string[] : undefined,
        },
      });
    });
  });
  return claims;
}
