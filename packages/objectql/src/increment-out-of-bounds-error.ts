// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] The refusals of an update's `increment`
 * (`UpdateIncrementOptions`, `@objectstack/spec/contracts`).
 *
 * ⛔ Not exported from the package entry: an in-process caller branches on
 * `code`, which survives the dual build where `instanceof` does not.
 */

export const INCREMENT_OUT_OF_BOUNDS_CODE = 'INCREMENT_OUT_OF_BOUNDS' as const;

/**
 * The result would pass a bound the caller gave: "take 3 if there are 3" found
 * fewer. 409, because the record's state refuses and not the request's shape.
 * Its own code beside `CONCURRENT_UPDATE`, because repeating that call helps
 * and repeating this one does not. The stored number is not carried.
 */
export class IncrementOutOfBoundsError extends Error {
  readonly code = INCREMENT_OUT_OF_BOUNDS_CODE;
  readonly status = 409;
  /** The same number under ADR-0112 D5's spelling. */
  readonly httpStatus = 409;

  constructor(
    /** The object the refused write targeted. */
    public readonly object: string,
    /** The record the write addressed. */
    public readonly recordId: string,
    public readonly field: string,
    /** Which bound the result would pass. */
    public readonly bound: 'min' | 'max',
    /** That bound's value, as the caller gave it. */
    public readonly limit: number,
    /** The amount the caller asked to add. */
    public readonly by: number,
    /** The field's display name, for the sentence. */
    label: string = field,
  ) {
    super(
      `Nothing was changed: changing ${label} by ${by} would take it ${bound === 'min' ? 'below' : 'above'} ${limit}.`,
    );
    this.name = 'IncrementOutOfBoundsError';
  }
}

/** Where an object's database cannot run the change: `NOT_IMPLEMENTED`, 501, before anything runs. */
export class IncrementUnsupportedError extends Error {
  readonly code = 'NOT_IMPLEMENTED' as const;
  readonly status = 501;
  readonly httpStatus = 501;

  constructor(
    public readonly object: string,
    /** The driver lacks the capability, or no transaction can be opened on the object's datasource. */
    public readonly reason: 'driver' | 'datasource',
    driverName?: string,
  ) {
    super(
      reason === 'driver'
        ? `update('${object}') cannot take 'increment': the driver of '${object}'${driverName ? ` (${driverName})` : ''} ` +
          'does not declare supports.atomicIncrement and supports.lockRows. Nothing was written. Keep the object on ' +
          'PostgreSQL, MySQL or SQLite.'
        : `update('${object}') cannot take 'increment' here: it needs a transaction, the engine opens one on the ` +
          `default datasource only, and '${object}' is on another one. Nothing was written. Keep the object on the ` +
          'default datasource, or pass a transaction of its own datasource in the context.',
    );
    this.name = 'IncrementUnsupportedError';
  }
}
