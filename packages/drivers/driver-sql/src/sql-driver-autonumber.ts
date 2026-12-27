// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25521 cut 11] The autonumber sequence path of `SqlDriver`: the counter
 * read-and-advance `getNextSequenceValue`, the per-row fill
 * `fillAutoNumberFields`, the issue-ahead door `issueAutonumbers`, the
 * bootstrap reading `maxAutonumberCounter`, and the #5495 collision re-seed
 * (`collidingAutoNumberReservations`, `resyncSequenceToDataMax`). They moved
 * out of `sql-driver.ts` whole.
 *
 * Added since: inside a caller's transaction `fillAutoNumberFields` looks a
 * number up before the write (#44558).
 *
 * A MOVE, not a redesign. Each function below is the body of the `SqlDriver`
 * method of the same name as it stood, re-indented one level and otherwise
 * unedited: the same counter key, the same tenant bucket, the same lock, the
 * same bootstrap and the same re-seed.
 *
 * What did NOT move, and why:
 *
 *  - `ensureSequencesTable` and `ensureSequencesKeyHashShape` write the
 *    driver's fields, and the series keeps a body that writes `this` in the
 *    class.
 *  - `autoNumberValueExists` and `scanMaxNumericTail` each hold a
 *    tenant-column predicate that `check:tenant-chokepoint`'s ADR-0131 D8 rule
 *    counts, and that gate scans the driver files, not this module.
 *  - The small members the sequence-semantics block names (the counter key,
 *    the tenant bucket, the table definition and the two getters) and
 *    `attemptWithoutPoisoning` pay nothing to move.
 *
 * ## How the moved bodies reach the class
 *
 * The shape the other seam modules apply, after #23050. The class keeps every
 * method, because the published `dist/*.d.ts` lists each one's name,
 * docblock and position. `TursoDriver` overrides `getNextSequenceValue`,
 * `autoNumberValueExists` and `resyncSequenceToDataMax`, and each override
 * calls `super` on its local path. Each body is now one literal of exactly the
 * {@link AutonumberHost} members that method reads, plus a `.call`. The five
 * `async` methods are no longer `async`: each returns the moved function's own
 * promise. `maxAutonumberCounter` reads no member, so its method calls the
 * function directly.
 *
 * Methods go as closures that call them on the driver at call time, so a
 * subclass override is still the one a body reaches: `fillAutoNumberFields`
 * reaches `TursoDriver`'s `getNextSequenceValue`, and
 * `collidingAutoNumberReservations` and `issueAutonumbers` reach its
 * `autoNumberValueExists` and `resyncSequenceToDataMax`, as they did when
 * they called `this.…`. A test spy on the instance is reached the same way. The fields `autoNumberFields`,
 * `issuedAutoNumbers`, `knex`, `physicalTableByObject` and
 * `sequencesHasKeyHash` go as GETTERS, so each read happens when the body
 * makes it, as it did on the class.
 *
 * The one module-level declaration the bodies read that is not imported from
 * elsewhere stays in `sql-driver.ts`: `SEQUENCES_TABLE`. It gained `export`
 * there and is imported here, because `ensureSequencesTable`,
 * `ensureSequencesKeyHashShape` and the `sequencesTableName` getter still read
 * it. The module cycle is evaluation-safe because the value import is read
 * only inside a function body, never while the two modules are first
 * evaluated. `index.ts` re-exports nothing from this module, so the published
 * surface does not move.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import { missingFieldValues, readAutonumberCounter, renderAutonumber } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import { isUniqueViolationError, uniqueViolationColumn } from '@objectstack/types';
import type { Knex } from 'knex';
import { GLOBAL_TENANT } from './schema-drift.js';
import { lockConflictRefusal } from './sql-driver-lock-conflict.js';
import { AUTONUMBER_COLLISION_RETRIES } from './sql-driver-top-level.js';
import type { AutoNumberReservation, SqlDriver } from './sql-driver.js';
import { SEQUENCES_TABLE } from './sql-driver.js';

/**
 * The `SqlDriver` members the functions below read — every one of them, and
 * no other; each function's `this` is the `Pick` of the members IT reads. Each
 * is typed AS the class member (an indexed access on the class), so a change
 * to a member's signature on the class is a change here too, and naming a
 * member the class does not have is a compile error. See the module header
 * for which members are getters.
 */
export interface AutonumberHost {
  attemptWithoutPoisoning: SqlDriver['attemptWithoutPoisoning'];
  autoNumberCounterKey: SqlDriver['autoNumberCounterKey'];
  readonly autoNumberFields: SqlDriver['autoNumberFields'];
  autoNumberValueExists: SqlDriver['autoNumberValueExists'];
  collidingAutoNumberReservations: SqlDriver['collidingAutoNumberReservations'];
  ensureSequencesTable: SqlDriver['ensureSequencesTable'];
  fillAutoNumberFields: SqlDriver['fillAutoNumberFields'];
  getNextSequenceValue: SqlDriver['getNextSequenceValue'];
  injectTenantOnInsert: SqlDriver['injectTenantOnInsert'];
  readonly isMysql: SqlDriver['isMysql'];
  readonly issuedAutoNumbers: SqlDriver['issuedAutoNumbers'];
  readonly knex: SqlDriver['knex'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  resolveSequenceTenantId: SqlDriver['resolveSequenceTenantId'];
  resyncSequenceToDataMax: SqlDriver['resyncSequenceToDataMax'];
  scanMaxNumericTail: SqlDriver['scanMaxNumericTail'];
  sequenceKeyHash: SqlDriver['sequenceKeyHash'];
  readonly sequencesHasKeyHash: SqlDriver['sequencesHasKeyHash'];
}

/** The body of `SqlDriver#getNextSequenceValue`; the method's docblock there is its contract. */
export async function getNextSequenceValue(this: Pick<AutonumberHost, 'attemptWithoutPoisoning' | 'ensureSequencesTable' | 'isMysql' | 'knex' | 'resolveSequenceTenantId' | 'scanMaxNumericTail' | 'sequenceKeyHash' | 'sequencesHasKeyHash'>, object: string, tableName: string, field: string, prefix: string, tenantField: string | null, tenantId: string | null, parentTrx?: Knex.Transaction, scope = '', suffix = ''): Promise<number> {
  // Pass the caller's transaction so a cold-cache first write inside a batch
  // transaction ensures the table on the right connection instead of dead-
  // locking on a second one (SQLite pool max=1). `initObjects` normally warms
  // this up front, making the call a no-op — this only bites the lazy path.
  // The bucket first: an organization-less row on a tenant table is refused
  // here (ADR-0131 D9), before the lazy DDL below or any counter read.
  const resolvedTenantId = this.resolveSequenceTenantId(tenantField, tenantId, tableName, field);
  await this.ensureSequencesTable(parentTrx);
  if (scope !== '' && !this.sequencesHasKeyHash) {
    // The legacy sequences table could not be migrated to the key_hash shape,
    // so it cannot represent per-scope counters. Fail with a clear, actionable
    // message instead of corrupting the single legacy counter.
    throw new Error(
      `Cannot generate a per-scope autonumber for "${object}.${field}": the ` +
        `${SEQUENCES_TABLE} table is still the legacy shape. ` +
        `Migrate it to the key_hash shape before using date/{field}/per-parent formats.`,
    );
  }
  // `scope` (rendered date/field prefix, boundary-delimited) gives each
  // period/group its own counter; '' keeps the single global counter for
  // fixed-prefix formats. `prefix` is the full rendered prefix used to
  // bootstrap from existing data. The row is keyed by a hash of the composite;
  // on an un-migrated legacy table only fixed-prefix (scope '') reaches here,
  // so fall back to the original `(object, tenant_id, field)` key for it.
  const key = this.sequencesHasKeyHash
    ? { key_hash: this.sequenceKeyHash(tableName, resolvedTenantId, field, scope) }
    : { object: tableName, tenant_id: resolvedTenantId, field };
  const insertRow = this.sequencesHasKeyHash
    ? { ...key, object: tableName, tenant_id: resolvedTenantId, field, scope }
    : { ...key };

  const runner: Knex | Knex.Transaction = parentTrx ?? this.knex;

  // ## The cold seed is idempotent and comes BEFORE the locking read (#31608)
  //
  // The seed used to be speculative: `SELECT … FOR UPDATE` on the missing
  // row, then an INSERT, recovering from the loser's unique violation. On
  // MySQL 8 (InnoDB, REPEATABLE READ) that order deadlocks by construction —
  // measured: the locking read on a missing key takes a next-key lock on the
  // gap (`lock_mode X` on the supremum), gap locks do not conflict with each
  // other, so every cold writer holds one, and each INSERT then waits on the
  // others' gap lock for its insert intention. InnoDB answers
  // `ER_LOCK_DEADLOCK` and rolls back the victim's WHOLE transaction, not to
  // the savepoint (`ROLLBACK TO SAVEPOINT` then answers
  // `ER_SP_DOES_NOT_EXIST`, which knex's MySQL client swallows). The recovery
  // statements ran on regardless, in autocommit: the `FOR UPDATE` lock ended
  // with its own statement, and
  // every victim read the winner's counter and wrote the same `last_value + 1`
  // — a lost update, issued as duplicate numbers.
  //
  // So: a plain read decides whether the row exists; a missing row is seeded
  // by an idempotent INSERT, which a concurrent seeder never turns into an
  // error and which no gap lock precedes; and only THEN is the row locked, by
  // which point it exists, so the cold path is the warm path.
  //
  //  - Postgres and SQLite: `ON CONFLICT DO NOTHING`. The conflict target is
  //    left out on purpose: `ON CONFLICT (cols)` raises `42P10` against the
  //    interim four-column key an incomplete `ensureSequencesKeyHashShape`
  //    migration leaves (see `attemptWithoutPoisoning`); the bare form matches
  //    whichever unique key the table has.
  //  - MySQL: a no-op `ON DUPLICATE KEY UPDATE`, NOT `INSERT IGNORE`. Measured
  //    on 8.0 at 16 cold writers: `INSERT IGNORE` takes a SHARED lock on the
  //    duplicate, two losers holding it each wait to upgrade it for the
  //    `FOR UPDATE` below, and InnoDB rolls one back (8 to 14 deadlocks a
  //    burst). `ON DUPLICATE KEY UPDATE` takes the EXCLUSIVE lock at once, so
  //    the losers queue behind the seeder: 0 deadlocks. It also leaves every
  //    other error loud, where `IGNORE` downgrades them to warnings.
  const issue = (): Promise<number> =>
    runner.transaction(async (trx) => {
      const present = await trx(SEQUENCES_TABLE).where(key).first();
      if (!present) {
        const seedMax = await this.scanMaxNumericTail(
          trx,
          tableName,
          field,
          prefix,
          tenantField,
          resolvedTenantId === GLOBAL_TENANT ? null : resolvedTenantId,
          suffix,
        );
        const seed = trx(SEQUENCES_TABLE).insert({ ...insertRow, last_value: seedMax }).onConflict();
        await (this.isMysql ? seed.merge({ object: trx.ref('object') }) : seed.ignore());
      }

      // Lock the row (no-op on SQLite, real lock on Postgres/MySQL).
      //
      // Under a savepoint, so a lock-level failure on Postgres — deadlock
      // (40P01), lock/statement timeout (55P03/57014) — does not turn into a
      // `25P02` from the fallback SELECT and mask the real error. A failure
      // that rolled back the whole transaction has no fallback: nothing the
      // SELECT below reads would be locked any more, and its UPDATE would
      // autocommit outside any transaction.
      let existing: any;
      const locked = await this.attemptWithoutPoisoning(trx, (scoped) =>
        scoped(SEQUENCES_TABLE).where(key).forUpdate().first(),
      );
      if (locked.ok) {
        existing = locked.value;
      } else {
        if (rollsBackWholeTransaction(locked.error)) throw locked.error;
        // Fall back to a plain SELECT then rely on transaction isolation.
        existing = await trx(SEQUENCES_TABLE).where(key).first();
      }
      if (!existing) {
        throw new Error(
          `Cannot issue autonumber "${object}.${field}": its counter row in ${SEQUENCES_TABLE} ` +
            `was seeded but is gone (deleted while this number was being issued).`,
        );
      }

      const next = Number(existing.last_value) + 1;
      await trx(SEQUENCES_TABLE).where(key).update({ last_value: next, updated_at: this.knex.fn.now() });
      return next;
    });

  // ⛔ Never retried inside a caller's transaction: the deadlock already rolled
  // that transaction back, and the caller's earlier writes with it, so
  // anything issued after it would autocommit outside the caller's unit of
  // work. The caller retries its whole unit.
  // [#42843] Here and past the last attempt below, a lost lock is a `LOCK_CONFLICT`.
  try {
    return await (parentTrx ? issue() : issueOwningTransaction(issue));
  } catch (error) {
    throw lockConflictRefusal(error) ?? error;
  }
}

/**
 * How many times an issue the driver owns the transaction of is attempted when
 * the server rolled that transaction back. Each retry starts from nothing, so
 * it cannot double-issue; the bound only keeps a pathological lock storm from
 * spinning forever, and then the server's own error is what surfaces.
 */
const WHOLE_ISSUE_ATTEMPTS = 5;

/** Run `issue` (a whole transaction the driver owns), again while the server rolls it back. */
async function issueOwningTransaction(issue: () => Promise<number>): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await issue();
    } catch (error) {
      if (attempt >= WHOLE_ISSUE_ATTEMPTS || !rollsBackWholeTransaction(error)) throw error;
    }
  }
}

