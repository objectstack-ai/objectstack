// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal of a `DriverOptions.lockRows` request the engine cannot honour.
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
 * - the object lives on a datasource no engine transaction covers (any but the
 *   default one, or an external table): `NOT_IMPLEMENTED`, 501, with its own
 *   sentence. Not the 428: opening a transaction would not help.
 *
 * The engine's own senders check before they ask, so this is the answer only a
 * caller's held read (`held-read.ts`) can draw. `@objectstack/types`' error
 * classification reads the declared `code` and `status`.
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
    /** Why the lock cannot be held. */
    public readonly reason: 'driver-cannot-lock' | 'no-transaction' | 'uncovered-datasource',
    /** The object's driver, as it names itself. */
    driverName?: string,
  ) {
    super(
      reason === 'driver-cannot-lock'
        ? `Cannot lock the rows of "${object}": its driver${driverName ? ` (${driverName})` : ''} does not ` +
          'declare supports.lockRows, so it would read them unlocked. Drop lockRows, or keep this object ' +
          'on a driver that can lock rows.'
        : reason === 'uncovered-datasource'
          ? `Cannot lock the rows of "${object}": it is stored outside the default datasource` +
            `${driverName ? ` (${driverName})` : ''}, and a transaction covers the default datasource only. ` +
            'Drop lockRows, or keep this object on the default datasource.'
          : `Cannot lock the rows of "${object}" outside a transaction: a row lock is held until the ` +
            'transaction ends, and this read runs in none. Run it inside engine.transaction() ' +
            '(ctx.api.transaction() in an action body), or drop lockRows.',
    );
    this.name = 'LockRowsRefusedError';
    this.code = reason === 'no-transaction' ? 'PRECONDITION_REQUIRED' : 'NOT_IMPLEMENTED';
    this.status = reason === 'no-transaction' ? 428 : 501;
    this.httpStatus = this.status;
  }
}
