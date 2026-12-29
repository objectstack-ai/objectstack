// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 P3, D5 "No pass before its order"] How this deployment stores what a
 * sharing rule gives to a business unit: one row that names the unit
 * (`unit rows`), or one row per person, as it always was (`person rows`).
 *
 * One answer for the whole deployment, decided at boot. Unit rows are safe only
 * where the writers of ADR-0170 D5 are ordered in the database, so every
 * condition below has to hold, and one that cannot be read does not hold.
 *
 * The answer comes from what the driver declares and what its database is, and
 * from nothing else, so two instances on one database agree. ⛔ No environment
 * variable, setting or plugin option may turn unit rows on: an instance that
 * wrote unit rows beside one that did not would have its rows removed by the
 * other. `unit-row-storage.test.ts` holds the source to that.
 *
 * ## Which databases answer `unit rows`
 *
 * PostgreSQL, MySQL from 8.0.1, and SQLite in a local file or in this process:
 * `driver-sql` on better-sqlite3, `driver-sqlite-wasm` (one connection), and
 * `driver-turso` in its `local` mode. The interleavings are forced on PostgreSQL,
 * MySQL and better-sqlite3; the other two join by SQLite's single writer and by what
 * they declare.
 *
 * A driver that answers to a proved dialect and does not keep the order says so
 * itself, by `supports.skipLockedRows`: node-sqlite3, `driver-turso` with an
 * embedded replica or on a remote database, and `driver-sql` on a MySQL server before
 * 8.0.1. They stay on person rows. So does every other product behind the dialect
 * name `mysql`, by the name the driver read from the server when it connected
 * (`serverProduct`): TiDB does not keep the order, and MariaDB's is not proved in CI.
 *
 * The start decides before the first rule hook is bound, says the answer in one
 * line, and asks {@link storesUnitRows} how the rule passes store their rows
 * (`unit-rule-rows.ts`). `unit-row-upgrade.ts` moves the rows stored the other way.
 */

import { driverEvaluatesFixedReadLeaf } from '@objectstack/objectql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { driverSupportsTransactions } from '@objectstack/spec/data';

/**
 * The tables one transaction has to cover: the grants, the rules, the row that
 * orders a declared rule's passes, and the ledger a declared rule is switched in.
 */
const TABLES = ['sys_record_share', 'sys_sharing_rule', 'sys_sharing_rule_pass', 'sys_metadata_activation'] as const;
/** The table a grant is a row of, whose driver answers for the database. */
const SHARE_TABLE = TABLES[0];

/**
 * The dialects on which all three pairs of ADR-0170 D5 are proved by forced
 * interleavings (`unit-rule-pass-order.test.ts`). A dialect joins with the pull
 * request that turns it on.
 */
const PROVED_DIALECTS: ReadonlySet<string> = new Set(['sqlite', 'postgres', 'mysql']);

/** The dialects whose name covers several products, and the one the proof is of. */
const PROVED_PRODUCTS: ReadonlyMap<string, string> = new Map([['mysql', 'mysql']]);

/**
 * The dialects on which a read under a row lock is known to see what was
 * committed before it (ADR-0170 D5, pair 3), measured for #44851. SQLite has one
 * writer. PostgreSQL and MySQL give it at read committed, the level the engine
 * asks for in every transaction these writers open (`begin-unit.ts` of
 * `@objectstack/objectql`), whatever default the server was given.
 */
const CURRENT_LOCKED_READS: ReadonlySet<string> = new Set(['sqlite', 'postgres', 'mysql']);

/** What the decision rests on. Each is `false` where it is not known. */
export interface UnitRowFacts {
  /** Every table of {@link TABLES} is stored on the default datasource, the one the engine opens its transactions on. */
  readonly onDefaultDatasource: boolean;
  /** The driver has transactions (`driverSupportsTransactions`). */
  readonly transactions: boolean;
  /** The driver locks the rows a read returns (`supports.lockRows`). */
  readonly rowLocks: boolean;
  /** The driver takes a lock request that does not wait for a held row (`supports.skipLockedRows`). */
  readonly lockWithoutWaiting: boolean;
  /** The driver evaluates the grant subquery for units (`UnitSharedRecordIds`). */
  readonly unitLeaf: boolean;
  /** A read under a row lock sees what was committed before it. */
  readonly lockedReadsCurrent: boolean;
  /** The order of D5 is proved on the dialect, and on the product behind it where one name covers several. */
  readonly provedDialect: boolean;
}

