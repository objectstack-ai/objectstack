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
 *  - `beforeUpdate` / `beforeDelete`: a copy of `ctx.previous`, the pre-image;
 *  - `afterInsert` / `afterUpdate` / `afterDelete`: a copy of `ctx.result`, and
 *    the pre-image the before phase kept (or, where no `before*` handler ran, a
 *    copy of `ctx.previous`);
 *  - `afterFind` of ONE record: a copy of it. A list is not kept: nothing the
 *    platform records names a list's rows, and copying each page would be paid
 *    by every read.
 *
 * A predicate (`multi: true`) write gives each row a fresh context per phase,
 * so its pre-images are carried by the ROW ({@link carryPreImage}), and every
 * row's pair is kept before the first row's handlers run
 * ({@link keepPredicateRow}): the rows share one payload, so an edit in place
 * to a nested value of one row's answer is seen by the next one's.
 *
 * ## Why nothing an app holds reaches the copy
 *
 * The copies are deep and live in a map private to this module, not on the
 * context, and {@link storedHookRow} answers a fresh copy to each caller.
 *
 * ## More than one copy of this module in a process
 *
 * `index` and `core` are bundled apart, each as ESM and as CJS, and a reader
 * (plugin-audit imports `core`) is usually not in the bundle the engine is in.
 * So every copy of the module lists its own lookup under a registered symbol,
 * and a read asks each of them. The maps themselves are never listed.
 */

import type { HookContext } from '@objectstack/spec/data';
import { temporalComparandKind, temporalStorageForm } from '@objectstack/core';

/** A write's two sides as stored. `result` is what the write answered before any handler ran, `previous` the pre-image. */
export interface StoredHookRow {
  /** Create / update: the row as stored, `null` where the write read none back. Delete: the driver's answer, or `undefined`. */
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
 * A deep copy of a value: plain objects, arrays, dates and binary values. An
 * instance of any other class (a driver's own id or number type) has no general
 * copy and is kept by reference.
 */
function copyValue(value: unknown, seen: Map<object, unknown>): unknown {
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

/** Called before the first handler of a dispatch runs. An event that has neither side does nothing. */
export function keepStoredHookRow(event: string, context: HookContext): void {
  const { result, previous } = context as { result?: unknown; previous?: unknown };
  if (BEFORE_WITH_PRE_IMAGE.has(event)) {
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
  const carried = hasPreImage && preImages.has(context);
  kept.set(context, {
    result: copyRow(result),
    previous: carried ? preImages.get(context) : hasPreImage ? copyRow(previous) : undefined,
    ahead: false,
  });
  if (carried) preImages.delete(context);
}

/** A predicate write's row carries the pre-image its `before*` context kept to its `after*` context. */
export function carryPreImage(beforeContext: HookContext, row: object): void {
  if (preImages.has(beforeContext)) preImages.set(row, preImages.get(beforeContext));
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

const LOOKUPS_SLOT: unique symbol = Symbol.for('objectstack.objectql.storedHookRowLookups') as never;

const ownLookup: StoredHookRowLookup = (context) => {
  const row = kept.get(context);
  return row && { result: copyRow(row.result), previous: copyRow(row.previous) };
};

const lookups = ((globalThis as Record<symbol, unknown>)[LOOKUPS_SLOT] ??= []) as StoredHookRowLookup[];
lookups.push(ownLookup);

/**
 * The stored row and the pre-image of the dispatch `context` belongs to,
 * whatever a hook did to `ctx.result` or `ctx.previous`. For an `after*`
 * handler that records or decides; one that only hands the answer on reads
 * `ctx.result`.
 *
 * The caller owns what it gets: each read is a fresh copy. A context no engine
 * dispatched (a handler called directly) has nothing kept and answers its own
 * two members.
 */
export function storedHookRow(context: HookContext): StoredHookRow {
  const own = ownLookup(context);
  if (own) return own;
  for (const lookup of lookups) {
    const row = lookup === ownLookup ? undefined : lookup(context);
    if (row) return row;
  }
  return { result: context?.result, previous: (context as { previous?: unknown } | undefined)?.previous };
}
