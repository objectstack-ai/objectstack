// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MongoDB Schema Sync
 *
 * Manages collection creation, index management, and optional
 * JSON Schema validation for ObjectStack object definitions.
 */

import type { Collection, Db, CreateIndexesOptions, Document, IndexSpecification } from 'mongodb';

import { StandardErrorCode } from '@objectstack/spec/api';
import { SystemFieldName } from '@objectstack/spec/system';

/**
 * Every BSON type a unique key part is constrained under: all of them except
 * `null` and `undefined`.
 *
 * ## Why a unique index here carries a partial filter and no `sparse` (#29278)
 *
 * The NULL rule every other driver keeps is SQL's: a row whose unique column is
 * NULL (or, in a multi-column key, a row with a NULL in ANY key part) is exempt
 * from the constraint, so two such rows never collide. `driver-sql` gets it from
 * the database's NULL-distinct UNIQUE; `driver-memory` reproduces it (see the
 * `memory-unique-constraint.ts` docblock). This driver used to build
 * `{ unique: true, sparse: true }`, and a sparse index skips only documents that
 * LACK the field — it still indexes an explicit `null`. Measured against a real
 * `mongod` (8.3.7): two documents storing `f: null` → the second refused
 * `E11000`; two documents without `f` → both admitted. So two records whose
 * optional unique field was cleared collided here and nowhere else.
 *
 * A `partialFilterExpression` that admits only these types excludes both
 * shapes — missing and `null` — and constrains every other value exactly as the
 * sparse index did (measured: two `''`, two equal strings, `1` and `1.0`, two
 * equal dates and two equal booleans are each still refused `E11000`). It is
 * spelled as a type list rather than "not null" because MongoDB refuses `$ne`
 * (and `$not`) inside a partial filter: `{ $exists: true, $ne: null }` is
 * answered `CannotCreateIndex` (code 67). It is the full non-null list rather
 * than the field's declared type so a stored value of an unexpected type is
 * still constrained, as it was under the sparse index.
 *
 * MongoDB does not allow `sparse` and `partialFilterExpression` on one index,
 * and the filter already implies what `sparse` said, so `sparse` is gone.
 */
const NON_NULL_BSON_TYPES = [
  'double', 'string', 'object', 'array', 'binData', 'objectId', 'bool', 'date',
  'regex', 'javascript', 'int', 'timestamp', 'long', 'decimal', 'minKey', 'maxKey',
] as const;

/**
 * The options of a NULL-distinct unique index over `fields` — see
 * {@link NON_NULL_BSON_TYPES}. Every listed field must hold a non-null value
 * for a document to be constrained, which is the "a NULL in ANY key part exempts
 * the row" rule of the other drivers.
 */
function nullDistinctUniqueOptions(fields: readonly string[]): Pick<CreateIndexesOptions, 'unique' | 'partialFilterExpression'> {
  const partialFilterExpression: Document = {};
  for (const f of fields) partialFilterExpression[f] = { $type: [...NON_NULL_BSON_TYPES] };
  return { unique: true, partialFilterExpression };
}

/**
 * The index ops for one NULL-distinct unique constraint: a plain READ index
 * over the same keys, then the unique index itself.
 *
 * Why the read index: the query planner uses a partial index only for a query
 * whose predicate it can prove lies inside the filter, and it cannot prove that
 * for an equality on a value. Measured on 8.3.7: `find({ f: 'x' })` is answered
 * by `EXPRESS_IXSCAN` on the old sparse unique index and by `COLLSCAN` on the
 * partial one (a single `$type: 'string'` filter too). The sparse index was the
 * one serving lookups by a unique field, so dropping it without a replacement
 * would trade a wrong refusal for a full collection scan on every such lookup.
 *
 * The read index is named `idx_<fields>` — the name a declared plain
 * `indexes[]` entry over the same columns gets — so the two converge on one
 * index. A plain index over the same keys that already exists under another name
 * (a lookup field's `idx_FIELD_lookup`) answers `IndexOptionsConflict`, which
 * the create loop skips: that index serves the reads. When an author-named
 * unique index already takes the `idx_<fields>` name, no read index is added.
 */
function nullDistinctUniqueOps(
  fields: readonly string[],
  uniqueName: string,
): Array<{ spec: IndexSpecification; options: CreateIndexesOptions }> {
  const spec: Record<string, 1> = {};
  for (const f of fields) spec[f] = 1;
  const readName = `idx_${fields.join('_')}`;
  const ops: Array<{ spec: IndexSpecification; options: CreateIndexesOptions }> = [];
  if (readName !== uniqueName) ops.push({ spec: spec as IndexSpecification, options: { name: readName } });
  ops.push({ spec: spec as IndexSpecification, options: { ...nullDistinctUniqueOptions(fields), name: uniqueName } });
  return ops;
}

/** The platform's column that names a record's company (ADR-0117). */
const COMPANY_KEY_COLUMN: string = SystemFieldName.OWNING_COMPANY_ID;

/** One `unique: 'company'` declaration, as the collection carries it. */
interface CompanyUnique {
  name: string;
  /** The author's columns. */
  listed: string[];
  /** The index key: {@link listed} with the company part, first unless the author placed it. */
  key: string[];
  /** The author's own index name: it cannot be rebuilt beside itself. */
  named: boolean;
}

/**
 * The company-scoped uniques of an object (ADR-0120 D1, the note of
 * 2026-12-27): one holder per company the record names, on a field
 * (`unique: 'company'`) and on a declared index.
 *
 * The organization is no key part, as nowhere in this driver: it serves one
 * organization (#3724). The company is, and it is the one part whose empty value
 * does not exempt the record: it stays OUT of the partial filter, and MongoDB
 * indexes a missing field and an explicit `null` as the same key value, so the
 * records without a company are one group and need no literal. Every other part
 * keeps the NULL-distinct rule ({@link nullDistinctUniqueOptions}).
 */
function companyUniquesOf(schema: ObjectDef): CompanyUnique[] {
  const out: CompanyUnique[] = [];
  const add = (listed: string[], name?: string): void => {
    const key = listed.includes(COMPANY_KEY_COLUMN) ? listed : [COMPANY_KEY_COLUMN, ...listed];
    out.push({ name: name ?? `idx_${key.join('_')}_unique`, listed, key, named: name !== undefined });
  };
  for (const [name, field] of Object.entries(schema.fields ?? {})) {
    if (field?.unique === 'company') add([name]);
  }
  for (const idx of schema.indexes ?? []) {
    if (idx?.unique !== 'company') continue;
    const listed = (idx.fields ?? []).filter((f) => typeof f === 'string' && f.length > 0);
    if (listed.length > 0) add(listed, typeof idx.name === 'string' && idx.name.trim() ? idx.name : undefined);
  }
  return out;
}

/** Every refused build leaves the older index alone, and its line says so. */
const KEPT = 'Until then an index that an earlier scope of this declaration built stays in place and goes on refusing what it refused.';

/** The unique index of one company-scoped declaration. */
function companyUniqueOp(u: CompanyUnique): { spec: IndexSpecification; options: CreateIndexesOptions } {
  const spec: Record<string, 1> = {};
  for (const f of u.key) spec[f] = 1;
  const others = u.key.filter((f) => f !== COMPANY_KEY_COLUMN);
  const options: CreateIndexesOptions = others.length > 0 ? nullDistinctUniqueOptions(others) : { unique: true };
  return { spec: spec as IndexSpecification, options: { ...options, name: u.name } };
}

