// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

type LockRowsRefusal = 'driver-cannot-lock' | 'no-transaction' | 'driver-cannot-skip' | 'skip-without-lock';

function messageFor(object: string, reason: LockRowsRefusal, driverName?: string): string {
  const driver = `its driver${driverName ? ` (${driverName})` : ''}`;
  switch (reason) {
    case 'driver-cannot-lock':
      return `Cannot lock the rows of "${object}": ${driver} does not ` +
        'declare supports.lockRows, so it would read them unlocked. Drop lockRows, or keep this object ' +
        'on a driver that can lock rows.';
    case 'no-transaction':
      return `Cannot lock the rows of "${object}" outside a transaction: a row lock is held until the ` +
        'transaction ends, and this read runs in none. Run it inside engine.transaction(), or drop lockRows.';
    case 'driver-cannot-skip':
      return `Cannot skip the locked rows of "${object}": ${driver} does not declare supports.skipLockedRows, ` +
        'so it would wait for them. Drop skipLockedRows to wait for the lock.';
    case 'skip-without-lock':
      return `Cannot skip the locked rows of "${object}" on a read that locks none: skipLockedRows says what a ` +
        'locked read does with a row another transaction holds. Pass lockRows with it, or drop skipLockedRows.';
  }
}

/**
 * The refusal of a `DriverOptions.lockRows` request the engine cannot honour,
 * and of a `DriverOptions.skipLockedRows` beside it.
 *
 * A lock request is a promise the caller acts on: "no other writer commits a
 * change to these rows until my transaction ends". Handing it to a driver that
 * ignores it, or sending it with no transaction to hold the lock to, would
 * answer the read as if the rows were locked while they are not. So the engine
 * refuses, before the driver is called, in the shapes that cannot hold:
 *
 * - the object's driver does not declare `supports.lockRows`:
 *   `NOT_IMPLEMENTED`, 501 — this backend does not implement that declared
 *   capability, the answer a driver gives a spec-declared aggregate function
 *   it cannot compile;
 * - no transaction reaches the driver for the call: `PRECONDITION_REQUIRED`,
 *   428 — the lock needs a unit of work, and the request carries none;
 * - the request says to skip locked rows and the driver does not declare
 *   `supports.skipLockedRows`: `NOT_IMPLEMENTED`, 501 — it would wait for the
 *   row the caller asked not to wait for;
 * - the request says to skip locked rows without `lockRows`:
 *   `PRECONDITION_REQUIRED`, 428 — a read that locks nothing skips nothing.
 *
 * The engine's own sender (a predicate delete's matched-row read) checks both
 * before it asks, so this is the answer only a caller's explicit `lockRows`
 * can draw. `@objectstack/types`' error classification reads the declared
 * `code` and `status`.
 *
 * ⛔ Not exported from the package entry: an in-process caller branches on
 * `code`, which survives the dual build where `instanceof` does not.
 */
export class LockRowsRefusedError extends Error {
  readonly code: 'NOT_IMPLEMENTED' | 'PRECONDITION_REQUIRED';
  readonly status: 501 | 428;
  /** The same number under ADR-0112 D5's spelling. */
  readonly httpStatus: 501 | 428;

  constructor(
    /** The object whose read asked for the lock. */
    public readonly object: string,
    /** Why the request cannot be kept. */
    public readonly reason: LockRowsRefusal,
    /** The object's driver, as it names itself. */
    driverName?: string,
  ) {
    super(messageFor(object, reason, driverName));
    const unsupported = reason === 'driver-cannot-lock' || reason === 'driver-cannot-skip';
    this.name = 'LockRowsRefusedError';
    this.code = unsupported ? 'NOT_IMPLEMENTED' : 'PRECONDITION_REQUIRED';
    this.status = unsupported ? 501 : 428;
    this.httpStatus = this.status;
  }
}