/**
 * Did the server roll back the WHOLE transaction, savepoints included?
 *
 * MySQL's `ER_LOCK_DEADLOCK` (errno 1213) does (measured on 8.0: a later
 * `ROLLBACK TO SAVEPOINT` answers `ER_SP_DOES_NOT_EXIST`, and later statements
 * autocommit). knex's MySQL client swallows that savepoint error and rejects
 * with the deadlock itself, so the deadlock is what reaches this check. Postgres's deadlock (`40P01`) and lock timeouts abort only the
 * current savepoint, which `attemptWithoutPoisoning` already recovers, so they
 * are not this class and keep their existing handling.
 */
function rollsBackWholeTransaction(error: unknown): boolean {
  const e = error as { code?: unknown; errno?: unknown } | null;
  return !!e && (e.code === 'ER_LOCK_DEADLOCK' || e.errno === 1213);
}

/** The body of `SqlDriver#fillAutoNumberFields`; the method's docblock there is its contract. */
export async function fillAutoNumberFields(this: Pick<AutonumberHost, 'autoNumberFields' | 'autoNumberValueExists' | 'getNextSequenceValue' | 'physicalTableByObject' | 'resyncSequenceToDataMax'>, object: string, row: Record<string, any>, options?: DriverOptions): Promise<AutoNumberReservation[]> {
  // Scan/seed the physical (remote) table for an external object; managed
  // objects fall through to the storage-mapped name. Config lookup stays
  // keyed by object name (matching initObjects/registerExternalObject).
  const tableName = this.physicalTableByObject[object] ?? StorageNameMapping.resolveTableName({ name: object } as any);
  const cfgs = this.autoNumberFields[object] || this.autoNumberFields[tableName];
  if (!cfgs || cfgs.length === 0) return [];
  const reservations: AutoNumberReservation[] = [];
  const parentTrx = options?.transaction as Knex.Transaction | undefined;
  const timezone = options?.timezone;
  const now = new Date();
  for (const cfg of cfgs) {
    if (row[cfg.name] !== undefined && row[cfg.name] !== null && row[cfg.name] !== '') continue;
    // A `{field}` token with no value would render to an empty prefix and
    // silently merge this record into the wrong counter scope, so refuse to
    // generate rather than emit a wrong record number (the referenced field
    // must be populated before the autonumber — see field.zod docs).
    const missing = missingFieldValues(cfg.tokens, row);
    if (missing.length > 0) {
      throw new Error(
        `Cannot generate autonumber "${object}.${cfg.name}" (format "${cfg.format}"): ` +
          `referenced field(s) [${missing.join(', ')}] are empty on the record. ` +
          `Fields interpolated into an autonumber format must be set before the record is created.`,
      );
    }
    // Resolve tenant for this row: explicit field on the record wins,
    // then driver options, else null → global sequence.
    const rowTenant = cfg.tenantField ? row[cfg.tenantField] : undefined;
    const optTenant = options?.tenantId;
    const tenantId = rowTenant != null && rowTenant !== ''
      ? String(rowTenant)
      : optTenant != null && optTenant !== ''
        ? String(optTenant)
        : null;
    // Resolve the scope/prefix for this row (counter-value-independent),
    // reserve the next value under that scope, then render the final string.
    const probe = renderAutonumber({ tokens: cfg.tokens, seq: 0, record: row, now, timezone });
    const reserve = async (): Promise<AutoNumberReservation> => {
      const next = await this.getNextSequenceValue(
        object,
        tableName,
        cfg.name,
        probe.prefix,
        cfg.tenantField,
        tenantId,
        parentTrx,
        probe.scope,
        probe.suffix,
      );
      return {
        field: cfg.name,
        tableName,
        prefix: probe.prefix,
        scope: probe.scope,
        suffix: probe.suffix,
        tenantField: cfg.tenantField ?? null,
        tenantId,
        value: renderAutonumber({ tokens: cfg.tokens, seq: next, record: row, now, timezone }).value,
      };
    };
    let reservation = await reserve();
    // [#44558] Inside a caller's transaction the write cannot re-seed and retry
    // after a refusal, as `create()` does outside one (#5495): on Postgres the
    // refused INSERT has ended the transaction, and on every dialect the counter
    // rolls back with it, so each further save drew the same taken number. So the
    // number is looked up BEFORE the write, and a taken one moves the counter to
    // the stored maximum, on the same transaction. The counter row stays locked
    // by that transaction to its end, so no other numbered write can take the new
    // number in between; the unique index is still the last guard. Not asked of a
    // field no unique key covers: the database refuses no duplicate there, and
    // without an index the look would read the whole table on every save.
    if (parentTrx && cfg.unique) {
      for (let attempt = 0; attempt < AUTONUMBER_COLLISION_RETRIES; attempt++) {
        if (!(await this.autoNumberValueExists(parentTrx, reservation))) break;
        await this.resyncSequenceToDataMax(reservation, parentTrx);
        reservation = await reserve();
      }
    }
    row[cfg.name] = reservation.value;
    reservations.push(reservation);
  }
  return reservations;
}