/**
 * Is `existing` a unique index this driver built for `u`? Its key and its
 * filter are compared, so an index of the same name with the company in the
 * filter (an earlier scope over the same listed columns) is not taken for it.
 */
function isCompanyUniqueBuilt(existing: Document | undefined, u: CompanyUnique): boolean {
  if (!existing || existing.unique !== true || existing.sparse === true || !sameKey(existing, u.key)) return false;
  const others = u.key.filter((f) => f !== COMPANY_KEY_COLUMN);
  return others.length === 0
    ? existing.partialFilterExpression === undefined
    : isNullDistinctFilter(existing.partialFilterExpression, others);
}

/**
 * Build the company-scoped uniques and retire what an earlier scope of the same
 * declaration built.
 *
 * This driver has no plan and apply step, so a changed scope is carried here, at
 * the sync, new index first:
 *
 *  - `true`, `'organization'` or `'global'` to `'company'` is a relaxation. Once
 *    the company index is confirmed present, the driver's own unique over the
 *    listed columns is dropped, with one `warn` line, also where the same edit
 *    gave the index a name. Until then it stays and refuses what the old scope
 *    refused. One that carries a name an author gave is not dropped: a `warn`
 *    line at every sync says that it still refuses, and what to run.
 *  - The way back builds the wider unique in the ordinary create loop. Existing
 *    records of two companies that share a value make the server refuse it
 *    (`E11000`), and the sync throws, as for any declared unique. Once it
 *    stands, {@link retireCompanyUniques} drops the company index.
 *  - An index whose name stays the same (the author named it, or the author
 *    lists the company column) cannot be built beside the old one. It is not
 *    dropped first: that would leave the rule unenforced while the new index is
 *    built, or for good when existing records violate it. The old index stays,
 *    and an `error` line says which scope is in force and what to run: here on
 *    the way in, {@link reportCompanyIndexInTheWay} on the way back.
 *
 * Nothing is passed over in silence, and nothing here stops the sync: a unique
 * that could not be built is said at `error` as not enforced, with its cause.
 */
async function syncCompanyUniques(
  collection: Collection,
  collectionName: string,
  schema: ObjectDef,
  uniques: readonly CompanyUnique[],
  wanted: ReadonlySet<string>,
  logger: SchemaSyncLogger,
): Promise<void> {
  if (uniques.length === 0) return;
  const report = (u: CompanyUnique, why: string, error?: any): void => {
    const meta = { collection: collectionName, index: u.name, key: u.key, code: error?.code, error: error ? String(error?.message ?? error) : undefined };
    const message = `[driver-mongodb] ${collectionName}: the unique-per-company index '${u.name}' on (${u.key.join(', ')}) was NOT built, ` +
      `so one holder per company is NOT enforced. ${why}`;
    if (logger.error) logger.error(message, meta);
    else logger.warn(message, meta);
  };
  for (const u of uniques) {
    if (!schema.fields || !Object.prototype.hasOwnProperty.call(schema.fields, COMPANY_KEY_COLUMN)) {
      report(u, `The object has no '${COMPANY_KEY_COLUMN}' column: the platform writes a company only on records with a user owner. ` +
        `Declare the unique 'organization' or 'global' instead.`);
      continue;
    }
    const { spec, options } = companyUniqueOp(u);
    try {
      await collection.createIndex(spec, options);
    } catch (error: any) {
      const pipeline = [
        ...(options.partialFilterExpression ? [{ $match: options.partialFilterExpression }] : []),
        { $group: { _id: Object.fromEntries(u.key.map((f) => [f, { $ifNull: ['$' + f, null] }])), documents: { $sum: 1 } } },
        { $match: { documents: { $gt: 1 } } },
      ];
      if (error?.code === 11000) {
        report(u, 'Existing documents violate it; documents without a company count as one group. Resolve the duplicates, listed by ' +
          `db.${collectionName}.aggregate(${JSON.stringify(pipeline)}), then restart. ` + KEPT, error);
      } else if (error?.code === 85 || error?.code === 86) {
        report(u, 'An index of that name or key already stands with another definition, and it is what is enforced until it is gone. ' +
          `Inspect db.${collectionName}.getIndexes(). If it is the one an earlier scope of this declaration built, run ` +
          `db.${collectionName}.dropIndex(${JSON.stringify(u.name)}), then restart.`, error);
      } else {
        report(u, 'Fix the cause the server gave, then restart. ' + KEPT, error);
      }
    }
  }

  const byName = new Map((await collection.indexes()).map((i) => [i.name as string, i]));
  for (const u of uniques) {
    if (u.listed.includes(COMPANY_KEY_COLUMN) || !isCompanyUniqueBuilt(byName.get(u.name), u)) continue;
    const oldName = `idx_${u.listed.join('_')}_unique`;
    for (const [name, other] of byName) {
      if (name === oldName || wanted.has(name) || !isDriverBuiltUnique(other, u.listed)) continue;
      logger.warn(
        `[driver-mongodb] ${collectionName}: unique index '${name}' on (${u.listed.join(', ')}) is no longer declared and still ` +
          `refuses a value two companies share, although '${u.name}' admits it. This driver drops only an index it ` +
          `named itself: run db.${collectionName}.dropIndex(${JSON.stringify(name)}) when nothing else needs it.`,
        { collection: collectionName, index: name, key: u.listed, declared: u.name },
      );
    }
    const old = byName.get(oldName);
    if (wanted.has(oldName) || !old || !isDriverBuiltUnique(old, u.listed)) continue;
    await dropIndexIfPresent(collection, oldName);
    byName.delete(oldName);
    logger.warn(
      `[driver-mongodb] ${collectionName}: retired unique index '${oldName}' on (${u.listed.join(', ')}): the declaration now ` +
        `asks for one holder per company, and '${u.name}' on (${u.key.join(', ')}) was confirmed present first.`,
      { collection: collectionName, retired: oldName, oldKey: u.listed, newKey: u.key },
    );
  }
}

/**
 * Is the index that blocks `options.name` one an earlier `'company'` scope built
 * under the same name? Then the wider scope asked for now cannot be built beside
 * it, and the company index stays: said at `error`, with what to run. Any other
 * conflict is not answered here.
 */
async function reportCompanyIndexInTheWay(
  collection: Collection,
  collectionName: string,
  spec: IndexSpecification,
  options: CreateIndexesOptions,
  logger: SchemaSyncLogger,
): Promise<boolean> {
  const existing = (await collection.indexes()).find((i) => i.name === options.name);
  const key = Object.keys(existing?.key ?? {});
  if (!existing || !key.includes(COMPANY_KEY_COLUMN)) return false;
  if (!isCompanyUniqueBuilt(existing, { name: existing.name as string, listed: key, key, named: true })) return false;
  const message = `[driver-mongodb] ${collectionName}: unique index '${options.name}' on (${Object.keys(spec).join(', ')}) was NOT built: ` +
    `an earlier declaration's unique-per-company index on (${key.join(', ')}) holds that name and is what is enforced. ` +
    `Check for duplicates of the new key first, then run db.${collectionName}.dropIndex(${JSON.stringify(options.name)}) and restart.`;
  const meta = { collection: collectionName, index: options.name, enforcedKey: key };
  if (logger.error) logger.error(message, meta);
  else logger.warn(message, meta);
  return true;
}

