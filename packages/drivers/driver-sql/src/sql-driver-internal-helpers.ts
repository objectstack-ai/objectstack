// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29520 codemod] The "Internal helpers" section of `SqlDriver`: the bodies of
 * `getKnex`, `getBuilder`, `resolveTenantField`, `isMultiTenantMode`,
 * `applyTenantScope`, `readableIdsSubquery`, `injectTenantOnInsert`,
 * `auditMissingTenant` moved out of `sql-driver.ts` whole (split
 * by #29598 and #30249). `fixedReadLeafSubquery` (ADR-0155 D2) was written
 * here, a private method's body with its docblock, beside the subquery it
 * mirrors.
 *
 * A MOVE, not a redesign. {@link InternalHelpersFacet} is a stateless facet of `SqlDriver`
 * (ruling 6624345766): each static method of it is the body of the `SqlDriver`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `SqlDriver`.
 *
 * The bodies reach the class through {@link InternalHelpersHost}: exactly the
 * `SqlDriver` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `internalHelpersHost` in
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

import type { ComposedReadableIds, DriverOptions, FixedReadLeaf } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import { resolveTenancyPosture } from '@objectstack/types';
import { postureEnforcesWall } from '@objectstack/spec/security';
import type { Knex } from 'knex';
import type { SqlDriver } from './sql-driver.js';
import { eachIdOnce, fixedInnerReadPredicates, holdsJoinableLeaf, insideSubquery, isAskedPerRecord } from './fixed-read-leaf-compile.js';
import { castFixedReadLeafColumn, fixedReadLeafKeyReading, refuseFixedReadLeafKey } from './fixed-read-leaf-key-type.js';
import { oracleUuidRawProjection } from './sql-driver-oracle-dialect.js';
import { binaryUuidProjection, refuseUnreadMysqlKey } from './mysql-binary-uuid.js';
import { isBinaryUuidColumn, keyColumnsWereRead } from './sql-driver-federated-key-text.js';
import { longListTest } from './sql-driver-in-list-ceiling.js';
import { readableIdsLeafObject } from './readable-ids-leaf-object.js';
import { forObject } from './builder-object.js';

/** What a fixed-read leaf's `$in` arm says of the outer column the subquery is compared with. */
export interface FixedReadLeafOuter {
  /** The outer object (the filter compiler's coercion key), `null` when unknown. */
  readonly object: string | null;
  /** The outer column, as the statement spells it. */
  readonly column: string;
  /** The driver named as the evaluator in a PostgreSQL no-reading refusal (`refuseFixedReadLeafKey`). */
  readonly evaluator?: string;
  /** PostgreSQL: the caller's transaction, on whose connection the key type is read (`fixedReadLeafKeyReading`). */
  readonly transaction?: unknown;
  /**
   * Oracle: the outer column is a `RAW(16)` uuid column, the same reading
   * (`oracleRawUuidFieldsByObject`, same object and field) that makes the
   * list bind its members as `HEXTORAW(?)`.
   */
  readonly oracleRawUuid?: boolean;
  /** The statement answers records and counts none (`answersRecords`), or the leaf is one arm of several (`besideAnotherArm`): MySQL reads the grants as they stand. */
  readonly records?: boolean;
}

/**
 * The `SqlDriver` members the bodies of {@link InternalHelpersFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface InternalHelpersHost {
  applyFilters: SqlDriver['applyFilters'];
  applyTenantScope: SqlDriver['applyTenantScope'];
  getBuilder: SqlDriver['getBuilder'];
  isMultiTenantMode: SqlDriver['isMultiTenantMode'];
  readonly isOracle: SqlDriver['isOracle'];
  readonly knex: SqlDriver['knex'];
  readonly logger: SqlDriver['logger'];
  readonly physicalSchemaByObject: SqlDriver['physicalSchemaByObject'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  remoteColumn: SqlDriver['remoteColumn'];
  resolveTenantField: SqlDriver['resolveTenantField'];
  readonly tenantAuditWarned: SqlDriver['tenantAuditWarned'];
  readonly tenantFieldByTable: SqlDriver['tenantFieldByTable'];
}

/** The bodies of the "Internal helpers" section of `SqlDriver`: a stateless facet, called by the class's stubs. */
export class InternalHelpersFacet {
  /** The body of `SqlDriver#getKnex`; the method's docblock there is its contract. */
  static getKnex(this: Pick<InternalHelpersHost, 'knex'>): Knex {
    return this.knex;
  }

  /** The body of `SqlDriver#getBuilder`; the method's docblock there is its contract. */
  static getBuilder(this: Pick<InternalHelpersHost, 'knex' | 'physicalSchemaByObject' | 'physicalTableByObject'>, object: string, options?: DriverOptions) {
    // Federation (ADR-0015): an external object resolves to its remote table
    // (`external.remoteName`, optionally schema-qualified). Managed objects miss
    // both maps, so this is `this.knex(object)` — unchanged. `.withSchema()` is
    // applied on the builder (not via `knex.withSchema().from()`) so the builder
    // type is identical to the managed path for every downstream caller.
    const physical = this.physicalTableByObject[object] ?? object;
    let builder = this.knex(physical);
    const remoteSchema = this.physicalSchemaByObject[object];
    if (remoteSchema) {
      builder = builder.withSchema(remoteSchema);
    }
    if (options?.transaction) {
      builder = builder.transacting(options.transaction as Knex.Transaction);
    }
    // [#43022] A remote table does not name the object, not even one spelled like
    // it: several objects may be bound to it.
    if (this.physicalTableByObject[object] !== undefined) builder = forObject(builder, object);
    return builder;
  }

  /** The body of `SqlDriver#resolveTenantField`; the method's docblock there is its contract. */
  static resolveTenantField(this: Pick<InternalHelpersHost, 'tenantFieldByTable'>, object: string): string | null {
    const tableName = StorageNameMapping.resolveTableName({ name: object } as any);
    const cached =
      this.tenantFieldByTable[tableName] ?? this.tenantFieldByTable[object];
    return cached ?? null;
  }

  /** The body of `SqlDriver#isMultiTenantMode`; the method's docblock there is its contract. */
  static isMultiTenantMode(): boolean {
    return postureEnforcesWall(resolveTenancyPosture());
  }

  /** The body of `SqlDriver#applyTenantScope`; the method's docblock there is its contract. */
  static applyTenantScope(this: Pick<InternalHelpersHost, 'remoteColumn' | 'resolveTenantField'>, builder: Knex.QueryBuilder, object: string, options?: DriverOptions): Knex.QueryBuilder {
    const tenantId = options?.tenantId;
    if (tenantId === undefined || tenantId === null || tenantId === '') return builder;
    const declared = this.resolveTenantField(object);
    if (!declared) return builder;
    // [#43020] The column the predicate names is the one the object's
    // `external.columnMap` reads the field from, as WHERE, ORDER BY and the
    // by-id doors resolve every other field. An object without a map gets the
    // field itself. ⛔ Never skip the predicate because the map names no column
    // for the tenant field: the database then refuses the statement. The local is
    // called `tenantField` because `check:tenant-chokepoint` knows it by that name.
    const tenantField = this.remoteColumn(object, declared, declared);
    // [ADR-0105 D2 / #3623] Union tenant scope: under the `group` posture the
    // engine threads the caller's whole membership set as `tenantIds`, and the
    // native wall widens to `IN (...)` — the SAME union the Layer 0
    // authorization wall enforces above. Equality here would AND under that
    // union and collapse group reads to active-org reach. A malformed or
    // empty set falls through to the equality path: fail toward isolation,
    // never toward exposure. Insert-side injection (injectTenantOnInsert)
    // deliberately keeps `tenantId` — the active org is the write target (D5).
    const rawIds = options?.tenantIds;
    const tenantIds = Array.isArray(rawIds)
      ? rawIds.filter((v: unknown) => typeof v === 'string' && v !== '')
      : [];
    if (tenantIds.length > 0) {
      return builder.whereIn(tenantField, tenantIds.map(String));
    }
    // `tenantField = :tenantId`, and nothing else. [ADR-0131 D1, D14] NULL is not an
    // owner: an organization-less row is no tenant's, so no tenant scope reaches
    // it. The v17 reading (#2734) added an `OR field IS NULL` arm here, under
    // which such a row stood for platform state; ADR-0131 replaced that reading
    // (D2, D6, D7) and the 18.x upgrade ceremony retired the rows it served: a
    // certified database holds no NULL organization, a fresh install never
    // writes one, and a v17 database is refused at boot until it is certified.
    // A composition that registers no organization object can still write
    // organization-less rows, and it never reaches this line with a tenant: no
    // session, guest or system write there carries an organization.
    return builder.where(tenantField, String(tenantId));
  }

  /**
   * The body of `SqlDriver#readableIdsSubquery`; the method's docblock there is its contract.
   *
   * **PostgreSQL, where the leaf is asked of each record (#48569).** Beside
   * another arm of an `$or`, or under `$not` (`askedPerRecord`), the subquery
   * also carries `COALESCE(id, id) = id`: true for every key, so the ids are the
   * same. It is there for the planner. PostgreSQL cannot make a join of
   * `a OR field IN (SELECT id …)`. It tests the ids against a hash table only
   * while it expects them to fit in `work_mem` times `hash_mem_multiplier`; past
   * that it walks the whole list for every record, and a page does not come
   * back. How many it expects follows from the caller's own condition: one
   * letter, or a value most records hold, over some hundred thousand related
   * records crossed that line. For a comparison of
   * two expressions it has no statistics and takes a fixed guess (0.5 percent),
   * so the line moves about 200 times further out. ⛔ Do not drop it as a
   * tautology, and ⛔ do not write it as `id = id`, which PostgreSQL reads as
   * `id IS NOT NULL`: `readable-ids-beside-another-arm-48569.test.ts` reads the
   * plan. The hash table itself is built in memory whatever was expected.
   *
   * ⛔ Not where the leaf stands alone or under `AND`. There PostgreSQL runs it
   * as a join, and a guess 200 times too low could choose the wrong one.
   *
   * The same holds inside the subquery, where its own condition holds another
   * leaf that can be a join (the company of the contact). So there the subquery is closed first and
   * the predicate stands outside it:
   *
   * ```sql
   * SELECT id FROM (SELECT id FROM person WHERE … OFFSET 0) AS readable
   *  WHERE COALESCE(id, id) = id
   * ```
   *
   * `OFFSET 0` takes no row away. It keeps PostgreSQL from merging the two
   * levels, so the inner joins are chosen by the real estimate. ⛔ Not for a
   * condition without such a leaf (`holdsJoinableLeaf`): closing it costs the
   * parallel scan.
   */
  static readableIdsSubquery(this: Pick<InternalHelpersHost, 'applyFilters' | 'applyTenantScope' | 'getBuilder' | 'knex' | 'remoteColumn'>, leaf: ComposedReadableIds, options?: DriverOptions): Knex.QueryBuilder {
    // [ADR-0139 D3] The parent's storage name, as every other read of it is addressed (`readable-ids-leaf-object.ts`).
    const parent = readableIdsLeafObject(leaf);
    const key = this.remoteColumn(parent, 'id', 'id');
    const sub = this.getBuilder(parent).select(key);
    this.applyTenantScope(sub, parent, options);
    if (leaf.scope !== undefined) this.applyFilters(sub, leaf.scope, insideSubquery(options));
    // [#48569] True for every key: it keeps PostgreSQL's planner hashing the ids (docblock above).
    if (isAskedPerRecord(options) && (this.knex.client as { dialect?: string }).dialect === 'postgresql') {
      // Another leaf in there can be a join: close the subquery first, so the predicate does not move its estimate.
      const guarded: Knex.QueryBuilder = holdsJoinableLeaf(leaf.scope)
        ? this.knex.select(key).from(sub.offset(this.knex.raw('0') as unknown as number).as('readable'))
        : sub;
      return guarded.whereRaw('COALESCE(??, ??) = ??', [key, key, key]);
    }
    return sub;
  }

  /**
   * The body of `SqlDriver#fixedReadLeafSubquery`, a private method, with its
   * docblock: [ADR-0155 D2, D4] the subquery a fixed-read leaf compiles to,
   * which the `$in` arm of `applyFilterCondition` embeds as `field IN (…)`:
   *
   * ```sql
   * SELECT record_id FROM sys_record_share
   *  WHERE object_name = ? AND recipient_type = ? AND recipient_id = ?
   *    [AND access_level IN (?, …)]            -- the write form (③ ruled A)
   *    AND record_id IS NOT NULL AND record_id <> ''
   * ```
   *
   * The table, the column and every predicate are the leaf's own description
   * (`fixedInnerReadPredicates`), every value bound. On Oracle, which stores
   * `''` as NULL, the guard is `IS NOT NULL` alone.
   *
   * - **A long set (ADR-0172 D3).** Each `IN (?, …)` longer than
   *   `LONG_LIST_MEMBERS` is one bound value on PostgreSQL and SQLite, so a
   *   person's units never meet the values a statement may bind
   *   (`longListTest`, `sql-driver-in-list-ceiling.ts`).
   * - **PostgreSQL's spelling of `record_id <> ''` (#45995).** There the guard's
   *   second half is `NULLIF(record_id, ?) = record_id`: true for the same rows,
   *   with the same one bound value. It is spelled so for the planner. PostgreSQL
   *   tests `id IN (SELECT …)` against a hash table only while it expects the ids
   *   to fit in `work_mem` times `hash_mem_multiplier`; past that it walks the
   *   whole list for every record of the outer table, and a count does not come
   *   back. It knows that nearly every row passes `<> ''`, so at the default
   *   settings a person with about 170,000 grants on one object crossed that line.
   *   For a comparison of two expressions it has no statistics and takes a fixed
   *   guess (0.5 percent), so the line moves about 200 times further out. ⛔ Do not
   *   simplify it back to `<>`: `fixed-read-leaf-many-shares-45995.test.ts` reads
   *   the plan. The hash table itself is built in memory whatever was expected.
   * - **No tenant scope (ADR-0155 ① ruled A).** ⛔ No `applyTenantScope` on
   *   this builder: today's read of the table carries none, and the subquery
   *   carries none either. `scripts/check-tenant-chokepoint.mjs` records the
   *   absence as an exemption citing that ruling. The OUTER statement's wall is
   *   untouched: it is applied to the outer builder as on every read. Unlike
   *   `readableIdsSubquery` above, which IS walled (ADR-0139 D3): the two
   *   differ on purpose.
   * - **Same datasource.** The table is resolved by `getBuilder`, on this
   *   driver, as a read of it is; the engine's seam refuses an object bound to
   *   another datasource before any driver is called.
   * - **One statement.** No transaction of its own (it is part of the outer
   *   statement), no cap, no ordering, ⛔ no `EXISTS`, no correlation, no join.
   * - **The outer key's type (O2, ruled A).** `outer` names the object and the
   *   column the subquery is compared with. On PostgreSQL, where that column's
   *   base type is not text, the projection is `record_id` cast to it, as the
   *   catalog read primed it (`fixed-read-leaf-key-type.ts`), so an integer or
   *   uuid key answers the rows today's list answers. A text key or any
   *   other dialect projects `record_id` as before. On PostgreSQL a table
   *   with NO reading (no door primed it, the catalog read failed or found
   *   no relation; in a transaction it is read on that transaction's
   *   connection, `outer.transaction`) is refused, ADR-0139 D3's
   *   envelope (`INTERNAL_ERROR` / 500, logged once), ⛔ never compiled
   *   uncast: a `character(n)` key would miss a padded grant silently (D2).
   * - **Oracle, a `RAW(16)` uuid key (O2, ruling A carried to Oracle).** Where
   *   `outer.oracleRawUuid` says the list binds its members as `HEXTORAW(?)`,
   *   the projection is the same conversion over the column, behind the
   *   list's own gate (`oracleUuidRawProjection`): a grant `UUID_TEXT` admits
   *   is the 16 bytes the list binds; any other grant fails the statement
   *   (ORA-01465), as the list refuses it before SQL.
   *   Any other Oracle key projects `record_id` as before (a `NUMBER` key
   *   converts it the way it converts the list's text binds). Oracle has no
   *   no-reading refusal: an unprimed key compiles as the list's text binds do.
   * - **MySQL, a `BINARY(16)` uuid key (#43139).** The same again: a grant that
   *   is uuid text is the 16 bytes the list binds, any other fails the
   *   statement (`binaryUuidProjection`). An external table with no reading is
   *   refused as on PostgreSQL, whatever its key.
   * - **MySQL, each id once (#46742).** In a statement that counts, the read
   *   above stands there in a derived table that holds each id once (`eachIdOnce`,
   *   `fixed-read-leaf-compile.ts`), because MySQL can count a record once per
   *   grant that names it. A statement that answers records, and a leaf beside
   *   another arm of an `$or` (`outer.records`), keep the plain read.
   */
  static fixedReadLeafSubquery(this: Pick<InternalHelpersHost, 'getBuilder' | 'isOracle' | 'knex' | 'logger' | 'physicalSchemaByObject' | 'physicalTableByObject'>, leaf: FixedReadLeaf, outer?: FixedReadLeafOuter): Knex.QueryBuilder {
    const read = fixedInnerReadPredicates(leaf, { emptyStringIsNull: this.isOracle });
    let projection: string | Knex.Raw = read.column;
    // [ADR-0155 O2] PostgreSQL only: the physical table as `getBuilder`
    // addresses it, the key the prime recorded under. No reading is refused,
    // never compiled uncast (a `character(n)` key would miss silently).
    if ((this.knex.client as { dialect?: string }).dialect === 'postgresql') {
      const object = outer?.object ?? null;
      const column = outer?.column ?? read.column;
      const reading = object === null
        ? { kind: 'unread' as const }
        : fixedReadLeafKeyReading(this.knex.client, this.physicalSchemaByObject[object], this.physicalTableByObject[object] ?? object, column, outer?.transaction);
      if (reading.kind === 'unread' || reading.kind === 'unspellable') {
        throw refuseFixedReadLeafKey(outer?.evaluator ?? 'driver-sql', leaf, object, column, reading.kind, this.logger, this.knex.client);
      }
      if (reading.kind === 'cast') projection = castFixedReadLeafColumn(this.knex, read.column, reading.cast);
    }
    // [ADR-0155 O2, ruling A carried to Oracle] A RAW(16) uuid key: the list's `HEXTORAW` conversion over the column.
    if (this.isOracle && outer?.oracleRawUuid === true) projection = oracleUuidRawProjection(this.knex, read.column);
    // [#43139] MySQL's uuid kept as bytes: the list's conversion over the column.
    if ((this.knex.client as { dialect?: string }).dialect === 'mysql' && outer?.object && this.physicalTableByObject[outer.object] !== undefined) {
      if (!keyColumnsWereRead(this.knex.client, outer.object)) {
        throw refuseUnreadMysqlKey(outer.evaluator ?? 'driver-sql', leaf, outer.object, outer.column, this.logger, this.knex.client);
      }
      if (isBinaryUuidColumn(this.knex.client, outer.object, outer.column)) {
        projection = this.knex.raw('? as ??', [binaryUuidProjection(this.knex, read.column), read.column]);
      }
    }
    const inner = this.getBuilder(read.table).select(projection);
    for (const [column, value] of read.equals) inner.where(column, value);
    for (const [column, values] of read.memberOf) {
      // [ADR-0172 D3] A long set of units is one bound value on PostgreSQL and SQLite.
      const long = longListTest(inner, { sql: '??', bindings: [column] }, values, false);
      if (long) inner.whereRaw(long.sql, long.bindings);
      else inner.whereIn(column, [...values]);
    }
    inner.whereNotNull(read.column);
    if (read.notEmpty) {
      // [#45995] The same rows on PostgreSQL, spelled so that its planner keeps hashing the ids (docblock above).
      if ((this.knex.client as { dialect?: string }).dialect === 'postgresql') inner.whereRaw('NULLIF(??, ?) = ??', [read.column, '', read.column]);
      else inner.where(read.column, '<>', '');
    }
    const countsOnMysql = (this.knex.client as { dialect?: string }).dialect === 'mysql' && outer?.records !== true;
    return countsOnMysql ? eachIdOnce(this.knex, inner, read.column, typeof projection === 'string') : inner;
  }

  /** The body of `SqlDriver#injectTenantOnInsert`; the method's docblock there is its contract. */
  static injectTenantOnInsert(this: Pick<InternalHelpersHost, 'resolveTenantField'>, object: string, row: Record<string, any>, options?: DriverOptions): void {
    const tenantId = options?.tenantId;
    if (tenantId === undefined || tenantId === null || tenantId === '') return;
    const field = this.resolveTenantField(object);
    if (!field) return;
    if (row[field] === undefined || row[field] === null || row[field] === '') {
      row[field] = String(tenantId);
    }
  }

  /** The body of `SqlDriver#auditMissingTenant`; the method's docblock there is its contract. */
  static auditMissingTenant(this: Pick<InternalHelpersHost, 'isMultiTenantMode' | 'logger' | 'resolveTenantField' | 'tenantAuditWarned'>, object: string, op: 'create' | 'update' | 'delete' | 'bulkCreate' | 'bulkDelete' | 'updateMany' | 'deleteMany' | 'upsert', options?: DriverOptions, insertRows?: readonly unknown[]): void {
    if (process.env.OS_TENANT_AUDIT === '0') return;
    if (options?.bypassTenantAudit === true) return;
    // A write that DID carry its tenant is the case this audit has nothing to
    // say about, and it is the overwhelmingly common one — so it exits here,
    // before the posture read below. Ordering only (both guards are pure
    // predicates over independent facts); it is what makes `isMultiTenantMode()`
    // affordable as a live read now that it no longer memoises (#5262).
    const tenantId = options?.tenantId;
    if (tenantId !== undefined && tenantId !== null && tenantId !== '') return;
    // Only meaningful in multi-tenant deployments. Single-tenant stacks have no
    // tenant isolation, yet the kernel now ALWAYS provisions an `organization_id`
    // column (its existence is decoupled from the tenant flag). Column presence
    // alone therefore no longer implies "tenant-scoped" — without this gate every
    // system/sudo write (e.g. the notification/http delivery dispatchers' claim
    // updates) would spam a meaningless warning on single-tenant boots.
    if (!this.isMultiTenantMode()) return;
    const field = this.resolveTenantField(object);
    if (!field) return;
    // Empty is spelled as `injectTenantOnInsert` spells it: a row it would
    // stamp is a row that does not carry its organization.
    const carriesTenant = (row: unknown): boolean => {
      const value = row && typeof row === 'object' ? (row as Record<string, unknown>)[field] : undefined;
      return value !== undefined && value !== null && value !== '';
    };
    if (insertRows !== undefined && insertRows.length > 0 && insertRows.every(carriesTenant)) return;
    const key = `${object}:${op}`;
    if (this.tenantAuditWarned.has(key)) return;
    this.tenantAuditWarned.add(key);
    this.logger.warn(
      `[tenant-audit] ${op} on tenant-scoped object "${object}" without options.tenantId — the statement is not confined to one organization. `
        + 'If the write belongs to one organization, run it in that organization\'s context (an ExecutionContext carrying its organization); '
        + 'the row\'s own organization column does not scope an update or a delete. '
        + 'If it crosses organizations on purpose (a platform admin the organization wall exempts, or a system job over every organization), '
        + 'nothing needs fixing: the caller declares it with bypassTenantAudit:true, which also silences this line.',
      { object, op, tenantField: field },
    );
  }
}