/** The body of `SqlDriver#issueAutonumbers`; the method's docblock there is its contract. */
export async function issueAutonumbers(this: Pick<AutonumberHost, 'autoNumberCounterKey' | 'collidingAutoNumberReservations' | 'fillAutoNumberFields' | 'injectTenantOnInsert' | 'issuedAutoNumbers' | 'resyncSequenceToDataMax'>, object: string, rows: Record<string, unknown>[], options?: DriverOptions, afterCollision?: unknown): Promise<string[][]> {
  if (afterCollision === undefined) {
    const filled: string[][] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        filled.push([]);
        continue;
      }
      // Filled as `create()` fills it: the caller's organization stamped
      // first (numbers are issued per organization), on a view, so only
      // the numbers land on the caller's row.
      const view: Record<string, any> = { ...row };
      this.injectTenantOnInsert(object, view, options);
      const reserved = await this.fillAutoNumberFields(object, view, options);
      for (const r of reserved) row[r.field] = view[r.field];
      // A value kept from an earlier issue on this row is still this
      // driver's, so it stays described beside the fresh ones (#6943).
      const fresh = new Set(reserved.map((r) => r.field));
      const kept = (this.issuedAutoNumbers.get(row) ?? []).filter((r) => !fresh.has(r.field));
      this.issuedAutoNumbers.set(row, [...kept, ...reserved]);
      filled.push(reserved.map((r) => r.field));
    }
    return filled;
  }

  const none = rows.map((): string[] => []);
  if (options?.transaction !== undefined) return none;
  const issued = rows.map((row) => (row && typeof row === 'object' ? this.issuedAutoNumbers.get(row) ?? [] : []));
  const colliding = await this.collidingAutoNumberReservations(afterCollision, issued.flat(), options);
  if (colliding.length === 0) return none;

  const stale = new Set<string>();
  for (const reservation of colliding) {
    const key = this.autoNumberCounterKey(reservation);
    if (stale.has(key)) continue;
    stale.add(key);
    await this.resyncSequenceToDataMax(reservation);
  }
  return rows.map((row, i) => {
    const emptied: string[] = [];
    const kept: AutoNumberReservation[] = [];
    for (const reservation of issued[i]) {
      if (stale.has(this.autoNumberCounterKey(reservation))) {
        delete row[reservation.field];
        emptied.push(reservation.field);
      } else {
        kept.push(reservation);
      }
    }
    if (emptied.length > 0) this.issuedAutoNumbers.set(row, kept);
    return emptied;
  });
}