/**
 * The way back: drop the company index of a declaration that asks for a wider
 * scope again, once that wider unique stands. Left in place it would refuse
 * nothing the wider one admits, but it would cost every write.
 */
async function retireCompanyUniques(
  collection: Collection,
  collectionName: string,
  schema: ObjectDef,
  wanted: ReadonlySet<string>,
  logger: SchemaSyncLogger,
): Promise<void> {
  if (!schema.fields || !Object.prototype.hasOwnProperty.call(schema.fields, COMPANY_KEY_COLUMN)) return;
  const wider: Array<{ listed: string[]; name?: string }> = Object.entries(schema.fields)
    .filter(([, f]) => f?.unique && f.unique !== 'company')
    .map(([name]) => ({ listed: [name] }));
  for (const idx of schema.indexes ?? []) {
    if (!idx?.unique || idx.unique === 'company') continue;
    const listed = (idx.fields ?? []).filter((f) => typeof f === 'string' && f.length > 0);
    if (listed.length > 0 && !listed.includes(COMPANY_KEY_COLUMN)) wider.push({ listed, name: idx.name });
  }
  if (wider.length === 0) return;
  const byName = new Map((await collection.indexes()).map((i) => [i.name as string, i]));
  for (const { listed, name } of wider) {
    const [old] = companyUniquesOf({ name: schema.name, indexes: [{ fields: listed, unique: 'company' }] });
    if (!old || wanted.has(old.name) || !isCompanyUniqueBuilt(byName.get(old.name), old)) continue;
    const now = byName.get(name ?? `idx_${listed.join('_')}_unique`);
    if (!now || !isDriverBuiltUnique(now, listed)) continue;
    await dropIndexIfPresent(collection, old.name);
    logger.warn(
      `[driver-mongodb] ${collectionName}: retired unique-per-company index '${old.name}' on (${old.key.join(', ')}): the ` +
        `declaration asks for the wider unique (${listed.join(', ')}), which was confirmed present first.`,
      { collection: collectionName, retired: old.name, oldKey: old.key, newKey: listed },
    );
  }
}

/** Drop an index; one that is already gone (`IndexNotFound`, 27: a second process syncing at once) is no failure. */
async function dropIndexIfPresent(collection: Collection, name: string): Promise<void> {
  try {
    await collection.dropIndex(name);
  } catch (error: any) {
    if (error?.code !== 27 && error?.codeName !== 'IndexNotFound') throw error;
  }
}

/**
 * Is `existing` the unique index this driver built before #29278 for `spec` —
 * `{ unique: true, sparse: true }` over the same keys in the same order, with no
 * partial filter?
 *
 * Deliberately exact: only an index whose every option this driver itself used
 * to write is ever rebuilt. Any other same-name index (one an operator made by
 * hand, say) is left alone and keeps the create loop's old answer.
 */
function isLegacySparseUnique(existing: Document, spec: IndexSpecification): boolean {
  if (existing.unique !== true || existing.sparse !== true) return false;
  if (existing.partialFilterExpression !== undefined) return false;
  const want = Object.entries(spec as Record<string, unknown>);
  const have = Object.entries((existing.key ?? {}) as Record<string, unknown>);
  return want.length === have.length && want.every(([k, v], i) => have[i][0] === k && have[i][1] === v);
}

/**
 * Rebuild a legacy sparse unique index as the NULL-distinct one, in place —
 * the migration of a collection that was synced before #29278.
 *
 * Asking for the new options under the old name is answered
 * `IndexKeySpecsConflict` (code 86, measured on 8.3.7), and MongoDB cannot
 * change an index's `sparse` / `partialFilterExpression` in place (`collMod`
 * does not take them), so the index is dropped and created again under its own
 * name. That always succeeds on the existing data: the new index constrains a
 * subset of the documents the old one did, and the old one was holding.
 *
 * Between the drop and the create no unique index exists for a moment; a
 * concurrent write that lands a non-null duplicate in that moment makes the
 * create fail `E11000`, and that error is thrown, failing the sync loudly
 * rather than leaving the field unconstrained. The read index is created
 * before this runs, so lookups stay indexed throughout. A second process
 * syncing at the same time is harmless: a drop that finds the index already
 * gone (`IndexNotFound`, 27) is ignored, and creating an index that already
 * exists with the same options is a no-op.
 *
 * @returns `true` when the index was the legacy shape and is now rebuilt;
 *   `false` when it was something else, which the caller handles as before.
 */
async function rebuildLegacySparseUnique(
  collection: Collection,
  spec: IndexSpecification,
  options: CreateIndexesOptions,
): Promise<boolean> {
  const existing = (await collection.indexes()).find((i) => i.name === options.name);
  if (!existing || !isLegacySparseUnique(existing, spec)) return false;
  try {
    await collection.dropIndex(options.name as string);
  } catch (error: any) {
    if (error?.code !== 27 && error?.codeName !== 'IndexNotFound') throw error;
  }
  await collection.createIndex(spec, options);
  return true;
}

/**
 * The most key parts {@link retireWidenedUniques} enumerates subsequences of —
 * `2^n - 2` candidates per declared index — the same bound as driver-sql's
 * `WIDENED_UNIQUE_MAX_KEY_PARTS`.
 */
const WIDENED_UNIQUE_MAX_KEY_PARTS = 8;

/** Key order matters in a Mongo index key, so the comparison is ordered. */
function sameKey(existing: Document, fields: readonly string[]): boolean {
  const have = Object.entries((existing.key ?? {}) as Record<string, unknown>);
  return have.length === fields.length && have.every(([k, v], i) => k === fields[i] && v === 1);
}

/** Is `filter` exactly the NULL-distinct filter this driver writes over `fields` ({@link nullDistinctUniqueOptions})? */
function isNullDistinctFilter(filter: unknown, fields: readonly string[]): boolean {
  if (typeof filter !== 'object' || filter === null) return false;
  const entries = Object.entries(filter as Record<string, unknown>);
  if (entries.length !== fields.length) return false;
  return fields.every((f) => {
    const types = ((filter as Record<string, any>)[f] as { $type?: unknown } | undefined)?.$type;
    return (
      Array.isArray(types) &&
      types.length === NON_NULL_BSON_TYPES.length &&
      NON_NULL_BSON_TYPES.every((t) => types.includes(t))
    );
  });
}

/**
 * Is `existing` a unique index THIS DRIVER built over exactly `fields` — the
 * NULL-distinct partial shape (#29278) or the sparse shape before it? Anything
 * else under the same name (an operator's hand-made index) is not ours to drop.
 */
function isDriverBuiltUnique(existing: Document, fields: readonly string[]): boolean {
  if (existing.unique !== true || !sameKey(existing, fields)) return false;
  if (existing.sparse === true && existing.partialFilterExpression === undefined) return true;
  return existing.sparse !== true && isNullDistinctFilter(existing.partialFilterExpression, fields);
}