/** Each condition, in the order it is reported, and what its absence means in words an operator can read. */
const CONDITIONS: ReadonlyArray<readonly [keyof UnitRowFacts, string]> = [
  ['onDefaultDatasource', `${TABLES.map((table) => `'${table}'`).join(', ')} are not all known to be stored on the default datasource`],
  ['transactions', 'the database driver has no transactions'],
  ['rowLocks', 'the database driver does not lock rows'],
  ['lockWithoutWaiting', 'the database driver does not declare a row lock that does not wait'],
  ['unitLeaf', 'the database driver does not declare that it finds the records shared with a business unit'],
  ['lockedReadsCurrent', 'a read under a row lock is not known to see the latest data on this database'],
  ['provedDialect', 'grants to a business unit are not yet proved safe on this database'],
];

/** How unit grants are stored, and every condition that keeps them on person rows. */
export interface UnitRowStorage {
  readonly storage: 'unit rows' | 'person rows';
  /** The conditions that do not hold, in a fixed order. Empty exactly when the storage is `unit rows`. */
  readonly unmet: ReadonlyArray<{ readonly condition: keyof UnitRowFacts; readonly reason: string }>;
}

/** The part of the engine the facts are read from. */
export type UnitRowEngine = Pick<IDataEngine, 'getDriverForObject' | 'getDriverByName' | 'getDefaultDriverName'>;

/** The decision: unit rows where every condition holds, person rows otherwise. */
export function decideUnitRowStorage(facts: UnitRowFacts): UnitRowStorage {
  const unmet = CONDITIONS
    .filter(([condition]) => facts[condition] !== true)
    .map(([condition, reason]) => ({ condition, reason }));
  return { storage: unmet.length === 0 ? 'unit rows' : 'person rows', unmet };
}

/** The facts, read from the driver that stores the grants. A driver that cannot be found holds none of them. */
export function readUnitRowFacts(engine: UnitRowEngine): UnitRowFacts {
  let driver: ReturnType<NonNullable<UnitRowEngine['getDriverForObject']>>;
  let defaultDriver: typeof driver;
  let together = false;
  try {
    driver = engine.getDriverForObject?.(SHARE_TABLE);
    const defaultName = engine.getDefaultDriverName?.();
    defaultDriver = defaultName === undefined ? undefined : engine.getDriverByName?.(defaultName);
    together = TABLES.every((table) => engine.getDriverForObject?.(table) === defaultDriver);
  } catch {
    // An object bound to a datasource nobody registered: the reads of the table say so themselves.
    driver = undefined;
  }
  // Neither is in the driver contract: `driver-sql` says both, and is read by shape.
  const { dialectName, serverProduct } = (driver ?? {}) as { dialectName?: unknown; serverProduct?: unknown };
  const dialect = typeof dialectName === 'string' ? dialectName : '';
  return {
    onDefaultDatasource: driver !== undefined && together,
    transactions: driverSupportsTransactions(driver),
    rowLocks: driver?.supports?.lockRows === true,
    lockWithoutWaiting: driver?.supports?.skipLockedRows === true,
    unitLeaf: driverEvaluatesFixedReadLeaf(driver, 'UnitSharedRecordIds'),
    lockedReadsCurrent: CURRENT_LOCKED_READS.has(dialect),
    provedDialect: PROVED_DIALECTS.has(dialect) && (!PROVED_PRODUCTS.has(dialect) || PROVED_PRODUCTS.get(dialect) === serverProduct),
  };
}

/** Is a grant to a business unit stored as one row that names it? */
export function storesUnitRows(answer: UnitRowStorage): boolean {
  return answer.storage === 'unit rows';
}

/** Decide the storage for `engine` and say it in one line, with the reason. */
export function reportUnitRowStorageAtBoot(
  engine: UnitRowEngine,
  log?: { info?: (message: string, meta?: Record<string, unknown>) => void },
): UnitRowStorage {
  const answer = decideUnitRowStorage(readUnitRowFacts(engine));
  log?.info?.(
    answer.storage === 'unit rows'
      ? 'SharingServicePlugin: a sharing rule for a business unit stores one grant for the unit (unit rows)'
      : 'SharingServicePlugin: a sharing rule for a business unit stores one grant for each person in it (person rows), '
        + `because ${answer.unmet.map(({ reason }) => reason).join('; ')}. A rule that takes the business unit from a field of `
        + 'the record (`expandAs`) is refused and not served here',
    { storage: answer.storage, unmet: answer.unmet.map(({ condition }) => condition) },
  );
  return answer;
}
