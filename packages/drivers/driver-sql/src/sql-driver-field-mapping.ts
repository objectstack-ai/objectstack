// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29520 codemod] The "Field mapping" section of `SqlDriver`: the bodies of
 * `mapSortField`, `paginationTieBreaker`, `orderKeysFor`, `remoteColumn`,
 * `applyWriteColumnMap`, `mapAggregateFunc` moved out of `sql-driver.ts` whole
 * (split by #29598 and #30139).
 *
 * A MOVE, not a redesign. {@link FieldMappingFacet} is a stateless facet of `SqlDriver`
 * (ruling 6624345766): each static method of it is the body of the `SqlDriver`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `SqlDriver`.
 *
 * The bodies reach the class through {@link FieldMappingHost}: exactly the
 * `SqlDriver` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `fieldMappingHost` in
 * `sql-driver-facet-hosts.ts`, built once per driver by the class's static
 * block. Methods go as closures that call them on the driver at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * driver.
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { isComposedReadableIds } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import { SQL_AGGREGATE_FUNCTIONS, TEXT_OPERATORS, refuseAggregateFunction, withheldFilterError } from './sql-driver-top-level.js';
import type { SqlAggregateLowering } from './sql-driver-top-level.js';
import type { SqlDriver } from './sql-driver.js';
import { oracleRawUuidColumns } from './sql-driver-oracle-dialect.js';
import { readableIdsLeafObject } from './readable-ids-leaf-object.js';
import { unresolvableColumnNameOf } from './sql-driver-read-exit-fault.js';

/**
 * The `SqlDriver` members the bodies of {@link FieldMappingFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface FieldMappingHost {
  readonly columnFieldByObject: SqlDriver['columnFieldByObject'];
  readonly fieldColumnByObject: SqlDriver['fieldColumnByObject'];
  introspectColumns: SqlDriver['introspectColumns'];
  introspectPrimaryKeys: SqlDriver['introspectPrimaryKeys'];
  readonly isOracle: SqlDriver['isOracle'];
  readonly knex: SqlDriver['knex'];
  readonly logger: SqlDriver['logger'];
  readonly managedObjectFields: SqlDriver['managedObjectFields'];
  readonly mssqlGuidColumnsByObject: SqlDriver['mssqlGuidColumnsByObject'];
  readonly mssqlPagingKeyByObject: SqlDriver['mssqlPagingKeyByObject'];
  readonly nondeterministicPagingWarned: SqlDriver['nondeterministicPagingWarned'];
  readonly oracleRawUuidFieldsByObject: SqlDriver['oracleRawUuidFieldsByObject'];
  paginationTieBreaker: SqlDriver['paginationTieBreaker'];
  readonly physicalSchemaByObject: SqlDriver['physicalSchemaByObject'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  readOracleRawUuidColumns: SqlDriver['readOracleRawUuidColumns'];
}

/** The bodies of the "Field mapping" section of `SqlDriver`: a stateless facet, called by the class's stubs. */
export class FieldMappingFacet {
  /** The body of `SqlDriver#primeOracleRawUuidColumns`; the method's docblock there is its contract. */
  static async primeOracleRawUuidColumns(this: Pick<FieldMappingHost, 'columnFieldByObject' | 'isOracle' | 'oracleRawUuidFieldsByObject' | 'physicalSchemaByObject' | 'physicalTableByObject' | 'readOracleRawUuidColumns'>, object: string, where?: unknown): Promise<void> {
    if (!this.isOracle) return;
    // The door's own object, and the object of every composed `ReadableIds`
    // leaf in its `where`: each leaf's scope compiles against that object's
    // own table, so its comparands bind by that table's columns.
    const objects = new Set<string>([object]);
    collectTextMatchObjects(where, objects);
    for (const target of objects) {
      if (this.oracleRawUuidFieldsByObject.has(target)) continue;
      // Only a federated object names a remote table; a platform-created table
      // never holds a RAW(16) uuid column, so there is nothing to read.
      const remoteTable = this.physicalTableByObject[target];
      if (remoteTable === undefined) continue;
      let columns: string[];
      try {
        columns = await this.readOracleRawUuidColumns(remoteTable, this.physicalSchemaByObject[target]);
      } catch {
        // A catalog that cannot be read leaves nothing recorded: every value
        // keeps today's text bind, and the next door asks again.
        continue;
      }
      const colToField = this.columnFieldByObject[target];
      this.oracleRawUuidFieldsByObject.set(target, new Set(columns.map((column) => colToField?.[column] ?? column)));
    }
  }

  /** The body of `SqlDriver#readOracleRawUuidColumns`; the method's docblock there is its contract. */
  static readOracleRawUuidColumns(this: Pick<FieldMappingHost, 'knex'>, remoteTable: string, remoteSchema: string | undefined): Promise<string[]> {
    return oracleRawUuidColumns(this.knex, remoteTable, remoteSchema);
  }

  /** The body of `SqlDriver#mapSortField`; the method's docblock there is its contract. */
  static mapSortField(field: string): string {
    if (field === 'createdAt') return 'created_at';
    if (field === 'updatedAt') return 'updated_at';
    return field;
  }

  /** The body of `SqlDriver#paginationTieBreaker`; the method's docblock there is its contract. */
  static paginationTieBreaker(this: Pick<FieldMappingHost, 'fieldColumnByObject' | 'managedObjectFields' | 'mssqlPagingKeyByObject'>, object: string): string | null {
    const tableName = StorageNameMapping.resolveTableName({ name: object } as any);
    const managed =
      this.managedObjectFields.has(tableName) || this.managedObjectFields.has(object);
    if (managed) return 'id';
    // A federated object whose binding NAMES its key column — `external.columnMap`
    // mapping a remote column to `id` — is not a guess: the binding declares
    // which remote column identifies a row, the column the by-id doors already
    // address.
    if (this.fieldColumnByObject[object]?.id) return 'id';
    // [#31327] Otherwise, a federated SQL Server table's own single-column key,
    // read from its catalog by `primeMssqlPagingKey` — not a guess either: an
    // entry exists only when the remote catalog named the key. Without one of
    // the three, nothing is known and nothing is imposed.
    return this.mssqlPagingKeyByObject.get(object) ?? null;
  }

  /** The body of `SqlDriver#primeMssqlPagingKey`; the method's docblock there is its contract. */
  static async primeMssqlPagingKey(this: Pick<FieldMappingHost, 'columnFieldByObject' | 'introspectPrimaryKeys' | 'mssqlPagingKeyByObject' | 'physicalSchemaByObject' | 'physicalTableByObject'>, object: string): Promise<void> {
    if (this.mssqlPagingKeyByObject.has(object)) return;
    const remoteTable = this.physicalTableByObject[object];
    if (remoteTable === undefined) return;
    const remoteSchema = this.physicalSchemaByObject[object];
    let keyColumns: string[];
    try {
      keyColumns = await this.introspectPrimaryKeys(
        remoteSchema ? `${remoteSchema}.${remoteTable}` : remoteTable,
      );
    } catch {
      return;
    }
    const keyColumn = keyColumns.length === 1 ? keyColumns[0]! : null;
    const field = keyColumn === null ? null : (this.columnFieldByObject[object]?.[mappedColumn(this.columnFieldByObject[object], keyColumn, false) ?? keyColumn] ?? keyColumn);
    this.mssqlPagingKeyByObject.set(object, field);
  }

  /** The body of `SqlDriver#primeMssqlGuidColumns`; the method's docblock there is its contract. */
  static async primeMssqlGuidColumns(this: Pick<FieldMappingHost, 'introspectColumns' | 'mssqlGuidColumnsByObject' | 'physicalSchemaByObject' | 'physicalTableByObject'>, object: string, where: unknown): Promise<void> {
    const objects = new Set<string>([object]);
    if (!collectTextMatchObjects(where, objects)) return;
    for (const target of objects) {
      if (this.mssqlGuidColumnsByObject.has(target)) continue;
      const remoteTable = this.physicalTableByObject[target] ?? target;
      let columns: Array<{ name: string; type: string }>;
      try {
        columns = await this.introspectColumns(remoteTable, this.physicalSchemaByObject[target]);
      } catch {
        continue;
      }
      this.mssqlGuidColumnsByObject.set(
        target,
        new Set(columns.filter((c) => c.type === 'uniqueidentifier').map((c) => c.name)),
      );
    }
  }

  /** The body of `SqlDriver#orderKeysFor`; the method's docblock there is its contract. */
  static orderKeysFor(this: Pick<FieldMappingHost, 'logger' | 'nondeterministicPagingWarned' | 'paginationTieBreaker'>, object: string, query: DriverQuery, opts?: { singleRowLookup?: boolean }): Array<{ field: string; direction: 'asc' | 'desc' }> {
    const keys: Array<{ field: string; direction: 'asc' | 'desc' }> = [];
    if (Array.isArray(query.orderBy)) {
      for (const item of query.orderBy) {
        if (item.field) {
          keys.push({ field: item.field, direction: item.order === 'desc' ? 'desc' : 'asc' });
        }
      }
    }

    const paged =
      !opts?.singleRowLookup && (query.limit !== undefined || query.offset !== undefined);
    if (keys.length === 0 && !paged) return keys;

    const tieBreaker = this.paginationTieBreaker(object);
    if (tieBreaker && !keys.some((k) => k.field === tieBreaker)) {
      keys.push({ field: tieBreaker, direction: keys[keys.length - 1]?.direction ?? 'asc' });
    } else if (!tieBreaker && keys.length === 0) {
      // Paged, unsorted, and no column this driver can trust to order by: the
      // read goes out exactly as before, and its pages are not a partition.
      // Say so once per object rather than leave it to be discovered by a user
      // counting records — a guarantee the contract states as MUST, quietly
      // unavailable, is the same invisible failure it was written against.
      // (Sorted reads on such a table keep the caller's own ORDER BY, so only
      // the ties within it reshuffle; this case has nothing at all.)
      if (!this.nondeterministicPagingWarned.has(object)) {
        this.nondeterministicPagingWarned.add(object);
        this.logger.warn(
          `Paged read of '${object}' is NOT deterministic: this driver did not create the table, `
            + 'so it cannot name a unique column to order by, and the query asked for no sort of '
            + 'its own. Walking the pages may serve one row twice and never serve another. '
            + 'Give the query an `orderBy` on a unique column, or declare the '
            + 'object so this driver manages its table.',
        );
      }
    }
    return keys;
  }

  /** The body of `SqlDriver#remoteColumn`; the method's docblock there is its contract. */
  static remoteColumn(this: Pick<FieldMappingHost, 'columnFieldByObject' | 'fieldColumnByObject' | 'isOracle' | 'knex'>, object: string | null | undefined, field: string, fallback: string): string {
    const m = object ? this.fieldColumnByObject[object] : undefined;
    if (!m) return fallback;
    if (m[field]) return m[field];
    // A column the map gives to another field is not this field's column. The
    // name answered instead is no column of the remote table: a filter or a
    // write that names the field is refused before its statement
    // ({@link assertFilterFieldHasRemoteColumn}, {@link assertFieldsHaveRemoteColumn}),
    // and any other door answers what it answers for a field the table has no
    // column for.
    return columnOfAnotherField(this, object!, field, fallback) ? noRemoteColumn(field) : fallback;
  }

  /** The body of `SqlDriver#applyWriteColumnMap`; the method's docblock there is its contract. */
  static applyWriteColumnMap(this: Pick<FieldMappingHost, 'columnFieldByObject' | 'fieldColumnByObject' | 'isOracle' | 'knex'>, object: string, data: any): any {
    const m = this.fieldColumnByObject[object];
    if (!m || !data || typeof data !== 'object') return data;
    const out: any = {};
    for (const [k, v] of Object.entries(data)) {
      if (!m[k] && columnOfAnotherField(this, object, k, k)) {
        if (v === undefined) continue;
        throw fieldWithoutRemoteColumnError(object, k);
      }
      out[m[k] ?? k] = v;
    }
    return out;
  }

  /** The body of `SqlDriver#mapAggregateFunc`; the method's docblock there is its contract. */
  static mapAggregateFunc(func: string): SqlAggregateLowering {
    const lowering = SQL_AGGREGATE_FUNCTIONS.get(func);
    if (lowering !== undefined) return lowering;
    refuseAggregateFunction(func);
  }
}

/**
 * Whether the external object's column map gives the remote column `column` to
 * a field other than `field`. `createdAt` and `updatedAt` resolve to a column
 * spelled as the field they are an alias of, which is the same field. The names
 * are compared as {@link comparesColumnNamesExactly} says.
 */
function columnOfAnotherField(
  host: Pick<FieldMappingHost, 'columnFieldByObject' | 'isOracle' | 'knex'>,
  object: string,
  field: string,
  column: string,
): boolean {
  const fields = host.columnFieldByObject[object];
  const remote = mappedColumn(fields, column, comparesColumnNamesExactly(host));
  const owner = remote === undefined ? undefined : fields?.[remote];
  return owner !== undefined && owner !== field && owner !== column;
}

/**
 * Whether the dialect tells two column names apart that differ in case only,
 * so that `external.columnMap` is matched exactly: the PostgreSQL family
 * (`pg`, `pgnative`, `cockroachdb`) and Oracle, which resolve a quoted name as
 * it is written. SQLite, MySQL, SQL Server and Redshift do not. The ONE place
 * this is decided, for a field on its way to a column and for a row's keys on
 * their way back.
 */
export function comparesColumnNamesExactly(host: Pick<FieldMappingHost, 'isOracle' | 'knex'>): boolean {
  return host.isOracle || (host.knex?.client as { dialect?: string } | undefined)?.dialect === 'postgresql';
}

/**
 * The key of `columnFields` that names `column`, as `columnFields` spells it:
 * the entry of a column map (remote column to field), or the key of a row the
 * remote table answered. With `exact` false it may be spelled in another case,
 * as the dialects that resolve a name without regard to case let it; one
 * spelled exactly wins.
 */
export function mappedColumn(columnFields: Record<string, unknown> | undefined, column: string, exact: boolean): string | undefined {
  if (!columnFields) return undefined;
  if (Object.prototype.hasOwnProperty.call(columnFields, column)) return column;
  if (exact) return undefined;
  let folded = foldedColumns.get(columnFields);
  if (!folded) {
    folded = new Map(Object.keys(columnFields).map((remote) => [remote.toLowerCase(), remote]));
    foldedColumns.set(columnFields, folded);
  }
  return folded.get(column.toLowerCase());
}

/** The case-folded reading of each column map, made once: `formatOutput` asks it for every key of every row. */
const foldedColumns = new WeakMap<Record<string, unknown>, Map<string, string>>();

/** What `remoteColumn` answers for a field without a remote column ends in this, and is no column of the remote table. */
const NO_REMOTE_COLUMN = '__no_remote_column';
const noRemoteColumn = (field: string): string => `${field.slice(0, 40)}${NO_REMOTE_COLUMN}`;

/**
 * Refuse (`INVALID_FIELD` / 400) a write that finds its rows by `fields`, its
 * id or its conflict keys, when one of them has no remote column. Asked before
 * any statement: a statement PostgreSQL refuses also ends the caller's
 * transaction.
 */
export function assertFieldsHaveRemoteColumn(host: { remoteColumn: SqlDriver['remoteColumn'] }, object: string, fields: readonly string[]): void {
  for (const field of fields) {
    if (host.remoteColumn(object, field, field) === noRemoteColumn(field)) throw fieldWithoutRemoteColumnError(object, field);
  }
}

/**
 * Refuse (`INVALID_FILTER` / 400) a filter on a field of an external object
 * that has no remote column, while the filter compiles, for the reason
 * {@link assertFieldsHaveRemoteColumn} gives. `column` is what `remoteColumn`
 * answered for `field`.
 */
export function assertFilterFieldHasRemoteColumn(object: string | null, field: string, column: string, subtree: unknown): void {
  if (column !== noRemoteColumn(field)) return;
  throw withheldFilterError(
    'This filter names a field of an external object that has no remote column. The filter was NOT applied. ' +
      'The field is withheld from the message; the full diagnostic is in the server log.',
    `Field '${field}' of external object '${object}' has no remote column, so a filter cannot name it. The filter was NOT applied. ${NAME_A_COLUMN}`,
    subtree,
  );
}

/**
 * The refusal for a WRITE whose statement the database refused for a field
 * without a remote column. A payload, an id, a conflict key and a filter are
 * refused before the statement; what still gets here is the id of
 * `incrementById`, and a column the driver adds, such as the tenant's. The
 * database stored nothing. `undefined` for any other error.
 */
export function rowsByFieldWithoutRemoteColumnRefusal(
  host: { remoteColumn: SqlDriver['remoteColumn'] },
  object: string,
  fields: readonly string[],
  error: unknown,
): Error | undefined {
  const column = unresolvableColumnNameOf(error)?.split('.').pop();
  if (!column?.endsWith(NO_REMOTE_COLUMN)) return undefined;
  const field = [...fields, 'id', column.slice(0, -NO_REMOTE_COLUMN.length)].find((name) => host.remoteColumn(object, name, name) === column);
  return field === undefined ? undefined : fieldWithoutRemoteColumnError(object, field);
}

/** How an author gives such a field a column. */
const NAME_A_COLUMN =
  "The remote column of that name is mapped to another field in `external.columnMap`. Name this field's own " +
  'column there, or take the entry of the other field out. A field the object declares can also be removed.';

/** A write names, or finds its rows by, a field of an external object that has no remote column of its own: `INVALID_FIELD` / 400. */
function fieldWithoutRemoteColumnError(object: string, field: string): Error {
  const err = new Error(
    `Field '${field}' of external object '${object}' has no remote column, so this write was refused and nothing was stored. ` +
      NAME_A_COLUMN,
  ) as Error & { code?: string; status?: number; field?: string; object?: string };
  err.code = StandardErrorCode.enum.INVALID_FIELD;
  err.status = 400;
  err.field = field;
  err.object = object;
  return err;
}

/**
 * [#31395] Walk a `where` tree for what {@link FieldMappingFacet.primeMssqlGuidColumns}
 * needs: whether any key in it is a text operator (`TEXT_OPERATORS`), and the
 * object of every composed `ReadableIds` leaf in it, added to `objects` (each
 * leaf's subquery compiles its scope against that object's own table).
 * {@link FieldMappingFacet.primeOracleRawUuidColumns} reads the same objects
 * and ignores the answer: one walk names the tables a scope compiles against. Reads
 * plain objects and arrays only; a `Date`, a binary comparand or any other
 * value is a comparand, not a node. Answers whether a text operator was found.
 */
function collectTextMatchObjects(node: unknown, objects: Set<string>): boolean {
  if (isComposedReadableIds(node)) {
    objects.add(readableIdsLeafObject(node));
    return collectTextMatchObjects(node.scope, objects);
  }
  if (Array.isArray(node)) {
    let found = false;
    for (const member of node) found = collectTextMatchObjects(member, objects) || found;
    return found;
  }
  if (node === null || typeof node !== 'object') return false;
  const proto = Object.getPrototypeOf(node);
  if (proto !== Object.prototype && proto !== null) return false;
  let found = false;
  for (const [key, value] of Object.entries(node)) {
    if (TEXT_OPERATORS.has(key)) found = true;
    found = collectTextMatchObjects(value, objects) || found;
  }
  return found;
}
