// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44439] The stored row and its pre-image, as the engine handed them to a
 * dispatch, for the platform code that RECORDS or DECIDES from them.
 *
 * An app's hook may shape the answer of a write: assign `ctx.result`, or edit
 * it in place. It may do so at any priority, so no order of hooks gives a later
 * handler the row as stored. And `ctx.previous` is the engine's own row, one
 * object for both phases of a write, so an edit a `before*` handler makes to it
 * is still there after the write. So whatever records or decides from the row
 * reads it here and not off the context: a platform handler through
 * {@link storedHookRow}, the engine's own roll-up and realtime event through
 * {@link storedAnswer} and the two pre-image readers beside it.
 *
 * ## What is kept, and when
 *
 * {@link keepStoredHookRow} runs before the FIRST handler of a dispatch:
 *
 *  - `beforeUpdate` / `beforeDelete` of one record: a copy of `ctx.previous`,
 *    the pre-image;
 *  - `afterInsert` / `afterUpdate` / `afterDelete`: a copy of `ctx.result`, and
 *    the pre-image the before phase kept (or, where no `before*` handler ran, a
 *    copy of `ctx.previous`). A by-id update that read its row again in between
 *    has put that row in its place ({@link renewPreImage});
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
 * context, and {@link storedHookRow} (`@objectstack/core`, which holds the list
 * this module adds its lookup to) answers a fresh copy to each caller. A
 * value of a driver's own class (an id or number type) is the exception: it has
 * no general copy and is kept by reference.
 */

import type { HookContext } from '@objectstack/spec/data';
import { addStoredHookRowLookup, temporalComparandKind, temporalStorageForm } from '@objectstack/core';
import type { StoredHookRow } from '@objectstack/core';

export { storedHookRow } from '@objectstack/core';
export type { StoredHookRow } from '@objectstack/core';

const EXPIRED_MARK: unique symbol = Symbol('objectql.expiredRowDelete');

/** The records one delete of the lifecycle service names: an object, and the ids. */
interface ExpiredRows {
  readonly object: string;
  /** Absent only where the engine cannot read rows, so the service deletes by the cutoff and has no ids. */
  readonly ids?: ReadonlySet<string>;
}

/**
 * [ADR-0057 §3.3] The lifecycle service's mark on a delete it issues because
 * the declared time of `ids` is over: spread into that delete's options. It is
 * kept with the row and answered as {@link StoredHookRow.expired}, which the
 * audit writer reads.
 *
 * It names the records, and holds for those alone: {@link expiredMark} compares
 * it with the row each `afterDelete` is about. So what goes with an expired
 * record, or is deleted in the course of its delete, is recorded as ever.
 *
 * On the options, never on the context, which a cascade hands to the deletes it
 * issues and a hook's `ctx.api` inherits. ⛔ Not re-exported by `index.ts` or
 * `core.ts`.
 */
export function expiredRowDelete(object: string, ids?: readonly unknown[]): object {
  const rows: ExpiredRows = Object.freeze({ object, ...(ids ? { ids: new Set(ids.map(String)) } : {}) });
  return { [EXPIRED_MARK]: rows };
}

/** Whether the row an `afterDelete` context is about is one its delete's mark names. Read before the first handler of that phase runs. */
function expiredMark(event: string, context: HookContext): { expired?: true } {
  if (event !== 'afterDelete') return {};
  const { id, options } = (context.input ?? {}) as { id?: unknown; options?: { [EXPIRED_MARK]?: ExpiredRows } };
  const rows = options?.[EXPIRED_MARK];
  if (!rows || rows.object !== context.object) return {};
  return !rows.ids || rows.ids.has(String(id)) ? { expired: true } : {};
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
  /** The very object the handlers are handed as `ctx.result`, to be compared and never read. */
  readonly handed: unknown;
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
      kept.set(row, { result: copyRow(row.result), previous: undefined, handed: row.result, ahead: row !== context });
    }
    return;
  }
  const carried = hasPreImage && preImages.has(context);
  kept.set(context, {
    result: copyRow(result),
    previous: carried ? preImages.get(context) : hasPreImage ? copyRow(previous) : undefined,
    handed: result,
    ahead: false,
    ...expiredMark(event, context),
  });
  if (carried) preImages.delete(context);
}

