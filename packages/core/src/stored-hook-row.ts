// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439, #44539] The stored row and its pre-image of a hook dispatch, for the
 * platform code that RECORDS or DECIDES from them.
 *
 * An app's hook may shape the answer of a write at any priority: assign
 * `ctx.result`, edit it in place, or edit `ctx.previous`. So a platform handler
 * cannot take the row off the context. It reads it here.
 *
 * This is the READER. It lives in core because a platform handler's package
 * depends on core and not on the engine. The engine keeps the rows
 * (`hook-stored-row.ts` in `@objectstack/objectql`, whose header says what is
 * kept and when) and adds a lookup that answers them.
 *
 * ## More than one copy of this module in a process
 *
 * Core and the engine are each bundled as ESM and as CJS, the engine once more
 * for its `core` entry, and two releases of either may be installed side by
 * side. So the lookups are held in one list per process, under a registered
 * symbol, and a read asks each of them. The rows themselves are never listed,
 * and the list can only be added to: nothing replaces or drops a lookup.
 */

import type { HookContext } from '@objectstack/spec/data';

/**
 * A write's two sides as stored: `result` is what the write answered before any
 * handler ran, `previous` the pre-image. A value of a driver's own class (an id
 * or number type) is the driver's object itself, not a copy.
 */
export interface StoredHookRow {
  /**
   * Create, update by id: the row the driver answered, `null` where it answered none.
   * Bulk update: COMPOSED, the pre-image under the payload; the row is not read back.
   * Delete: the driver's answer, `undefined` on a bulk delete.
   * A read of one record: that record.
   */
  readonly result: unknown;
  /** Update / delete: the row before the write. `undefined` on a create and on a read. */
  readonly previous: unknown;
  /**
   * `true` on the delete of a record by the platform's own clean-up, because the
   * time its object declares (`lifecycle`, ADR-0057) is over. The clean-up's
   * deletes are not audited (ADR-0057 §3.3), and this is how a recorder knows
   * one. Absent on every other write: a delete by a person, by an app's code or
   * by another system process, and what the clean-up's delete cascades to.
   */
  readonly expired?: true;
}

/** What an engine answers for a context it dispatched: a copy the caller owns, or `undefined` for a context it does not know. */
export type StoredHookRowLookup = (context: object) => StoredHookRow | undefined;

/** The lookups of the process. It can be added to and asked, nothing else. */
interface StoredHookRowLookups {
  add(lookup: StoredHookRowLookup): void;
  /** What the first lookup that knows `context` answers. */
  find(context: object): StoredHookRow | undefined;
}

/** The name is the contract with the releases of `@objectstack/objectql` that made the list themselves. */
const LOOKUPS_SLOT = Symbol.for('objectstack.objectql.storedHookRowLookups');

/**
 * The process's list, made by the first copy that loads. The slot is neither
 * writable nor configurable and the list is held in the two closures.
 *
 * `add` and `find` are the contract between releases. A slot that holds
 * anything else is left as it is, and this copy then keeps a list of its own.
 */
function processLookups(): StoredHookRowLookups {
  const present = (globalThis as Record<symbol, unknown>)[LOOKUPS_SLOT] as Partial<StoredHookRowLookups> | undefined;
  if (typeof present?.add === 'function' && typeof present.find === 'function') return present as StoredHookRowLookups;
  const list: StoredHookRowLookup[] = [];
  const made: StoredHookRowLookups = Object.freeze({
    add: (lookup: StoredHookRowLookup) => { list.push(lookup); },
    find: (context: object) => {
      for (const lookup of list) {
        const row = lookup(context);
        if (row) return row;
      }
      return undefined;
    },
  });
  if (present === undefined) {
    Object.defineProperty(globalThis, LOOKUPS_SLOT, { value: made, writable: false, configurable: false, enumerable: false });
  }
  return made;
}

const lookups = processLookups();

/** For an engine: `lookup` answers the rows it kept for the contexts it dispatched. Added once, when the engine's module loads. */
export function addStoredHookRowLookup(lookup: StoredHookRowLookup): void {
  lookups.add(lookup);
}

/**
 * The stored row and the pre-image of the `after*` dispatch of a write that
 * `context` belongs to, whatever a hook did to `ctx.result` or `ctx.previous`.
 * For an `after*` handler that records or decides; one that only hands the
 * answer on reads `ctx.result`.
 *
 * What it does not promise:
 *
 *  - A bulk update's `result` is composed (the pre-image under the payload), not
 *    read back from the database.
 *  - A read of ONE record is kept as well. A LIST read is not, nor is any
 *    `before*` event, a context the engine did not dispatch (a handler called
 *    directly) or one no handler matched: there it answers the context's own
 *    two members, as the hooks left them.
 *  - A value of a driver's own class (an id or number type) is kept by
 *    reference, so an edit inside one is seen here.
 *  - `ctx.input` is not part of it: an `after*` hook may have changed that too,
 *    so a handler takes a record's id and its values from here.
 *
 * Otherwise the caller owns what it gets: each read of a kept row is a fresh
 * copy, so a handler reads once and holds the answer.
 */
export function storedHookRow(context: HookContext): StoredHookRow {
  return lookups.find(context)
    ?? { result: context?.result, previous: (context as { previous?: unknown } | undefined)?.previous };
}