/**
 * Does a partial unique index on exactly `narrower` stand that keeps the rows
 * whose every `nullable` gained column is null or missing to one per
 * `narrower` — the guard a nullable widening needs before its narrower index
 * may go? Its filter must test each `nullable` column for `null` (which matches
 * a missing field too) and nothing that would exempt a row with non-null key
 * parts beyond that: every other filter entry is a key part's non-null type list.
 */
function hasNullScopedGuard(indexes: readonly Document[], narrower: readonly string[], nullable: readonly string[]): boolean {
  return indexes.some((i) => {
    if (i.unique !== true || !sameKey(i, narrower)) return false;
    const filter = i.partialFilterExpression as Record<string, unknown> | undefined;
    if (!filter) return false;
    if (!nullable.every((c) => Object.prototype.hasOwnProperty.call(filter, c) && filter[c] === null)) return false;
    return Object.keys(filter).every(
      (k) => nullable.includes(k) || (narrower.includes(k) && isNullDistinctFilter({ [k]: filter[k] }, [k])),
    );
  });
}

/**
 * Retire the narrower unique an earlier declaration built, once the declared
 * key that widened it stands (ADR-0150 D4: the activation ledger's
 * `(metadata_type, name)` became `(metadata_type, package_id, name)`). The Mongo
 * copy of driver-sql's widening arm (`widenedUniqueReplacements` in
 * `schema-drift.ts`).
 *
 * Without it, a collection synced before the widening keeps the old unique
 * beside the new one, and it refuses exactly the documents the new key admits
 * (measured on mongod 8.0.34: every second package's row of a name, `E11000` on
 * the old index). Widening a key is a pure relaxation, so dropping the narrower
 * index loses no guarantee the declaration still asks for — with one exception
 * the guard below handles.
 *
 * Runs AFTER the create loop, so it is create-before-drop: it drops only when
 * every condition holds —
 *  - the declared index is unnamed, `unique: true`/`'global'`, with 2..8 fields;
 *  - the narrower index's fields are an in-order PROPER subsequence of them and
 *    its name is the one this driver generates for them (`idx_<fields>_unique`);
 *  - no current op (field-level uniques included) asks for that name;
 *  - it is this driver's own unique shape ({@link isDriverBuiltUnique});
 *  - the wider unique is confirmed present under its generated name, with this
 *    driver's NULL-distinct shape;
 *  - when a gained field is nullable (not `required`), a partial unique on
 *    exactly the narrower fields over the rows where it is null stands
 *    ({@link hasNullScopedGuard}). The wider key is NULL-distinct (#29278), so
 *    such a row is constrained by it no longer, and the narrower index is the
 *    only rule keeping those rows to one; without the guard it is KEPT. The
 *    ledger's guard is `uniq_sys_metadata_activation_packageless`
 *    ({@link RUNTIME_OWNED_UNIQUES}), built in the same create loop.
 *
 * The narrower READ index (`idx_<fields>`) is not touched: it is a plain index,
 * refuses nothing, and still serves lookups by those fields (measured: the
 * planner answers the ledger's `(metadata_type, name)` read with it).
 *
 * One `warn` line per retired index, naming the collection, the old key and
 * the new key. A drop that finds the index already gone (`IndexNotFound`, 27 —
 * a second process syncing at once) is ignored.
 */
async function retireWidenedUniques(
  collection: Collection,
  collectionName: string,
  schema: ObjectDef,
  wanted: ReadonlySet<string>,
  logger: SchemaSyncLogger,
): Promise<void> {
  // Only a composite key can have widened, so a collection declaring none is
  // never read here (no `indexes()` round trip on an ordinary sync).
  const declared = (schema.indexes ?? [])
    .filter((idx) => (idx.unique === true || idx.unique === 'global') && !(typeof idx.name === 'string' && idx.name.trim()))
    .map((idx) => (idx.fields ?? []).filter((f) => typeof f === 'string' && f.length > 0))
    .filter((listed) => listed.length >= 2 && listed.length <= WIDENED_UNIQUE_MAX_KEY_PARTS);
  if (declared.length === 0) return;
  const indexes = await collection.indexes();
  const byName = new Map(indexes.map((i) => [i.name as string, i]));
  for (const listed of declared) {
    const wide = byName.get(`idx_${listed.join('_')}_unique`);
    if (!wide || !isDriverBuiltUnique(wide, listed) || wide.sparse === true) continue;
    const full = (1 << listed.length) - 1;
    for (let mask = 1; mask < full; mask++) {
      const narrower = listed.filter((_, i) => (mask & (1 << i)) !== 0);
      const legacyName = `idx_${narrower.join('_')}_unique`;
      if (wanted.has(legacyName)) continue;
      const legacy = byName.get(legacyName);
      if (!legacy || !isDriverBuiltUnique(legacy, narrower)) continue;
      const gained = listed.filter((c) => !narrower.includes(c));
      const nullable = gained.filter((c) => schema.fields?.[c]?.required !== true);
      if (nullable.length > 0 && !hasNullScopedGuard(indexes, narrower, nullable)) continue;
      try {
        await collection.dropIndex(legacyName);
      } catch (error: any) {
        if (error?.code !== 27 && error?.codeName !== 'IndexNotFound') throw error;
      }
      byName.delete(legacyName);
      logger.warn(
        `[driver-mongodb] ${collectionName}: retired unique index '${legacyName}' on (${narrower.join(', ')}), ` +
          `superseded by the declared unique (${listed.join(', ')}), which adds ${gained.join(', ')} to the key. ` +
          `Widening a unique key is a pure relaxation: the wider index was confirmed present first.` +
          (nullable.length > 0
            ? ` ${nullable.join(', ')} ${nullable.length === 1 ? 'is' : 'are'} nullable, and the partial unique on ` +
              `(${narrower.join(', ')}) over rows where it is null keeps those rows to one.`
            : ''),
        { collection: collectionName, retired: legacyName, oldKey: narrower, newKey: listed },
      );
    }
  }
}

/** Where {@link syncCollectionSchema} reports what it changed beyond creating indexes. */
export interface SchemaSyncLogger {
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  /**
   * A guarantee left unenforced ({@link reportRuntimeOwnedUniqueFailure}). A
   * logger without it gets that line at `warn`.
   */
  error?: (msg: string, meta?: Record<string, unknown>) => void;
}

const CONSOLE_SCHEMA_SYNC_LOGGER: SchemaSyncLogger = {
  warn: (msg, meta) => console.warn(msg, meta ?? ''),
  error: (msg, meta) => console.error(msg, meta ?? ''),
};

/**
 * [#32164 SF8] A runtime-owned unique ({@link RUNTIME_OWNED_UNIQUES}) the server
 * refused to build, said at `error` and never skipped silently: the collection
 * then looks healthy while the guarantee the unique exists for is not enforced.
 * The sync goes on (the declared indexes and the widening arm still run), and
 * the widening arm keeps any older unique this one stands in for, because it
 * retires one only once this one is present. Tried again at the next sync.
 *
 * - A duplicate (`E11000`, 11000): existing documents violate it. Nothing is
 *   deleted or rewritten; the line carries the aggregation that lists them.
 * - An options or key-spec conflict (85, 86): an index of that name or key
 *   already stands with other options. The line names it for an operator to
 *   inspect and drop, and says the key is enforced only as far as that index
 *   enforces it (an older unique on the same fields does).
 * - Anything else: the server's text.
 */
