// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

type LockRowsRefusal =
  | 'driver-cannot-lock' | 'no-transaction' | 'uncovered-datasource'
  | 'no-short-transaction' | 'ends-before-save'
  | 'driver-cannot-skip' | 'engine-does-not-skip';

function messageFor(object: string, reason: LockRowsRefusal, driverName?: string): string {
  const driver = `its driver${driverName ? ` (${driverName})` : ''}`;
  switch (reason) {
    case 'driver-cannot-lock':
      return `Cannot lock the rows of "${object}": ${driver} does not ` +
        'declare supports.lockRows, so it would read them unlocked. Drop lockRows, or keep this object ' +
        'on a driver that can lock rows.';
    case 'no-transaction':
      return `Cannot lock the rows of "${object}" outside a transaction: a row lock is held until the ` +
        'transaction ends, and this read runs in none. Run it inside engine.transaction() ' +
        '(ctx.api.transaction() in an action body), or drop lockRows.';
    case 'uncovered-datasource':
      return `Cannot lock the rows of "${object}": it is stored outside the default datasource` +
        `${driverName ? ` (${driverName})` : ''}, and a transaction covers the default datasource only. ` +
        'Drop lockRows, or keep this object on the default datasource.';
    case 'no-short-transaction':
      return `Cannot lock the rows of "${object}" here: ${driver} can hold rows only inside a short transaction, ` +
        'and none is open for this read. Put the read and the writes that depend on it in one ' +
        'ctx.api.transaction(), or save through an atomic batch. In a before* hook of a single save, a transaction ' +
        'the hook opens itself ends before the record is written, so it does not protect that save.';
    case 'ends-before-save':
      return `Cannot lock the rows of "${object}" for this save: a before* hook opened the transaction itself, and ` +
        'it ends before the record of the save is written, so the rows would be free again by then. Put the read ' +
        'and the save in one ctx.api.transaction() of an action, or save through an atomic batch.';
    case 'driver-cannot-skip':
      return `Cannot skip the locked rows of "${object}": ${driver} does not declare supports.skipLockedRows, ` +
        'so it would wait for them. Drop skipLockedRows to wait for the lock.';
    case 'engine-does-not-skip':
      return `Cannot skip the locked rows of "${object}" through the engine: its writes read their own rows under a ` +
        'lock, and would take a skipped row for one that is gone. Call the driver\'s find() with ' +
        'skipLockedRows, or drop it to wait for the lock.';
  }
}

/**
 * The refusal of a `DriverOptions.lockRows` request the engine cannot honour,
 * and of every `DriverOptions.skipLockedRows` handed to the engine.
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
 * - [#48213] the driver has no row locks and holds rows only inside a short
 *   transaction (`supports.lockRowsInShortTransaction`, ADR-0119 D4), and no
 *   open one covers the read: `NOT_IMPLEMENTED`, 501, as on a driver that cannot
 *   lock. Not the 428 either. On such a driver `engine.transaction()` opens
 *   nothing, and no transaction can be given to the hook of a single save, so a
 *   caller that opens one and repeats the call, as a 428 asks, would be refused
 *   again. `ctx.api.transaction` and an atomic batch do open one, and the
 *   sentence names them.
 * - [#48213] the open short transaction is one that a `before*` write hook
 *   opened itself: `NOT_IMPLEMENTED`, 501. It ends before the hook's save
 *   writes its record (`endsBeforeSave`, `short-unit.ts`), so the lock would not
 *   cover the one write it is meant for.
 * - the request says to skip locked rows (`skipLockedRows`):
 *   `NOT_IMPLEMENTED`, 501, on every driver — an engine write would take a
 *   skipped row for a missing one. The text says whether the object's driver
 *   can do it when asked directly (`supports.skipLockedRows`).
 *
 * The engine's own senders check before they ask, so this is the answer only a
 * caller's held read (`held-read.ts`) can draw, or, for `skipLockedRows`, an
 * option bag that carries it. `@objectstack/types`' error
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
    /** Why the request cannot be kept. */
    public readonly reason: LockRowsRefusal,
    /** The object's driver, as it names itself. */
    driverName?: string,
  ) {
    super(messageFor(object, reason, driverName));
    const unsupported = reason !== 'no-transaction';
    this.name = 'LockRowsRefusedError';
    this.code = unsupported ? 'NOT_IMPLEMENTED' : 'PRECONDITION_REQUIRED';
    this.status = unsupported ? 501 : 428;
    this.httpStatus = this.status;
  }
}
