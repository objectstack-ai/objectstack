// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48296] A write that outlives the unit of work it belongs to, when that unit
 * was ROLLED BACK.
 *
 * A unit can end while a write made in it is still under way: a hook body is cut
 * off at its time limit while it waits for the write, or one branch of a
 * `Promise.all` throws while another still runs. The unit is closed then, and a
 * closed unit's handle counts as none (`isClosedUnitHandle`, #22855), so the rest
 * of the write found no transaction, ran on a connection of its own and was
 * stored, with its audit and activity rows, after the caller had been told that
 * nothing was.
 *
 * Reading a closed handle as none is right for a unit that COMMITTED: work it
 * started and did not await goes on by itself. It is wrong for one that rolled
 * back: what belongs to it must not be stored. So the two ends are told apart
 * here, and only the second refuses.
 *
 * ## What is refused
 *
 *  - Every further statement of a write that was under way in the unit, and of
 *    every read and write it makes in turn (its hooks, its audit rows, its
 *    roll-ups). Such a write is a {@link Ride}: {@link ridingUnit} notes, when
 *    the write is CALLED, which unit it is in, and `buildDriverOptions` asks
 *    {@link refuseAfterRollback} before each statement. The note is needed
 *    because a write may reach its unit through the ambient store alone, and
 *    that entry is emptied when the unit ends.
 *  - A write called later with the handle of the unit in its context.
 *
 * ## What is not
 *
 *  - Work of a unit that committed.
 *  - Work that says it runs outside the unit (`runOutsideOpenUnits`, #37705).
 *  - A write called after the rollback that names no handle, although it starts
 *    in the async context of the unit. That context is inherited by whatever was
 *    first started in it, a timer or a queue that serves the whole process
 *    included, and such a write belongs to no unit.
 *  - A read that is not part of such a write. It stores nothing.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { TransactionRolledBackError } from './transaction-errors.js';
import { handlesAround, isDetachedUnitHandle } from './unit-detach.js';
import type { ObjectQL } from './engine.js';

/** The handles of units and savepoints that were rolled back, or whose commit failed. Weak: an ended handle is not kept alive. */
const rolledBack = new WeakSet<object>();

const isObject = (handle: unknown): handle is object =>
  handle !== null && (typeof handle === 'object' || typeof handle === 'function');

/** The unit of `handle` is being rolled back. Said before the driver is asked to, so nothing starts in between. */
export function markRolledBack(handle: unknown): void {
  if (isObject(handle)) rolledBack.add(handle);
}

/** A unit opens on `handle`: a driver may hand the same object out again. */
export function markOpened(handle: unknown): void {
  if (isObject(handle)) rolledBack.delete(handle);
}

const wasRolledBack = (handle: unknown): boolean => isObject(handle) && rolledBack.has(handle);

/** One write while it runs in a unit: the handles whose rollback undoes it, and the write it is part of. */
interface Ride {
  readonly handles: readonly unknown[];
  readonly within: Ride | undefined;
  readonly logger: Pick<ObjectQL['logger'], 'warn'>;
  over: boolean;
  told: boolean;
}

const rides = new AsyncLocalStorage<Ride | undefined>();

/** The write under way here whose unit was rolled back. One that has ended says nothing about work it left behind. */
function endedRide(): Ride | undefined {
  for (let ride = rides.getStore(); ride; ride = ride.within) {
    if (!ride.over && ride.handles.some(wasRolledBack)) return ride;
  }
  return undefined;
}

/** Nobody may be waiting for the refused write any more, so the log says it too: once for each write that was under way. */
function refusal(logger: Ride['logger'], object: string, ride?: Ride): TransactionRolledBackError {
  const error = new TransactionRolledBackError(object);
  if (!ride?.told) logger.warn(error.message, { object });
  if (ride) ride.told = true;
  return error;
}

/** Throws where the statement about to be sent belongs to a write whose unit was rolled back. */
export function refuseAfterRollback(object: string): void {
  const ride = endedRide();
  if (ride) throw refusal(ride.logger, object, ride);
}

/** Run `body` as part of no write: for work that is outside every unit (`runOutsideOpenUnits`). */
export function outsideEveryRide<T>(body: () => T): T {
  return rides.getStore() ? rides.run(undefined, body) : body();
}

/**
 * Run `body`, one write call on `object`, on its `host`, noting the unit it is in now. The
 * context in its `options` may name one. The unit is the one `buildDriverOptions`
 * would choose: the named one while it is open, else the ambient one, each with
 * the transactions around it. A write in no unit runs as it is.
 */
export async function ridingUnit<H, A extends unknown[], T>(
  engine: ObjectQL,
  object: string,
  options: { context?: { transaction?: unknown } } | undefined,
  body: (this: H, ...args: A) => Promise<T>,
  host: H,
  ...args: A
): Promise<T> {
  const named = options?.context?.transaction;
  const ended = endedRide();
  if (ended) throw refusal(ended.logger, object, ended);
  if (wasRolledBack(named) && !isDetachedUnitHandle(named)) throw refusal(engine['logger'], object);
  const txStore = engine['txStore'];
  const ambient = txStore.getStore()?.transaction;
  const here = ambient == null ? [] : [ambient, ...handlesAround(txStore)];
  const own = named != null && !here.includes(named) && !engine['isClosedUnitHandle'](named) ? [named] : here;
  if (own.length === 0) return body.call(host, ...args);
  const ride: Ride = { handles: own, within: rides.getStore(), logger: engine['logger'], over: false, told: false };
  try {
    return await rides.run(ride, () => body.call(host, ...args));
  } finally {
    ride.over = true;
  }
}