/** The body of `SqlDriver#maxAutonumberCounter`; the method's docblock there is its contract. */
export function maxAutonumberCounter(values: Iterable<unknown>, prefix: string, suffix: string): number {
  let maxN = 0;
  const anchored = prefix !== '' || suffix !== '';
  for (const v of values) {
    if (typeof v !== 'string') continue;
    let n: number;
    if (anchored) {
      // Spec's inverse of `renderAutonumber` (#6560). It also re-checks the
      // prefix in JS: a driver-side `LIKE` can match looser than `startsWith`
      // (collation, case-insensitive columns), and a row from another scope
      // must not inflate this counter — it reads as `undefined`, same as a
      // row carrying no counter at all.
      const read = readAutonumberCounter(v, prefix, suffix);
      if (read === undefined) continue;
      n = read;
    } else {
      // Unanchored: `prefix` is '' here, so this is the whole value.
      n = parseInt(v.replace(/[^0-9]/g, ''), 10);
    }
    if (Number.isFinite(n) && n > maxN) maxN = n;
  }
  return maxN;
}

/**
 * [#44981] `error` with the statement and the bound values knex wrote before
 * its message (`<statement> - <diagnostic>`) cut off; its code and its other
 * members are read as they are. A row that says "duplicate entry" itself, and
 * MySQL's own `on duplicate key update`, otherwise make a lost answer read as a
 * duplicate: the number is then found in the table, because the row was stored,
 * and the row is written a second time under the next one.
 */