function reportRuntimeOwnedUniqueFailure(
  collectionName: string,
  spec: IndexSpecification,
  options: CreateIndexesOptions,
  error: any,
  logger: SchemaSyncLogger,
): void {
  const fields = Object.keys(spec as Record<string, unknown>);
  const name = String(options.name);
  const code = typeof error?.code === 'number' ? error.code : undefined;
  const subject =
    `[driver-mongodb] ${collectionName}: could not build the runtime-owned unique index '${name}' on ` +
    `(${fields.join(', ')}), `;
  const kept = 'Any older unique it stands in for is kept until it is built. ';
  // [#32164 review nit] Not "NOT enforced" on an options or key-spec conflict:
  // the index already standing there may be an older unique on these fields,
  // which enforces the key (and refuses more), so the line says what decides it.
  const head =
    code === 85 || code === 86
      ? subject +
        'so that key is enforced only as far as the index already standing in its way enforces it: an older ' +
        'unique on the same fields refuses every second document this one would, any other index leaves two ' +
        `such documents free to coexist. ${kept}`
      : subject + `so that key is NOT enforced: two documents it exists to keep to one can coexist. ${kept}`;
  let cause: string;
  if (code === 11000) {
    const pipeline = [
      { $match: options.partialFilterExpression ?? {} },
      { $group: { _id: Object.fromEntries(fields.map((f) => [f, '$' + f])), documents: { $sum: 1 } } },
      { $match: { documents: { $gt: 1 } } },
    ];
    cause =
      'Existing documents violate it. Nothing is deleted or rewritten: resolve the duplicates, listed by ' +
      `db.${collectionName}.aggregate(${JSON.stringify(pipeline)}), then restart.`;
  } else if (code === 85 || code === 86) {
    cause =
      `An index of that name or key already stands with other options. Inspect db.${collectionName}.getIndexes(), ` +
      'drop the one that is not this index, then restart.';
  } else {
    cause = 'Fix the cause the server gave, then restart.';
  }
  const meta = {
    collection: collectionName,
    index: name,
    key: fields,
    code,
    error: String(error?.message ?? error),
  };
  // Called through the property, so a class logger keeps its receiver.
  if (logger.error) logger.error(head + cause, meta);
  else logger.warn(head + cause, meta);
}

/**
 * ObjectStack field definition (subset needed for schema sync).
 */
interface FieldDef {
  type?: string;
  /**
   * `true` | `'global'` — see `UniqueScopeSchema` in @objectstack/spec.
   *
   * Both spellings materialize the SAME single-field unique index here, and
   * that is currently correct for this driver: unlike the SQL driver it
   * implements NO row-level tenancy at all (no tenant predicate on read, no
   * tenant stamp on write), so there is no tenant column to compose with. A
   * `(tenant, field)` index would advertise an isolation this driver does not
   * deliver — worse than the single-field index, because it would read as
   * fixed.
   *
   * Settled by #3724: the driver is now explicitly single-tenant and refuses to
   * boot into a multi-tenant deployment (see `mongodb-tenancy-guard.ts`), so a
   * single-field unique index is exactly right — there is no second tenant for
   * it to over-constrain. Should row-level tenancy ever land here (option A of
   * that issue), this must adopt the same scoping rule as
   * `SqlDriver.uniqueIndexesFromFields`.
   *
   * `'company'` is the exception, with a key part of its own: see
   * {@link companyUniquesOf}.
   */
  unique?: boolean | 'global' | 'organization' | 'company';
  required?: boolean;
  /**
   * [#13222] ⛔ A REJECTED ALIAS of `reference`, declared here so the door in
   * {@link syncCollectionSchema} can READ it — never so this driver can honour
   * it. `reference` is the only relationship spelling `@objectstack/spec`
   * declares, and `FieldSchema` answers `unrecognized_keys` for this key.
   * See {@link refuseRejectedReferenceAlias}.
   *
   * Typed `unknown` rather than `string`: only the key's PRESENCE is ever read
   * here, and the metadata reaching this seam went around Zod — `MongoDBDriver.
   * syncSchema(object, schema: unknown)` casts and forwards verbatim — so
   * `string` would be a claim about untrusted input nothing on this path
   * checked. Measured on `FieldSchema`: `'company'`, `null` and `''` all draw
   * the one identical `unrecognized_keys` verdict, so the value's shape carries
   * no information the door needs.
   */
  reference_to?: unknown;
  /**
   * The CANONICAL relationship key — the only spelling `@objectstack/spec`
   * declares (`FieldSchema.reference`), and the one the join-index arm in
   * {@link syncCollectionSchema} gates on.
   *
   * Typed `unknown` for the same reason its rejected sibling above is: the
   * metadata reaching this seam went around Zod — `MongoDBDriver.syncSchema(
   * object, schema: unknown)` casts and forwards it verbatim — so `string`
   * would be a claim about untrusted input nothing on this path checked. The
   * arm reads TRUTHINESS and nothing else; the value is never dereferenced.
   *
   * ⚠️ Truthiness rather than `!== undefined`, and that difference is load
   * bearing rather than inherited. Measured on `FieldSchema` built from this
   * tree: `{ type: 'lookup' }` with NO `reference`, and `{ type: 'lookup',
   * reference: '' }`, are BOTH REFUSED — `custom` on the `reference` path,
   * since #13927 made the "required for these types" in the spec's own prose
   * enforced (it parsed successfully until then). The shape still reaches this
   * arm regardless, because metadata gets here without meeting Zod at all —
   * `syncSchema(object, schema: unknown)` casts and forwards verbatim — and it
   * must not get `idx_FIELD_lookup`: an index for a join whose target is
   * undeclared costs writes and buys no read. Truthiness declines exactly that
   * shape.
   */
  reference?: unknown;
  multiple?: boolean;
}

/**
 * A declared object-level index — `IndexSchema` in @objectstack/spec, narrowed
 * to what this driver materializes.
 *
 * [#6810] This is the ONE surface an index is declared on. The field-level
 * `indexed` flag this driver used to read alongside it was never a
 * `FieldSchema` key: #2377 / ADR-0049 removed it because a field-level index
 * flag built no index, and `FieldSchema` — a `strictObject` — rejects it by
 * name. The single producer still emitting it was the kernel's
 * `organization_id` injection, which therefore stamped every registry-backed
 * object with a document its own schema refused. That declaration moved to
 * `indexes[]`; nothing else in the repo ever read the flag, so it is gone.
 */
interface IndexDef {
  name?: string;
  fields?: string[];
  unique?: boolean | 'global' | 'organization' | 'company';
}

