// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44798] A statement stops waiting for a lock in time for whoever asked for it.
 *
 * An action has a time limit, and its answer came when the other transaction
 * ended and not at the limit: the rollback queued behind the statement that
 * waited. Outside a transaction the answer came in time, and the statement was
 * carried out after it. So the database is told, before the statement goes out,
 * how long it may wait. It then gives up by itself, and the statement ends as
 * every lost lock does (`sql-driver-lock-conflict.ts`).
 *
 * The limit is the async scope `lockWaitLimit` (`@objectstack/core`). Without
 * one a statement goes out exactly as it came.
 *
 * ## Why at the connection
 *
 * Every statement passes there, a savepoint's and a raw one included, and it is
 * where a setting and the statement it is for can be kept next to each other.
 *
 * ## PostgreSQL
 *
 * In a transaction the setting is `SET LOCAL`, which ends with it. It goes out
 * before the first statement that can wait for a row, and again only when the
 * one in force would end the wait too far from the limit, so a body of many
 * quick statements pays for one. Outside a transaction it is set before each
 * such statement and taken back after it. ⚠️ A pooler in transaction mode may
 * run those two on different sessions.
 *
 * A `lock_timeout` that the administrator set stays in force where it is
 * shorter, and a transaction that sets its own keeps it. PostgreSQL counts the
 * time for each lock, so a statement that waits for several, one after another,
 * can still pass the limit.
 *
 * ## MySQL
 *
 * `innodb_lock_wait_timeout` belongs to the session and counts whole seconds,
 * so the shortest wait is one second. It is put back before the next statement
 * that has no limit.
 *
 * SQLite has no statement that waits for a row: its writers take turns.
 */

import { lockWaitLimit } from '@objectstack/core';

/** The database gives up this long before the limit, so that the caller can still roll back and answer in time. */
const LEEWAY_MS = 250;
/** How far from its aim a setting in force may end a wait before it is sent again. */
const DRIFT_MS = 100;

type Done = (error: unknown, ...rest: unknown[]) => void;
interface Connection {
  query(...args: unknown[]): unknown;
}
/** What must be sent before a statement, and after it. */
interface Around {
  before: string;
  settled?: (error: unknown, result: unknown) => void;
  after?: string;
}
/** Decides for one connection, at the moment a statement goes out. */
type Plan = (sql: string, limit: number | undefined) => Around | undefined;

