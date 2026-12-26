// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Hooks with `batch: true` (#46004): one run for all records of one insert.
 *
 * ## What such a hook is handed
 *
 * A context of its own ({@link openBatchContext}), built over the contexts the
 * engine makes for the records one by one. It has `records`, one per record, and
 * the members of a hook context that are about the call (`api`, `user`,
 * `session`, …). The members about ONE record are on the record; reading one on
 * `ctx` throws a sentence that says so, never `undefined`.
 *
 * A record's `input` on `beforeInsert` is the very view a per-record hook has as
 * `ctx.input`. So what the engine keeps per record holds here without a line for
 * it: which fields were written by a hook and not by the caller
 * (`hook-write-provenance.ts`), and which read-only values were withheld.
 *
 * ## The order of the hooks of one insert
 *
 * With no such hook on the object, nothing here runs. With one, the hooks run in
 * stretches of their priority order ({@link dispatchInsertHooks}): the per-record
 * hooks before it, for every record in turn, then the batch hook once, then the
 * per-record hooks after it. A dispatch from elsewhere, of one record, needs none
 * of this: the wrapper of the hook opens a batch of one (`hook-wrappers.ts`).
 */

import type { HookContext, HookEventType, HookNoticeSetter } from '@objectstack/spec/data';
import { BATCH_HOOK_ABSENT_MEMBERS, batchHookMemberRefused } from '@objectstack/spec/data';
import type { InsertRowListenersOptions } from '@objectstack/spec/contracts';
import { hookMatchesObject, type HookEntry } from './engine-top-level.js';
import { bindHookNotice } from './hook-notice.js';
import { copyValue, keepStoredHookRow } from './hook-stored-row.js';
import { isHookTimeLimit } from './hook-time-limit.js';
import { dispatchHooksExplainingWithheldReadonly } from './hook-withheld-readonly-fault.js';

type InsertEvent = 'beforeInsert' | 'afterInsert';

/** Reads a title of one record: `row` is the context the engine made for it. */
export type BatchRecordTitleReader = (row: HookContext, field: unknown) => Promise<string | null>;

interface Batch {
  /** The contexts of the records the hook runs for, in order. */
  rows: readonly HookContext[];
  /** Set by the runtime, which holds the reader of titles. */
  readTitle?: BatchRecordTitleReader;
}

const batches = new WeakMap<object, Batch>();

/** Does this registration belong to a hook with `batch: true`? */
export function isBatchHook(entry: Pick<HookEntry, 'meta'>): boolean {
  return (entry.meta as { batch?: unknown } | undefined)?.batch === true;
}

/** The contexts of the records of a batch hook's `context`; `undefined` for any other context. */
export function batchHookRows(context: unknown): readonly HookContext[] | undefined {
  return typeof context === 'object' && context !== null ? batches.get(context)?.rows : undefined;
}

/** Give `record.title(field?)` of an in-process batch hook its reader. */
export function bindBatchRecordTitles(context: object, readTitle: BatchRecordTitleReader): void {
  const batch = batches.get(context);
  if (batch) batch.readTitle = readTitle;
}

/** The refusal of a write to what a batch hook may only read. */
function readOnly(what: string): never {
  throw new TypeError(
    `\`${what}\` is read-only in a hook with \`batch: true\`: the records are stored already. `
      + 'To change what is stored, set the field in a `beforeInsert` hook.',
  );
}

/** A copy of `value`, with a refusal on every write to it at any depth. */
function readOnlyCopy<T>(value: T, what: string): T {
  const views = new WeakMap<object, object>();
  const refuse = (): never => readOnly(what);
  const view = (member: unknown): unknown => {
    if (typeof member !== 'object' || member === null) return member;
    // A date, or a value of a driver's own class, works on its own object only. It is a copy.
    if (!Array.isArray(member) && Object.prototype.toString.call(member) !== '[object Object]') return member;
    let made = views.get(member);
    if (!made) {
      made = new Proxy(member, {
        get: (target, key, receiver) => view(Reflect.get(target, key, receiver)),
        set: refuse,
        defineProperty: refuse,
        deleteProperty: refuse,
        setPrototypeOf: refuse,
      });
      views.set(member, made);
    }
    return made;
  };
  return view(copyValue(value, new Map())) as T;
}

/** One entry of `ctx.records`. */
function recordOf(row: HookContext, event: string, batch: Batch): object {
  const index = row.dispatch?.index ?? 0;
  const after = event === 'afterInsert';
  let result: { readonly view: unknown } | undefined;
  let input: { readonly view: unknown } | undefined;
  const members = {
    index,
    /** The live view on `beforeInsert`: a per-record hook of another stretch may have replaced the payload. */
    get input(): unknown {
      if (!after) return row.input;
      return (input ??= { view: readOnlyCopy({ ...row.input }, 'record.input') }).view;
    },
    get result(): unknown {
      if (!after) return undefined;
      return (result ??= { view: readOnlyCopy(row.result, 'record.result') }).view;
    },
    title: async (field?: unknown): Promise<string | null> => {
      if (!batch.readTitle) throw new Error('`record.title` is not available: this hook runs without the runtime that reads titles.');
      return batch.readTitle(row, field);
    },
    notice: (message: string): void => { (row.notice as HookNoticeSetter)(message); },
  };
  const refuse = (key: string | symbol): never => {
    throw new TypeError(
      `Cannot set \`record.${String(key)}\` in a hook with \`batch: true\`: the fields of a record are in its \`input\`. `
        + (key === 'input' ? 'Set them one by one, `record.input.<field> = …`.' : `Write \`record.input.${String(key)} = …\`.`),
    );
  };
  return new Proxy(members, {
    set: (_target, key) => refuse(key),
    defineProperty: (_target, key) => refuse(key),
    deleteProperty: (_target, key) => refuse(key),
  });
}

