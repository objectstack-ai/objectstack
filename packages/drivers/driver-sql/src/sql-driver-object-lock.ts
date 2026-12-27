// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] `objectLockFor`: a lock named by an object, held to the end of a
 * transaction. A record write takes it shared and a write of a sharing rule takes
 * it alone, so that of the two one has ended before the other goes on.
 *
 * ## PostgreSQL: a transaction-level advisory lock
 *
 * In the form of two numbers. The first is this module's own, so no other
 * advisory lock can meet it: the lock of a schema migration has the form of one
 * number (`schema-migration-lock.ts` in `@objectstack/objectql`), which is a
 * space of its own. The second is made from the name. Two names that make one
 * number share a lock, which costs a wait and nothing else.
 *
 * ⛔ Neither may change, not even between releases: a server that makes another
 * number of the same name takes another lock, and nothing says so. The test pins
 * them.
 *
 * It is asked for without waiting first, so the usual case is one statement and
 * no setting. PostgreSQL gives a request that does not wait nothing while anyone
 * waits for the lock, unless the transaction has it already: so it does not pass
 * a rule write that is waiting. Only then the request that waits is sent, bounded
 * by `lock_timeout` as every lock wait is (`sql-driver-lock-wait-limit.ts`). A
 * shorter limit in force, the caller's or the administrator's, ends it earlier.
 * ⚠️ A transaction that set its own `lock_timeout` in SQL keeps it, a longer one too.
 *
 * The isolation level is asked for in the same statement: the caller may only
 * trust what it reads next at read committed, and a handle this driver did not
 * hand out can run above it.
 *
 * Rolling back a savepoint gives up a lock that was taken in it.
 *
 * ## SQLite: nothing to take
 *
 * An open transaction has the process's one connection. Between processes, one
 * that has written holds the file's write lock to its end, and one that read
 * before another's commit can no longer write. Every writer that asks here has
 * written before, or takes that lock first with a read that does not wait
 * (`sql-driver-skip-locked.ts`). So a driver that cannot do that read promises
 * no order.
 *
 * ## Everything else
 *
 * No promise, `undefined`: what needs the order is not served there. MySQL has no
 * shared lock by name that ends with the transaction (#45965).
 *
 * The module imports `sql-driver.ts` for types only, so the two form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { createHash } from 'node:crypto';
import { runWithLockWaitLimit } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { DriverObjectLockAnswer, DriverObjectLockMode, DriverObjectLockRequest } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import type { CrudHost } from './sql-driver-crud.js';
import type { SequenceSemanticsHost } from './sql-driver-sequence-semantics.js';
import type { SqlDriver } from './sql-driver.js';

/** The first number of every object lock: "OBJL". */
export const OBJECT_LOCK_SPACE = 0x4f424a4c;

/** The second number: the first four bytes of the SHA-256 of the name, as a signed integer. */
export function objectLockNumber(object: string): number {
  return createHash('sha256').update(object, 'utf8').digest().readInt32BE(0);
}

/** What {@link objectLockFor} reads of the driver, beside its public members. */
type ObjectLockHost = Pick<SequenceSemanticsHost, 'isPostgres' | 'isSqlite'> & Pick<CrudHost, 'backendStatementFault'>;

type Level = Extract<DriverObjectLockAnswer, { lock: 'held' }>['isolationLevel'];

const SUFFIX: Record<DriverObjectLockMode, string> = { shared: '_shared', exclusive: '' };

function refusal(code: 'LOCK_CONFLICT' | 'PRECONDITION_REQUIRED', status: number, message: string, cause?: unknown): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum[code];
  err.status = status;
  if (cause !== undefined) Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
  return err;
}

/** `lock_not_available`, and `query_canceled`: a limit on the time of a statement ended the wait. */
const WAIT_ENDED: ReadonlySet<unknown> = new Set(['55P03', '57014']);

export function objectLockFor(
  this: ObjectLockHost,
  driver: Pick<SqlDriver, 'supports'>,
  object: string,
): ((request: DriverObjectLockRequest) => Promise<DriverObjectLockAnswer>) | undefined {
  // One switch for both: it is off for CockroachDB, node-sqlite3 and a remote SQLite.
  if (driver.supports.skipLockedRows !== true || !(this.isPostgres || this.isSqlite)) return undefined;
  return async ({ mode, transaction, waitMs }) => {
    if (!transaction) {
      throw refusal('PRECONDITION_REQUIRED', 428,
        `Cannot take the lock of "${object}" outside a transaction: it is held until the transaction ends. Pass the open transaction.`);
    }
    if (this.isSqlite) return { lock: 'not-needed' };
    const ask = async (call: string): Promise<DriverObjectLockAnswer> => {
      const { rows } = await (transaction as Knex.Transaction).raw<{ rows: Array<{ had: unknown; level: string }> }>(
        `select ${call}${SUFFIX[mode]}(?::int, ?::int) as had, current_setting('transaction_isolation') as level`,
        [OBJECT_LOCK_SPACE, objectLockNumber(object)],
      );
      // The request that waits answers no value: it returns once it has the lock.
      return rows[0]!.had === false ? { lock: 'not-had' } : { lock: 'held', isolationLevel: rows[0]!.level.replace(' ', '_') as Level };
    };
    let waiting = false;
    try {
      const answer = await ask('pg_try_advisory_xact_lock');
      if (answer.lock === 'held' || !(waitMs > 0)) return answer;
      waiting = true;
      return await runWithLockWaitLimit(Date.now() + waitMs, () => ask('pg_advisory_xact_lock'));
    } catch (error) {
      if (waiting && WAIT_ENDED.has((error as { code?: unknown } | null | undefined)?.code)) {
        throw refusal('LOCK_CONFLICT', 409,
          `This operation timed out waiting for the lock of "${object}", which a change of a sharing rule on it, or a save of ` +
            'its records, had taken. It was not carried out and can be sent again.', error);
      }
      throw this.backendStatementFault(object, error);
    }
  };
}