/** A row, a table, or the lock of an object (`sql-driver-object-lock.ts`), which has two numbers. Another advisory lock is not this module's to bound. */
const CAN_WAIT_FOR_A_LOCK = /^\s*\(*\s*(insert|update|delete|replace|with|merge|lock)\b|\bfor\s+(no\s+key\s+)?update\b|\bfor\s+(key\s+)?share\b|\block\s+in\s+share\s+mode\b|\bpg_advisory_xact_lock(_shared)?\([^()]*,/i;

/** How long a lock may be waited for, or `undefined` for as long as the database allows. */
function waitLeft(limit: number | undefined): number | undefined {
  const left = limit === undefined ? 0 : limit - Date.now();
  return left > 0 ? Math.max(1, Math.floor(left - Math.min(LEEWAY_MS, left / 4))) : undefined;
}

function postgresPlan(): Plan {
  let inTransaction = false;
  /** This transaction set a `lock_timeout` itself. */
  let theirs = false;
  /** The wait this transaction was given, in milliseconds: `NaN` if a refusal or a savepoint made it unknown. */
  let inForce: number | undefined;
  /** The session's own `lock_timeout`, read with the first setting; `0` is none. */
  let own: number | undefined;

  const readOwn = (result: unknown): void => {
    const read = Number((result as { rows?: Array<{ own?: unknown }> } | undefined)?.rows?.[0]?.own);
    if (Number.isFinite(read)) own = read;
  };
  const set = (ms: number, local: boolean): string =>
    own === undefined
      ? `select set_config('lock_timeout', case when reset_val::bigint between 1 and ${ms} then reset_val else '${ms}' end, ${local}), ` +
        `reset_val as own from pg_settings where name = 'lock_timeout'`
      : `set ${local ? 'local ' : ''}lock_timeout = ${own > 0 ? Math.min(own, ms) : ms}`;

  return (sql, limit) => {
    const control = /^\s*(begin|start\s+transaction|commit|end|abort|rollback(\s+(work|transaction))?(\s+to)?)\b/i.exec(sql);
    if (control) {
      // Going back to a savepoint takes back what was set after it.
      if (control[4]) inForce = inForce === undefined ? undefined : Number.NaN;
      else {
        inTransaction = /^(begin|start)/i.test(control[1]);
        theirs = false;
        inForce = undefined;
      }
      return undefined;
    }
    // A read pays for nothing, and an isolation level still comes before the first query.
    if (!CAN_WAIT_FOR_A_LOCK.test(sql)) {
      theirs ||= inTransaction && sql.includes('lock_timeout');
      return undefined;
    }
    if (theirs) return undefined;
    const ms = waitLeft(limit);
    if (!inTransaction) {
      if (ms === undefined) return undefined;
      return { before: set(ms, false), settled: (_error, result) => readOwn(result), after: 'reset lock_timeout' };
    }
    if (ms === undefined) {
      // A limit that has passed keeps its setting: this transaction is about to be rolled back.
      if (inForce === undefined || limit !== undefined) return undefined;
      inForce = undefined;
      return { before: 'set local lock_timeout to default' };
    }
    if (inForce !== undefined && Math.abs(inForce - ms) <= DRIFT_MS) return undefined;
    inForce = ms;
    return {
      before: set(ms, true),
      settled: (error, result) => {
        if (error) inForce = Number.NaN;
        else readOwn(result);
      },
    };
  };
}

function mysqlPlan(): Plan {
  let inForce: number | undefined;
  return (sql, limit) => {
    if (!CAN_WAIT_FOR_A_LOCK.test(sql)) return undefined;
    const ms = waitLeft(limit);
    if (ms === undefined && limit !== undefined) return undefined;
    const seconds = ms === undefined ? undefined : Math.max(1, Math.floor(ms / 1000));
    if (seconds === inForce) return undefined;
    inForce = seconds;
    return {
      before:
        seconds === undefined
          ? 'set session innodb_lock_wait_timeout = default'
          : `set session innodb_lock_wait_timeout = cast(least(@@global.innodb_lock_wait_timeout, ${seconds}) as signed)`,
      settled: (error) => {
        if (error) inForce = Number.NaN;
      },
    };
  };
}

function guardConnection(connection: Partial<Connection>, plan: Plan): void {
  if (typeof connection.query !== 'function') return;
  const send = connection.query.bind(connection);
  /** The statements that came while a setting was on its way: they keep their place. */
  let held: Array<() => void> | undefined;

  connection.query = (...args: unknown[]): unknown => {
    const last = args.length - 1;
    const done = args[last] as Done;
    const statement = args[0] as { text?: unknown; sql?: unknown } | string | undefined;
    const sql = typeof statement === 'string' ? statement : (statement?.text ?? statement?.sql);
    // A streamed read answers by its return value, so it goes out as it came.
    if (typeof done !== 'function' || typeof sql !== 'string') return send(...args);
    // Read here, where the caller's async scope is.
    const limit = lockWaitLimit();

    const go = (): unknown => {
      const around = plan(sql, limit);
      if (!around) return send(...args);
      held = [];
      // A setting that is refused changes nothing: the statement goes out and gets the database's own answer.
      send(around.before, (error: unknown, result: unknown) => {
        around.settled?.(error, result);
        const { after } = around;
        send(
          ...args.slice(0, last),
          after === undefined
            ? done
            : (...answer: Parameters<Done>) => {
                send(after, () => {});
                done(...answer);
              },
        );
        const next = held ?? [];
        held = undefined;
        while (next.length > 0 && !held) next.shift()!();
        // One of them needed a setting too; the rest wait behind it.
        (held as Array<() => void> | undefined)?.push(...next);
      });
      return undefined;
    };
    if (!held) return go();
    held.push(go);
    return undefined;
  };
}

/** Bound the lock waits on every connection the pool opens. A host's own `afterCreate` runs first. */
export function withLockWaitLimits(knexConfig: Record<string, any>, dialect: 'postgres' | 'mysql'): Record<string, any> {
  const pool = (knexConfig.pool ?? {}) as Record<string, any>;
  const hostAfterCreate = pool.afterCreate as ((connection: unknown, done: Done) => void) | undefined;
  return {
    ...knexConfig,
    pool: {
      ...pool,
      afterCreate(connection: any, done: Done) {
        const ready = (error?: unknown): void => {
          if (!error) guardConnection(connection, dialect === 'postgres' ? postgresPlan() : mysqlPlan());
          done(error, connection);
        };
        if (hostAfterCreate) hostAfterCreate(connection, ready);
        else ready();
      },
    },
  };
}