/**
 * The context of one batch run over `rows`, the contexts of the records of one
 * insert. Everything about the call is the same on each of them, so it is taken
 * from the first.
 */
export function openBatchContext(event: string, rows: readonly HookContext[]): HookContext {
  const first = rows[0]!;
  const batch: Batch = { rows };
  let records: readonly object[] | undefined;
  const context = {
    object: first.object,
    event: event as HookEventType,
    session: first.session,
    provenance: first.provenance,
    user: first.user,
    api: first.api,
    transaction: first.transaction,
    ql: first.ql,
  };
  Object.defineProperty(context, 'records', {
    enumerable: true,
    // Made when the hook asks, after its `condition` chose the records.
    get: () => (records ??= Object.freeze(batch.rows.map((row) => recordOf(row, event, batch)))),
  });
  for (const member of BATCH_HOOK_ABSENT_MEMBERS) {
    const refuse = (): never => { throw new TypeError(batchHookMemberRefused(member)); };
    Object.defineProperty(context, member, { get: refuse, set: refuse });
  }
  batches.set(context, batch);
  return context as unknown as HookContext;
}

/** Leave only the records `keep` answers yes for, and say how many are left. */
export function keepBatchRows(context: HookContext, keep: (row: HookContext) => boolean): number {
  const batch = batches.get(context)!;
  batch.rows = batch.rows.filter(keep);
  return batch.rows.length;
}

/**
 * Tell the door that a batch hook refused the insert itself (`onBatchHookRefusal`).
 * A hook stopped at its time limit has refused nothing: more records take longer.
 */
export function reportBatchRefusal(context: HookContext, err: unknown): void {
  if (isHookTimeLimit(err)) return;
  const { options } = (batchHookRows(context)?.[0]?.input ?? {}) as { options?: InsertRowListenersOptions };
  options?.onBatchHookRefusal?.();
}

/** What {@link dispatchInsertHooks} needs of the engine. */
export interface InsertHookHost {
  hooksOn(event: string): readonly HookEntry[];
  /** `triggerHooks`; with `only`, those registrations alone, over a row that is kept already. */
  trigger(event: string, context: HookContext, only?: readonly HookEntry[]): Promise<void>;
}

/** One record of the insert: its context, and the read-only values its hooks do not see. */
export interface InsertHookRow {
  readonly context: HookContext;
  readonly withheld?: Record<string, unknown>;
}

/** Must the hooks of this insert run in stretches? Only with a batch hook on the object that is not switched off with the app's automations. */
export function runsInStretches(host: InsertHookHost, event: InsertEvent, rows: readonly InsertHookRow[]): boolean {
  const first = rows[0]?.context;
  if (!first || first.session?.skipAutomations === true) return false;
  return host.hooksOn(event).some((entry) => isBatchHook(entry) && hookMatchesObject(entry, first.object));
}

/** The registrations in runs of per-record hooks, each batch hook by itself. */
function stretchesOf(entries: readonly HookEntry[]): HookEntry[][] {
  const stretches: HookEntry[][] = [];
  let open: HookEntry[] | undefined;
  for (const entry of entries) {
    if (isBatchHook(entry)) {
      stretches.push([entry]);
      open = undefined;
    } else if (open) {
      open.push(entry);
    } else {
      stretches.push(open = [entry]);
    }
  }
  return stretches;
}

/** Run every hook of an insert whose hooks run in stretches ({@link runsInStretches}). */
export async function dispatchInsertHooks(host: InsertHookHost, event: InsertEvent, rows: readonly InsertHookRow[]): Promise<void> {
  const contexts = rows.map((row) => row.context);
  const object = contexts[0]!.object;
  const withheldFromAny = Object.assign({}, ...rows.map((row) => row.withheld)) as Record<string, unknown>;
  for (const context of contexts) {
    keepStoredHookRow(event, context);
    bindHookNotice(event, context);
  }
  for (const stretch of stretchesOf(host.hooksOn(event).filter((entry) => hookMatchesObject(entry, object)))) {
    if (isBatchHook(stretch[0]!)) {
      await dispatchHooksExplainingWithheldReadonly(withheldFromAny, event,
        () => host.trigger(event, openBatchContext(event, contexts), stretch), 'record.input');
      continue;
    }
    for (const { context, withheld } of rows) {
      await dispatchHooksExplainingWithheldReadonly(withheld, event, () => host.trigger(event, context, stretch));
    }
  }
}
