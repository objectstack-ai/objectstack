// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * May the rows of one object that one save creates be stored with ONE
 * multi-row insert, where the caller sends them one by one?
 *
 * One by one, a row is stored, and the roll-ups of its parent are current,
 * before the next row's own work begins. Together, every `beforeInsert` hook
 * runs before any row is stored, every `afterInsert` hook after all of them,
 * and the parent is recomputed once. On a remote database that is the
 * difference between a few trips a document and a few trips a line, under the
 * lock every other save waits for (#32500).
 *
 * `POST {basePath}/batch` promises that an operation reads what the ones before
 * it left, so the engine answers yes only where nothing can tell the two apart.
 * These can, and each keeps the rows one by one:
 *
 * - **An app's hook** that could look for the row before its own: one with
 *   `api.read` or `api.write`, or a handler outside the sandbox. One whose body
 *   reads `ctx.dispatch`, which numbers the rows of one insert. One on
 *   `afterInsert`, before which the parent's totals are made current for each
 *   row, with the parent's own hooks: an `async` one too, though it starts
 *   after the save has committed.
 * - **A hook or a middleware registered in code for the object by name.** A
 *   record-triggered flow that runs before the save is one. A code hook on every
 *   object is the platform's (audit, sharing, search) and concerns the one row
 *   it is handed.
 * - **A roll-up over the object that a rule reads** (`summary-rule-reads.ts`).
 *   Rules judge every total the parent passes through one by one, and only the
 *   last one together.
 * - **A computed field of the row that reads such a roll-up**: the row the
 *   caller is answered with would show the total without the rows before it.
 *
 * A hook with `batch: true` (#46004) keeps nothing one by one: it takes the rows
 * of an insert at once, and a row by itself is a batch of one. An app that has
 * one on the object says that its rows belong together, so there a rule of an
 * object that HOLDS the total (the parent, and the parents of that one) does not
 * keep them one by one either, and judges the last total alone. A rule or a
 * computed field of the row still does, and so does one of any other object.
 *
 * One thing shows only while the rows are stored: a permission or a sharing
 * rule on the parent that names the roll-up, so that a line which moves the
 * total decides whether the next one may be saved. The roll-up batch the save
 * runs in watches for such a read (`SummaryBatchScope.storingTogether`),
 * refuses the insert with {@link RowsToldApartError}, and the object's rows go
 * one by one from then on.
 *
 * What a yes does not cover is the refusal of a save: one row of many can be
 * refused for a reason that names no row. The door that asked runs a refused
 * save again one by one, and answers what that says. So the hooks of all the
 * save writes run a second time, with their first effects rolled back; one
 * that reaches what no rollback takes back keeps the rows one by one
 * ({@link WriteBeside}).
 */

import type { InsertRowListenersOptions } from '@objectstack/spec/contracts';
import type { Hook } from '@objectstack/spec/data';
import { isBatchHook } from './batch-hooks.js';
import { hookMatchesObject, hookNamesObject, type HookEntry } from './engine-top-level.js';
import { computesFromOwnRollUp, pendingRollUps, type RollUpReads } from './summary-batch-current-reads.js';
import { ruleReadKey } from './summary-rule-reads.js';

/** Rows stored together turned out to be told apart. The caller's to handle, by storing them one by one; nobody is answered with it. */
export class RowsToldApartError extends Error {
  constructor(object: string) {
    super(`The rows of '${object}' cannot be stored with one insert: a rule that reads their parent's total decides after each one. Store them one by one.`);
    this.name = 'RowsToldApartError';
  }
}

/**
 * Run `insert`, and pass a batch hook's refusal on once it has ended: a hook
 * stopped because its rows were told apart ({@link RowsToldApartError}) refused nothing.
 */
export async function tellBatchRefusal<T, O extends InsertRowListenersOptions>(options: O, insert: (options: O) => Promise<T>): Promise<T> {
  let refused = false;
  try {
    return await insert({ ...options, onBatchHookRefusal: () => { refused = true; } });
  } catch (error) {
    if (refused && !(error instanceof RowsToldApartError)) options.onBatchHookRefusal?.();
    throw error;
  }
}

/** A write of the same save, beside the rows asked about. */
export interface WriteBeside {
  object: string;
  action: 'create' | 'update' | 'delete';
}

const VERB = { create: 'Insert', update: 'Update', delete: 'Delete' } as const;

/** What a sandboxed body can do that a rollback takes back, or that nobody sees. */
const TAKEN_BACK = /^(api\..+|crypto\..+|log)$/;

/**
 * Could running this hook a second time be seen from outside the save? An
 * app's in-process handler, and a body that sends mail or appends to a
 * timeline. An `async` one runs once the save has committed, so once. In code,
 * a hook before the write registered for the object by name (a flow that runs
 * before the save), unless it said that it changes nothing (`accessReads`).
 * A hook with `batch: true` is not asked: it says that it takes the rows
 * together, and its documentation that a refused save runs it again.
 */
function repeatIsSeen(entry: HookEntry, event: string, object: string): boolean {
  if (!hookMatchesObject(entry, object)) return false;
  if (!entry.meta) return event.startsWith('before') && !entry.accessReads && hookNamesObject(entry, object);
  const { async, body, batch } = entry.meta as Partial<Hook>;
  if (batch === true) return false;
  if (async === true && event.startsWith('after')) return false;
  if (!body || typeof body !== 'object') return true;
  return body.language !== 'expression' && (!Array.isArray(body.capabilities) || body.capabilities.some((capability) => !TAKEN_BACK.test(capability)));
}

/** Would a second run of `writes` be seen? */
function aRepeatIsSeen(writes: readonly WriteBeside[], reads: RowsTogetherReads): boolean {
  return writes.some(({ object, action }) => reads.hasOwnMiddleware(object)
    || ['before', 'after'].some((phase) => reads.hooksOn(phase + VERB[action]).some((entry) => repeatIsSeen(entry, phase + VERB[action], object))));
}

/** What {@link rowsSavedTogether} reads of the engine. */
export interface RowsTogetherReads extends Pick<RollUpReads, 'descriptorsOf' | 'fieldsOf' | 'hooksOn'> {
  /** The `<object>.<field>` keys a rule of any object reads, but for the rules of the objects in `except`. */
  readByRules(except?: ReadonlySet<string>): ReadonlySet<string>;
  /** Is a middleware registered for `object` by name? */
  hasOwnMiddleware(object: string): boolean;
}

/** Could this app's hook tell a row stored by itself from one stored with others? */
function couldTell(hook: Partial<Hook>, event: InsertEvent): boolean {
  if (hook.batch === true) return false; // it is handed all of them, and one is a batch too
  if (event === 'afterInsert') return true;
  const body = hook.body;
  if (!body || typeof body !== 'object') return true;
  if (body.language === 'expression') return false;
  const capabilities: readonly string[] | undefined = body.capabilities;
  return !Array.isArray(capabilities) || capabilities.some((capability) => capability.startsWith('api.')) || /\bdispatch\b/.test(body.source);
}

type InsertEvent = 'beforeInsert' | 'afterInsert';
const INSERT_EVENTS: readonly InsertEvent[] = ['beforeInsert', 'afterInsert'];

/** Does a hook on an insert of `object` keep its rows one by one? */
function aHookCouldTell(object: string, hooksOn: RowsTogetherReads['hooksOn']): boolean {
  return INSERT_EVENTS.some((event) => hooksOn(event).some((entry: HookEntry) => hookMatchesObject(entry, object)
    && (entry.meta ? couldTell(entry.meta as Partial<Hook>, event) : hookNamesObject(entry, object))));
}

/** Does the app say, with a hook that takes all of them at once, that the rows of `object` belong together? */
function hasBatchHook(object: string, hooksOn: RowsTogetherReads['hooksOn']): boolean {
  return INSERT_EVENTS.some((event) => hooksOn(event).some((entry: HookEntry) => isBatchHook(entry) && hookMatchesObject(entry, object)));
}

/**
 * The fields that must hold the same value in every row stored together: the
 * parents the rows belong to (`master_detail`), so that a hook which numbers
 * the rows of one parent meets that parent's rows alone. `undefined`: store
 * them one by one.
 */
export function rowsSavedTogether(object: string, beside: readonly WriteBeside[], reads: RowsTogetherReads): readonly string[] | undefined {
  const fields = reads.fieldsOf(object);
  if (aRepeatIsSeen([{ object, action: 'create' }, ...beside], reads)) return undefined;
  if (!fields || reads.hasOwnMiddleware(object) || aHookCouldTell(object, reads.hooksOn) || computesFromOwnRollUp(object, reads)) return undefined;
  const holders = pendingRollUps([object], reads);
  const judgedOnce = hasBatchHook(object, reads.hooksOn) ? new Set([...holders.keys()].filter((holder) => holder !== object)) : undefined;
  const read = reads.readByRules(judgedOnce);
  for (const [holder, names] of holders) {
    for (const name of names) if (read.has(ruleReadKey(holder, name))) return undefined;
  }
  return Object.keys(fields).filter((name) => fields[name]?.type === 'master_detail');
}