function withoutStatement(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const { message } = error as { message?: unknown };
  if (typeof message !== 'string' || !/^\s*(?:insert|merge|update|with)\s/i.test(message)) return error;
  return Object.create(error, { message: { value: message.slice(message.lastIndexOf(' - ') + 1) } });
}

/** The body of `SqlDriver#collidingAutoNumberReservations`; the method's docblock there is its contract. */
export async function collidingAutoNumberReservations(this: Pick<AutonumberHost, 'autoNumberValueExists' | 'knex'>, error: unknown, reservations: AutoNumberReservation[], options?: DriverOptions): Promise<AutoNumberReservation[]> {
  const own = withoutStatement(error);
  if (reservations.length === 0 || !isUniqueViolationError(own)) return [];

  const column = uniqueViolationColumn(own);
  if (column !== undefined) return reservations.filter((r) => r.field === column);

  const runner: Knex | Knex.Transaction = (options?.transaction as Knex.Transaction | undefined) ?? this.knex;
  const colliding: AutoNumberReservation[] = [];
  for (const reservation of reservations) {
    if (await this.autoNumberValueExists(runner, reservation)) colliding.push(reservation);
  }
  return colliding;
}

/** The body of `SqlDriver#resyncSequenceToDataMax`; the method's docblock there is its contract. */
export async function resyncSequenceToDataMax(this: Pick<AutonumberHost, 'ensureSequencesTable' | 'knex' | 'resolveSequenceTenantId' | 'scanMaxNumericTail' | 'sequenceKeyHash' | 'sequencesHasKeyHash'>, reservation: AutoNumberReservation, parentTrx?: Knex.Transaction): Promise<void> {
  await this.ensureSequencesTable(parentTrx);
  const resolvedTenantId = this.resolveSequenceTenantId(
    reservation.tenantField,
    reservation.tenantId,
    reservation.tableName,
    reservation.field,
  );
  const key = this.sequencesHasKeyHash
    ? { key_hash: this.sequenceKeyHash(reservation.tableName, resolvedTenantId, reservation.field, reservation.scope) }
    : { object: reservation.tableName, tenant_id: resolvedTenantId, field: reservation.field };

  await (parentTrx ?? this.knex).transaction(async (trx) => {
    const observedMax = await this.scanMaxNumericTail(
      trx,
      reservation.tableName,
      reservation.field,
      reservation.prefix,
      reservation.tenantField,
      resolvedTenantId === GLOBAL_TENANT ? null : resolvedTenantId,
      reservation.suffix,
    );
    const existing = await trx(SEQUENCES_TABLE).where(key).first();
    if (!existing || Number(existing.last_value) >= observedMax) return;
    await trx(SEQUENCES_TABLE).where(key).update({ last_value: observedMax, updated_at: this.knex.fn.now() });
  });
}