/**
 * [ADR-0150 D4] Unique indexes a collection carries beyond its declaration,
 * because `IndexSchema` cannot say them — the Mongo copy of what
 * `metadata-protocol` builds at `kernel:ready` on SQL
 * (`activation-ledger-packageless-index.ts`, whose docblock carries the why).
 *
 * `sys_metadata_activation` is unique on `(metadata_type, package_id, name)`,
 * built NULL-distinct here like every declared unique (#29278), so a row whose
 * `package_id` is null or missing — an item the environment authored — is
 * constrained by it no longer. This index keeps those rows to one per
 * `(metadata_type, name)`. Its filter `package_id: null` matches a missing field
 * as well as an explicit `null` (measured on mongod 8.0.34: two documents
 * without the field, and one without it then one with `null`, are each refused
 * `E11000`; two packages' rows are admitted); `{ $exists: false }` is refused
 * inside a partial filter (`CannotCreateIndex`). The other two key parts take
 * {@link NON_NULL_BSON_TYPES}, so a document missing one is exempt, as SQL's
 * NULL rule says.
 *
 * `sys_user_permission_set` is the same case on the grant (#32164): its key
 * `(user_id, permission_set, permission_set_package, organization_id)` gained
 * the nullable package column, so a grant naming no package is kept to one per
 * `(user_id, permission_set, organization_id)` here
 * (`user-permission-set-packageless-index.ts` on SQL). A grant missing its
 * organization is exempt through that part's non-null type list, as it was
 * under the old three-part unique this driver built NULL-distinct.
 *
 * `sys_connector_connection` is the same case on the connector connection
 * (ADR-0150 D8 row R11, #31699): its key `(organization_id, connector_package,
 * connector_name)` gained the nullable package column. This driver built the
 * earlier `{ fields: ['connector_name'], unique: 'organization' }` verbatim, as
 * `(connector_name)` alone (no row-level tenancy here, #3724), so the guard is
 * keyed on exactly that — the narrower key {@link retireWidenedUniques} asks a
 * guard of — over the connections naming no package
 * (`connector-connection-packageless-index.ts` on SQL keys it per organization).
 *
 * `sys_user_position` is the same case on the position assignment (#44073): its
 * key `(user_id, position, business_unit_id, organization_id)` gained the
 * nullable unit, so an assignment without one is kept to one per `(user_id,
 * position, organization_id)` (`user-position-unitless-index.ts` on SQL).
 *
 * Keyed by collection name, never a generic rule: it widens nothing any other
 * collection declares.
 */
const RUNTIME_OWNED_UNIQUES: Readonly<Record<string, ReadonlyArray<{ spec: IndexSpecification; options: CreateIndexesOptions }>>> = {
  sys_metadata_activation: [
    {
      spec: { metadata_type: 1, name: 1 },
      options: {
        name: 'uniq_sys_metadata_activation_packageless',
        unique: true,
        partialFilterExpression: {
          metadata_type: { $type: [...NON_NULL_BSON_TYPES] },
          name: { $type: [...NON_NULL_BSON_TYPES] },
          package_id: null,
        },
      },
    },
  ],
  sys_user_permission_set: [
    {
      spec: { user_id: 1, permission_set: 1, organization_id: 1 },
      options: {
        name: 'uniq_sys_user_permission_set_packageless',
        unique: true,
        partialFilterExpression: {
          user_id: { $type: [...NON_NULL_BSON_TYPES] },
          permission_set: { $type: [...NON_NULL_BSON_TYPES] },
          organization_id: { $type: [...NON_NULL_BSON_TYPES] },
          permission_set_package: null,
        },
      },
    },
  ],
  sys_connector_connection: [
    {
      spec: { connector_name: 1 },
      options: {
        name: 'uniq_sys_connector_connection_packageless',
        unique: true,
        partialFilterExpression: {
          connector_name: { $type: [...NON_NULL_BSON_TYPES] },
          connector_package: null,
        },
      },
    },
  ],
  sys_user_position: [
    {
      spec: { user_id: 1, position: 1, organization_id: 1 },
      options: {
        name: 'uniq_sys_user_position_unitless',
        unique: true,
        partialFilterExpression: {
          user_id: { $type: [...NON_NULL_BSON_TYPES] },
          position: { $type: [...NON_NULL_BSON_TYPES] },
          organization_id: { $type: [...NON_NULL_BSON_TYPES] },
          business_unit_id: null,
        },
      },
    },
  ],
};

/**
 * ObjectStack object definition (subset needed for schema sync).
 */
interface ObjectDef {
  name: string;
  fields?: Record<string, FieldDef>;
  indexes?: IndexDef[];
}

/**
 * [#13222] A field reached schema sync carrying `reference_to` — a key
 * `FieldSchema` REFUSES — so this face refuses it too, in the spec's own words.
 *
 * ## Why the DDL seam needs a door the schema already has
 *
 * `reference` is the only relationship spelling the spec declares. ON THE
 * AUTHORING FACE `reference_to` is a REJECTED ALIAS, not a normalised one.
 * Measured against `@objectstack/spec` built from this tree:
 *
 * ```
 * FieldSchema.safeParse({ name:'company_id', type:'lookup', reference_to:'company' })
 *   => success:false, issue.code = `unrecognized_keys`
 *      "Unrecognized key(s) on this field: `reference_to`.
 *       Did you mean `reference_to` -> `reference`? Until this shape was closed
 *       these were dropped silently ..."
 * ```
 *
 * ⚠️ That verdict is the authoring face and only the authoring face — do NOT
 * read this door as "a stored `reference_to` stays verbatim forever". #13700
 * landed the `field-reference-to-alias` conversion (`toMajor: 18`,
 * `retiredFromLoadPath: true`, in `packages/spec/src/conversions/registry.ts`),
 * and its docblock already states the split this comment has to be read
 * against: the entry "covers the two paths that serve or rewrite EXISTING data
 * — stored rehydration and `os migrate meta`", where the key is NORMALISED to
 * `reference` rather than refused, while "the DDL doors above keep guarding
 * the third path (metadata handed straight to a driver, around both the gate
 * and the stored pass); they are downstream of this entry, not replaced by
 * it." This door is one of those DDL doors — and the third path is exactly the
 * one this driver sits on, since `syncSchema(object, schema: unknown)` casts
 * and forwards verbatim with no Zod and no stored pass. Refused when authored,
 * rewritten when already at rest, refused again here.
 *
 * Until this door, the driver read `reference_to` and ONLY `reference_to`, as
 * the gate on the field-level join index below. So one key had TWO doors with
 * opposite answers: the authoring door refused it, while this one silently
 * honoured it and built an index off it. The silent one was the one that
 * touched the database.
 *
 * ⚠️ Unlike the SQL counterpart (`sql-driver.ts`, #11567), whose `patch` grade
 * rested on "no authored deployment could reach the branch", the affected
 * population HERE is non-zero by construction: this package's own published
 * README taught `reference_to` in a sample calling `driver.syncSchema` directly
 * — shipped at `@objectstack/driver-mongodb` 17.2.0 and earlier — and
 * `syncSchema(object, schema: unknown)` casts and forwards verbatim with no Zod
 * (`mongodb-driver.ts`). A deployment that copied that sample boots today and
 * is refused here after this. That is why the change is graded `minor`. The
 * README no longer teaches the key: its remaining mention is prose recording
 * that the spelling is refused.
 *
 * ## Where the door sits, and why
 *
 * Stated BEFORE the collection is created and before every per-field branch,
 * because the spec's refusal is gated on neither type nor value. Measured:
 * `{ type:'text', reference_to:'company' }` draws the SAME `unrecognized_keys`
 * verdict as the `lookup` fixture, and `'company'`, `null` and `''` are refused
 * alike. `sql-driver.ts` states its copy before the `multiple` short-circuit and
 * before the type switch for that same reason; this file has no type switch, so
 * the equivalent placement is ahead of the whole field loop — which also puts it
 * ahead of `db.createCollection`, so a refused sync leaves nothing behind.
 * One key, one answer, wherever it appears.
 *
 * `!== undefined` rather than `'reference_to' in field`, matching the SQL door
 * exactly: it refuses every value the key can actually carry — including the
 * `null` and `''` the old truthy gate ignored — while staying immune to a
 * producer that spreads an explicit `{ reference_to: undefined }`. Measured:
 * `FieldSchema`'s own canonical output does NOT carry `reference_to` as an own
 * key, so key presence would have been correct too; this is the narrower of two
 * correct predicates, and both doors take the same one.
 *
 * ## Why refuse rather than ignore
 *
 * Ignoring the key would be a THIRD answer to one question. An author who wrote
 * `reference_to` meant to point the field somewhere; a driver that drops it on
 * the floor creates a collection pointing nowhere and says nothing. The refusal
 * is stated at this seam because it is the last place the mistake is still
 * cheap: before the collection exists, not after documents are in it.
 *
 * `VALIDATION_ERROR`/400 rather than a 500 (ADR-0112): the metadata is the
 * caller's, the condition is decided entirely by what the caller wrote, and the
 * fix is a one-word rename — the same envelope every other refusal in this
 * package speaks.
 *
 * ## ⛔ What this door does NOT decide
 *
 * Whether a canonically-spelled `reference` lookup GETS `idx_FIELD_lookup` is a
 * separate question from whether the rejected alias is refused, and it was
 * ruled separately. This door refuses; the arm below indexes. Part (2) of the
 * ruling repointed that arm's predicate from `field.reference_to` to
 * `field.reference` and touched nothing here — the refusal's predicate,
 * envelope, placement and instruction are unchanged by it.
 *
 * What part (2) DID change in this comment is the tail of the runtime message
 * below, which until then told the reader that renaming the key would not, by
 * itself, get the field an index. That was true when it was written and is
 * false now: `reference` is exactly what the arm reads. A refusal that hands
 * the caller a stale claim about what the fix achieves is a worse refusal, so
 * the sentence moved with the behaviour it described.
 */