/**
 * [#47837] `row` is the pre-image from here on: a by-id update read its row
 * again under the lock its statement runs under, after the `beforeUpdate`
 * handlers, and another update may have changed it since they were handed
 * theirs. Without this the after phase carried the older one on. Nothing to do
 * where no handler ran: the after phase then copies `ctx.previous`.
 *
 * `first` is the row as it was read before the handlers. See {@link renewed}.
 */
export function renewPreImage(context: HookContext, row: unknown, first: unknown): void {
  if (preImages.has(context)) preImages.set(context, renewed(row, first, preImages.get(context)));
}

/**
 * [#47876] {@link renewPreImage} for the rows of a predicate write: `rows` are
 * the ones its statement replaced, `views` the same as the hooks are handed
 * them, `first` the rows as they were read before the handlers.
 */
export function renewPreImages(rows: readonly Record<string, unknown>[], views: readonly unknown[], first: readonly Record<string, unknown>[]): void {
  const before = new Map(first.map((row) => [String(row?.id), row]));
  rows.forEach((row, index) => {
    const was = before.get(String(row?.id));
    if (was && was !== row && preImages.has(was)) preImages.set(row, renewed(views[index], was, preImages.get(was)));
  });
}

/**
 * [#47876] Each matched row's id as it was read. The write reads the rows again
 * by these ids, and a `before*` handler is handed the rows themselves: one that
 * edited or deleted `ctx.previous.id` would have it read another row, or none.
 */
export function restoreRowIds(rows: readonly Record<string, unknown>[]): void {
  for (const row of rows) {
    const { id } = storedMatchedRow(row);
    if (row.id !== id) row.id = id;
  }
}

/**
 * A copy of `row`, read again after the handlers. A driver that hands out its
 * own nested objects (the in-memory one copies a row one level deep) answers
 * both reads with the same object, and a handler that edited it in place edited
 * that. Such a value is taken from `kept`, the copy made before any handler ran.
 */
function renewed(row: unknown, first: unknown, kept: unknown): unknown {
  const copy = copyRow(row);
  if (!isObject(row) || !isObject(first) || !isObject(kept)) return copy;
  for (const [key, value] of Object.entries(row)) {
    if (isObject(value) && value === (first as Record<string, unknown>)[key]) {
      (copy as Record<string, unknown>)[key] = copyValue((kept as Record<string, unknown>)[key], new Map());
    }
  }
  return copy;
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
  if (!preImages.has(row)) preImages.set(row, copyRow((afterContext as { previous?: unknown }).previous));
  const previous = preImages.get(row);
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
  kept.set(afterContext, { result, previous, handed: afterContext.result, ahead: true, ...expiredMark(afterContext.event, afterContext) });
}

addStoredHookRowLookup((context) => {
  const row = kept.get(context);
  return row && { result: copyRow(row.result), previous: copyRow(row.previous), ...(row.expired ? { expired: true as const } : {}) };
});

/**
 * What the write behind `context` answered, for the roll-up and the realtime
 * event: `row` as it was before the first `after*` handler ran. `row` is the row
 * the engine holds, and `context.result` was made of it by `coerceBooleanFields`,
 * which answers the SAME row when it converts nothing.
 *
 * `row` itself where no handler matched. Otherwise a copy, with each boolean in
 * the spelling `row` has it in: where the handlers were handed a converted copy,
 * `row` still holds what the driver answered.
 */
export function storedAnswer(context: object, row: unknown): unknown {
  const stored = kept.get(context);
  if (!stored || !isObject(row)) return row;
  const copy = copyRow(stored.result) as Record<string, unknown>;
  if (stored.handed === row || Array.isArray(row)) return copy;
  for (const key of Object.keys(copy)) if (typeof copy[key] === 'boolean') copy[key] = (row as Record<string, unknown>)[key];
  return copy;
}

/**
 * The pre-image of a by-id write, for the roll-up and the realtime event: `row`
 * as it was before the first handler of either phase ran, and `row` itself where
 * none did. The kept row, not a copy: the engine reads it and hands it to no one.
 */
export function storedPreImage(context: object, row: Record<string, unknown>): Record<string, unknown> {
  return (kept.get(context)?.previous ?? preImages.get(context) ?? row) as Record<string, unknown>;
}

/** {@link storedPreImage} for one matched row of a predicate write. */
export function storedMatchedRow(row: Record<string, unknown>): Record<string, unknown> {
  return (preImages.get(row) ?? row) as Record<string, unknown>;
}

/** The payload of a write as it is now, for the realtime event: a copy an `after*` handler cannot reach. */
export function copyPayload(payload: unknown): unknown {
  return copyRow(payload);
}
