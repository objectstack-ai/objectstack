// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439] The stored row and its pre-image, as the engine handed them to a
 * dispatch, for the platform code that RECORDS or DECIDES from them.
 *
 * An app's hook may shape the answer of a write: assign `ctx.result`, or edit
 * it in place. It may do so at any priority, so no order of hooks gives a later
 * handler the row as stored. And `ctx.previous` is the engine's own row, one
 * object for both phases of a write, so an edit a `before*` handler makes to it
 * is still there after the write. An audit entry records the stored values, so
 * its writer reads them here and not off the context.
 *
 * ## What is kept, and when
 *
 * {@link keepStoredHookRow} runs before the FIRST handler of a dispatch:
 *
 *  - `beforeUpdate` / `beforeDelete` of one record: a copy of `ctx.previous`,
 *    the pre-image;
 *  - `afterInsert` / `afterUpdate` / `afterDelete`: a copy of `ctx.result`, and
 *    the pre-image the before phase kept (or, where no `before*` handler ran, a
 *    copy of `ctx.previous`);
 *  - `afterFind` of ONE record: a copy of it. A list is not kept: nothing the
 *    platform records names a list's rows, and copying each page would be paid
 *    by every read.
 *
 * Where one write has many rows, EVERY row is kept before the first row's
 * handlers run, in both phases. Two rows may hold one nested object: a batch
 * create whose rows were given the same one, on a driver that answers the
 * payload's own objects; a bulk update's shared payload; a driver that reads
 * its own stored objects back. An edit in place through one row's answer would
 * otherwise be in the next one's copy:
 *
 *  - a batch create links its contexts ({@link linkBatchRows}), and the first
 *    dispatch that has a handler keeps them all;
 *  - a predicate (`multi: true`) write gives each row a fresh context per phase,
 *    so its pre-images are kept by the ROW ({@link keepPreImages}) and its
 *    pairs from there ({@link keepPredicateRow}).
 *
 * ## Why nothing an app holds reaches the copy
 *
 * The copies are deep and live in a map private to this module, not on the
 * context, and {@link storedHookRow} answers a fresh copy to each caller. A
 * value of a driver's own class (an id or number type) is the exception: it has
 * no general copy and is kept by reference.
 *
 * ## More than one copy of this module in a process
 *
 * `index` and `core` are bundled apart, each as ESM and as CJS, and a reader
 * (plugin-audit imports `core`) is usually not in the bundle the engine is in.
 * So every copy of the module adds its own lookup to a list under a registered
 * symbol, and a read asks each of them. The maps themselves are never listed,
 * and the list can only be added to: one copy of the module cannot replace
 * another's lookup.
 */

import type { HookContext } from '@objectstack/spec/data';
import { temporalComparandKind, temporalStorageForm } from '@objectstack/core';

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
}

const BEFORE_WITH_PRE_IMAGE: ReadonlySet<string> = new Set(['beforeUpdate', 'beforeDelete']);
const AFTER_WITH_PRE_IMAGE: ReadonlySet<string> = new Set(['afterUpdate', 'afterDelete']);

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** An object literal's shape: its prototype is a root one (this realm's, or another's), or there is none. */
function isPlain(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || Object.getPrototypeOf(proto) === null;
}

/**
 * A deep copy of a value: plain objects, arrays, maps, sets, dates and binary
 * values. A function, and an instance of any other class (a driver's own id or
 * number type), has no general copy and is kept by reference, so a copy never
 * throws over one. A subclass of `Map`, `Set` or `Date` is copied as the plain
 * one.
 *
 * A create takes its copy of a field's object or array default here too
 * (`applyFieldDefaults`).
 */
export function copyValue(value: unknown, seen: Map<object, unknown>): unknown {
  if (!isObject(value)) return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (ArrayBuffer.isView(value)) {
    const { from } = value.constructor as { from?: (source: unknown) => unknown };
    return typeof from === 'function' ? from.call(value.constructor, value) : value;
  }
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const member of value) out.push(copyValue(member, seen));
    return out;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(value, out);
    for (const [key, member] of value) out.set(copyValue(key, seen), copyValue(member, seen));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    seen.set(value, out);
    for (const member of value) out.add(copyValue(member, seen));
    return out;
  }
  return isPlain(value) ? copyMembers(value, seen) : value;
}

/** Spread first, then only the members that need a copy: a row is mostly scalars, and an own `__proto__` stays an own key. */
function copyMembers(value: object, seen: Map<object, unknown>): Record<string, unknown> {
  const out = { ...value } as Record<string, unknown>;
  seen.set(value, out);
  for (const key of Object.keys(out)) if (isObject(out[key])) out[key] = copyValue(out[key], seen);
  return out;
}

/** A row's copy. The row itself may be an instance of a driver's row class: its columns are what is copied. */
function copyRow(row: unknown): unknown {
  if (!isObject(row)) return row;
  return Array.isArray(row) ? copyValue(row, new Map()) : copyMembers(row, new Map());
}

interface Kept extends StoredHookRow {
  /** Kept ahead of the dispatch it belongs to, which then does not keep again. */
  ahead: boolean;
}