function refuseRejectedReferenceAlias(collectionName: string, fieldName: string): never {
  const err = new Error(
    `[driver-mongodb] field '${fieldName}' on '${collectionName}' declares \`reference_to\`, a ` +
    `rejected alias of \`reference\`. Did you mean \`reference_to\` -> \`reference\`? ` +
    `\`reference\` is the only relationship spelling @objectstack/spec declares, and ` +
    `\`FieldSchema\` refuses this key with that same verdict (\`unrecognized_keys\`) on ANY field ` +
    `type — so a field still carrying it at schema-sync time went around the schema ` +
    `(\`syncSchema(object, schema: unknown)\` casts and forwards it verbatim, with no Zod). ` +
    `Rename the key. \`reference\` is also the spelling this driver's join-index arm reads, so a ` +
    `\`lookup\` field declaring it gets \`idx_FIELD_lookup\` on the next schema sync — the rename ` +
    `fixes the refusal and gets the join index in one step.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  throw err;
}

/** Does this object declare a unique per company, on a field or in an index? */
export function declaresCompanyUnique(schema: unknown): boolean {
  return companyUniquesOf(schema as ObjectDef).length > 0;
}

/**
 * [ADR-0120 D6] Refuse `unique: 'company'` on this driver, every object that
 * declares it at once. The index it needs is written in this file and proven
 * against a catalog only; until its rules have run against a real server, an
 * object whose declaration may not be enforced is not served. The driver asks
 * this at the sync and again at each read and write of a refused object.
 */
export function assertNoCompanyUnique(schemas: ReadonlyArray<{ object: string; schema: unknown }>): void {
  const declared = schemas.flatMap(({ object, schema }) =>
    companyUniquesOf(schema as ObjectDef).map((u) => `${object} (${u.listed.join(', ')})`));
  if (declared.length === 0) return;
  const err = new Error(
    `[driver-mongodb] unique: 'company' is not supported on MongoDB yet: ${declared.join('; ')}. An object that declares ` +
      `it is neither read nor written here. Declare unique: 'organization' (one holder per organization), or keep it in a SQL database.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  throw err;
}

/**
 * Synchronize a MongoDB collection to match an ObjectStack object definition.
 *
 * - Creates the collection if it doesn't exist
 * - Creates a unique index on `id`
 * - Creates indexes on `created_at` and `updated_at`
 * - Creates indexes for fields marked `unique`
 * - Creates indexes on lookup (reference) fields
 * - Creates the object's DECLARED `indexes[]` (#6810)
 * - Retires a unique an earlier declaration built whose key the declaration
 *   has since widened, create-before-drop ({@link retireWidenedUniques})
 * - Builds the uniques scoped per company and carries a change to or from that
 *   scope ({@link syncCompanyUniques})
 */
export async function syncCollectionSchema(
  db: Db,
  collectionName: string,
  schema: ObjectDef,
  opts: { logger?: SchemaSyncLogger } = {},
): Promise<void> {
  // [#13222] The door — see {@link refuseRejectedReferenceAlias}. Ahead of
  // `createCollection` and of every per-field branch, because the spec's
  // refusal is gated on neither the field's type nor the key's value.
  for (const [fieldName, field] of Object.entries(schema.fields ?? {})) {
    if (field.reference_to !== undefined) refuseRejectedReferenceAlias(collectionName, fieldName);
  }

  // Ensure collection exists
  const collections = await db.listCollections({ name: collectionName }).toArray();
  if (collections.length === 0) {
    await db.createCollection(collectionName);
  }

  const collection = db.collection(collectionName);

  // Core indexes — always present
  const indexOps: Array<{ spec: IndexSpecification; options: CreateIndexesOptions }> = [
    { spec: { id: 1 }, options: { unique: true, name: 'idx_id_unique' } },
    { spec: { created_at: 1 }, options: { name: 'idx_created_at' } },
    { spec: { updated_at: 1 }, options: { name: 'idx_updated_at' } },
  ];

  // Fields some declaration already gives a plain read index LEADING with them:
  // a declared `indexes[]` entry (a unique one included — `nullDistinctUniqueOps`
  // pairs it with a plain read index over the same keys) or a field-level
  // `unique` (same pairing). The master_detail arm below adds nothing for these.
  const leadingDeclared = new Set<string>();
  for (const idx of schema.indexes ?? []) {
    const fields = (idx.fields ?? []).filter((f) => typeof f === 'string' && f.length > 0);
    if (fields.length > 0) leadingDeclared.add(fields[0]);
  }
  for (const [fieldName, field] of Object.entries(schema.fields ?? {})) {
    if (field.unique) leadingDeclared.add(fieldName);
  }

  // Field-level indexes
  if (schema.fields) {
    for (const [fieldName, field] of Object.entries(schema.fields)) {
      if (field.unique === 'company') {
        // The unique itself is built after the loop below ({@link syncCompanyUniques}).
        // Lookups by the field keep the plain index every unique field gets.
        indexOps.push({ spec: { [fieldName]: 1 }, options: { name: `idx_${fieldName}` } });
      } else if (field.unique) {
        // NULL-distinct (#29278) — see {@link NON_NULL_BSON_TYPES}.
        indexOps.push(...nullDistinctUniqueOps([fieldName], `idx_${fieldName}_unique`));
      }

      // Lookup + user (a lookup specialized to sys_user) fields get an index for
      // join performance, gated on the CANONICAL relationship key `reference`.
      // A `user` field always references sys_user, so it needs no relationship
      // key at all and is indexed unconditionally.
      //
      // This arm read `field.reference_to` until part (2) of the ruling below.
      // That key is a REJECTED ALIAS the door above refuses outright, so the
      // conjunct was unreachable and NO authored lookup was ever indexed here —
      // measured as a complete case split over the key's value domain, not a
      // sample: every value except `undefined` is refused at the door, and
      // `undefined` is falsy, so the conjunct could not be satisfied by any
      // input. `reference` is the only relationship spelling `FieldSchema`
      // declares, so this is the predicate that reaches authored metadata.
      if (
        (field.type === 'lookup' && field.reference) ||
        field.type === 'user'
      ) {
        indexOps.push({
          spec: { [fieldName]: 1 },
          options: { name: `idx_${fieldName}_lookup` },
        });
      }

      // [#31900] A single-valued master_detail gets a plain read index too: a
      // detail is read by its parent (`controlled_by_parent` filters every
      // permission-checked read that way), and with no index on the field that
      // read scans the whole collection. Gated on `reference` like the lookup
      // arm above. Unlike that arm:
      // - a multi-valued field is skipped (`FieldSchema` refuses `multiple` on a
      //   master_detail, but `syncSchema(object, schema: unknown)` forwards
      //   metadata around Zod);
      // - a field some declaration already leads with gets nothing more;
      // - the name is `idx_FIELD`, the name a declared `{ fields: [FIELD] }`
      //   gets, so an author who declares it later converges on this index
      //   (the same rule #31882 set for driver-sql).
      // The lookup/user arm above is deliberately left as it was.
      if (
        field.type === 'master_detail' && field.reference && !field.multiple &&
        !leadingDeclared.has(fieldName)
      ) {
        indexOps.push({
          spec: { [fieldName]: 1 },
          options: { name: `idx_${fieldName}` },
        });
      }
    }
  }

  // Declared object-level indexes (#6810) — the surface `indexes[]`, which is
  // where every other index in this system is declared and where the kernel now
  // declares the tenant index on `organization_id`.
  //
  // The generated name is `idx_<fields>` / `idx_<fields>_unique`, matching the
  // field-level convention above so the two routes converge on ONE index rather
  // than racing to create two with different options on the same column set
  // (Mongo index names are per-collection, so no table qualifier is needed —
  // unlike `SqlDriver`'s `buildIndexName`, which is why neither driver takes a
  // name from the declaration when the author left it out).
  //
  // Every `unique` scope but `'company'` materializes the columns VERBATIM,
  // `'organization'` included. That is the same call `FieldDef.unique` documents above and for
  // the same reason: this driver implements no row-level tenancy at all and
  // refuses to boot into a multi-tenant deployment (#3724), so prepending a
  // tenant key part would advertise an isolation it does not deliver.
  for (const idx of schema.indexes ?? []) {
    const fields = (idx.fields ?? []).filter((f) => typeof f === 'string' && f.length > 0);
    if (fields.length === 0) continue;
    if (idx.unique === 'company') {
      // As for a field: the read index here, the unique after the loop.
      const spec: Record<string, 1> = {};
      for (const f of fields) spec[f] = 1;
      const read = `idx_${fields.join('_')}`;
      if (read !== idx.name) indexOps.push({ spec: spec as IndexSpecification, options: { name: read } });
      continue;
    }
    const unique = Boolean(idx.unique);
    const name = idx.name ?? `idx_${fields.join('_')}${unique ? '_unique' : ''}`;
    if (unique) {
      // NULL-distinct on every key part (#29278) — a single-column declaration
      // must also take the field-level shape, or the two routes would ask for
      // `idx_FIELD_unique` with different options.
      indexOps.push(...nullDistinctUniqueOps(fields, name));
      continue;
    }
    const spec: Record<string, 1> = {};
    for (const f of fields) spec[f] = 1;
    indexOps.push({ spec: spec as IndexSpecification, options: { name } });
  }

  // Runtime-owned uniques the declared surface cannot express (see
  // {@link RUNTIME_OWNED_UNIQUES}) — built here because this driver has no
  // raw-SQL seam for `metadata-protocol`'s `kernel:ready` index migrations.
  const runtimeOwned = new Set<string>();
  for (const owned of RUNTIME_OWNED_UNIQUES[collectionName] ?? []) {
    indexOps.push(owned);
    runtimeOwned.add(owned.options.name as string);
  }
  const logger = opts.logger ?? CONSOLE_SCHEMA_SYNC_LOGGER;

  // Create indexes (idempotent — MongoDB ignores duplicates)
  for (const { spec, options } of indexOps) {
    try {
      await collection.createIndex(spec, options);
    } catch (error: any) {
      // A unique index synced before #29278 under this name — rebuild it.
      const conflict = error?.code === 85 || error?.code === 86
        || error?.codeName === 'IndexOptionsConflict' || error?.codeName === 'IndexKeySpecsConflict';
      if (conflict && options.partialFilterExpression !== undefined
        && await rebuildLegacySparseUnique(collection, spec, options)) {
        continue;
      }
      if (conflict && options.unique && await reportCompanyIndexInTheWay(collection, collectionName, spec, options, logger)) continue;
      // [#32164 SF8] A runtime-owned unique is reported at `error`, whatever
      // refused it, and the sync goes on. See {@link reportRuntimeOwnedUniqueFailure}.
      if (runtimeOwned.has(options.name as string)) {
        reportRuntimeOwnedUniqueFailure(collectionName, spec, options, error, logger);
        continue;
      }
      // Index already exists with different options — skip silently
      if (error.codeName === 'IndexOptionsConflict' || error.code === 85) {
        continue;
      }
      throw error;
    }
  }

  const wanted = new Set(indexOps.map((o) => o.options.name as string));
  const companyUniques = companyUniquesOf(schema);
  for (const u of companyUniques) wanted.add(u.name);
  await syncCompanyUniques(collection, collectionName, schema, companyUniques, wanted, logger);
  await retireCompanyUniques(collection, collectionName, schema, wanted, logger);

  // A unique an earlier declaration built, now widened — retired only after the
  // loop above, and only once the wider key (and, for a nullable gained field,
  // its guard) is confirmed present. See {@link retireWidenedUniques}.
  await retireWidenedUniques(
    collection,
    collectionName,
    schema,
    wanted,
    logger,
  );
}

/**
 * Drop a collection (destructive).
 */
export async function dropCollection(db: Db, collectionName: string): Promise<void> {
  const collections = await db.listCollections({ name: collectionName }).toArray();
  if (collections.length > 0) {
    await db.dropCollection(collectionName);
  }
}