/** Per dispatched context: its two sides. */
const kept = new WeakMap<object, Kept>();
/** Per context, and per matched row of a predicate write: the pre-image from before the first `before*` handler. */
const preImages = new WeakMap<object, unknown>();
/** Per context of a batch create whose rows are not kept yet: all of the batch's contexts. */
const batches = new WeakMap<object, readonly HookContext[]>();

/** Called before the first handler of a dispatch runs. An event that has neither side does nothing. */
export function keepStoredHookRow(event: string, context: HookContext): void {
  const { result, previous } = context as { result?: unknown; previous?: unknown };
  if (BEFORE_WITH_PRE_IMAGE.has(event)) {
    // A predicate write's rows were all kept ahead of its first dispatch (`keepPreImages`).
    if (context.dispatch?.mode === 'per-row') return;
    if (isObject(previous)) preImages.set(context, copyRow(previous));
    else preImages.delete(context);
    return;
  }
  const hasPreImage = AFTER_WITH_PRE_IMAGE.has(event);
  if (!hasPreImage && event !== 'afterInsert' && (event !== 'afterFind' || Array.isArray(result))) return;
  const ahead = kept.get(context);
  if (ahead?.ahead) {
    ahead.ahead = false;
    return;
  }
  const batch = event === 'afterInsert' ? batches.get(context) : undefined;
  if (batch) {
    for (const row of batch) {
      batches.delete(row);
      kept.set(row, { result: copyRow(row.result), previous: undefined, ahead: row !== context });
    }
    return;
  }
  const carried = hasPreImage && preImages.has(context);
  kept.set(context, {
    result: copyRow(result),
    previous: carried ? preImages.get(context) : hasPreImage ? copyRow(previous) : undefined,
    ahead: false,
  });
  if (carried) preImages.delete(context);
}

/**
 * The contexts of a batch create, each with its row's `result`, before the first
 * row's `afterInsert` dispatch. Nothing is copied unless a handler matches.
 */
export function linkBatchRows(contexts: readonly HookContext[]): void {
  if (contexts.length > 1) for (const context of contexts) batches.set(context, contexts);
}

/** The pre-images of a predicate write's rows (`views`, as the hooks are handed them), before any row's `before*` handler runs. */
export function keepPreImages(rows: readonly object[], views: readonly unknown[]): void {
  rows.forEach((row, index) => preImages.set(row, copyRow(views[index])));
}

/**
 * Keep one row of a predicate write, before any row's `after*` handler runs.
 *
 * Its stored row is composed as the context's `result` is (the pre-image under
 * the payload: the statement answers a count, not rows), over the KEPT
 * pre-image. A date, a datetime or a time the payload spells another way than
 * the column stores it is put into the storage form the drivers write
 * (`temporalStorageForm`), so the row says what a by-id update of the same
 * values reads back.
 */
export function keepPredicateRow(
  afterContext: HookContext,
  row: object,
  schema: { fields?: unknown } | undefined,
  payload?: Record<string, unknown>,
): void {
  const previous = preImages.has(row) ? preImages.get(row) : copyRow((afterContext as { previous?: unknown }).previous);
  let result: Record<string, unknown> | undefined;
  if (payload) {
    const fields = schema?.fields as Record<string, { type?: unknown } | undefined> | undefined;
    result = { ...(previous as Record<string, unknown>) };
    for (const key of Object.keys(payload)) {
      // The coerced value of the composed row (a boolean column's 0/1), not the raw one.
      const value = copyValue((afterContext.result as Record<string, unknown> | undefined)?.[key], new Map());
      const kind = temporalComparandKind(fields?.[key]?.type);
      result[key] = kind ? temporalStorageForm(value, kind) : value;
    }
  }
  kept.set(afterContext, { result, previous, ahead: true });
}

type StoredHookRowLookup = (context: object) => StoredHookRow | undefined;

/** The lookups of every copy of this module in the process. It can be added to and asked, nothing else. */
interface StoredHookRowLookups {
  add(lookup: StoredHookRowLookup): void;
  /** What the first lookup that knows `context` answers. */
  find(context: object): StoredHookRow | undefined;
}

const LOOKUPS_SLOT = Symbol.for('objectstack.objectql.storedHookRowLookups');

/**
 * The process's list, made by the first copy of the module that loads. The slot
 * is neither writable nor configurable and the list is held in the two closures.
 *
 * `add` and `find` are the contract between releases of this package. A slot that
 * holds anything else is left as it is, and this copy then answers for its own
 * dispatches alone.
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

const ownLookup: StoredHookRowLookup = (context) => {
  const row = kept.get(context);
  return row && { result: copyRow(row.result), previous: copyRow(row.previous) };
};

const lookups = processLookups();
lookups.add(ownLookup);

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
 *
 * Otherwise the caller owns what it gets: each read of a kept row is a fresh copy.
 */
export function storedHookRow(context: HookContext): StoredHookRow {
  return ownLookup(context) ?? lookups.find(context)
    ?? { result: context?.result, previous: (context as { previous?: unknown } | undefined)?.previous };
}
