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
 * ({@link WriteBeside}). Not asked: a hook in code on every object, and what
 * the platform's own hooks do on its own objects.
 */

import type { Hook } from '@objectstack/spec/data';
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

/** A write of the same save, beside the rows asked about. */
export interface WriteBeside {
  object: string;
  action: 'create' | 'update' | 'delete';
}

const VERB = { create: 'Insert', update: 'Update', delete: 'Delete' } as const;

/** What a sandboxed body can do that a rollback takes back, or that leaves no more than a line in the log. */
const TAKEN_BACK = /^(api\..+|crypto\..+|log)$/;

/** The writes a hook runs on: `beforeInsert` … `afterDelete`. */
const WRITE_EVENTS = Object.values(VERB).flatMap((verb) => [`before${verb}`, `after${verb}`]);

const capabilitiesOf = (hook: Partial<Hook>): readonly string[] | undefined =>
  (hook.body && typeof hook.body === 'object' ? (hook.body.language === 'expression' ? [] : hook.body.capabilities) : undefined);

/**
 * Could running this app's hook a second time be seen from outside the save?
 * An in-process handler, and a body that sends mail or appends to a timeline.
 * An `async` one runs once the save has committed, so once.
 */
function repeatIsSeen(hook: Partial<Hook>, event: string): boolean {
  if (hook.async === true && event.startsWith('after')) return false;
  return capabilitiesOf(hook)?.every((capability) => TAKEN_BACK.test(capability)) !== true;
}

/** May this app's hook write other records, and so run their hooks? */
const writesOthers = (hook: Partial<Hook>): boolean => capabilitiesOf(hook)?.some((capability) => capability === 'api.write' || capability === 'api.transaction') === true;

/**
 * Would a second run of `writes` be seen? Asked of the hooks on them, and of
 * every hook on an app's objects when one of those writes other records. A hook in code
 * registered for one of the objects by name counts (a flow that runs before
 * the save, a plugin's own), unless it said what it changes (`accessReads`: a
 * sharing rule, a flow that waits for the commit).
 */
function aRepeatIsSeen(writes: readonly WriteBeside[], reads: RowsTogetherReads): boolean {
  let others = false;
  for (const { object, action } of writes) {
    if (reads.hasOwnMiddleware(object)) return true;
    for (const event of [`before${VERB[action]}`, `after${VERB[action]}`]) {
      for (const entry of reads.hooksOn(event)) {
        if (!hookMatchesObject(entry, object)) continue;
        const hook = entry.meta as Partial<Hook> | undefined;
        if (hook ? repeatIsSeen(hook, event) : !entry.accessReads && hookNamesObject(entry, object)) return true;
        others ||= hook !== undefined && writesOthers(hook);
      }
    }
  }
  return others && WRITE_EVENTS.some((event) => reads.hooksOn(event).some((entry) => (entry.meta
    ? repeatIsSeen(entry.meta as Partial<Hook>, event)
    : !entry.accessReads && [entry.object ?? []].flat().some((name) => name !== '*' && !name.startsWith('sys_')))));
}

/** What {@link rowsSavedTogether} reads of the engine. */
export interface RowsTogetherReads extends Pick<RollUpReads, 'descriptorsOf' | 'fieldsOf' | 'hooksOn'> {
  /** The `<object>.<field>` keys a rule of any object reads. */
  readByRules(): ReadonlySet<string>;
  /** Is a middleware registered for `object` by name? */
  hasOwnMiddleware(object: string): boolean;
}

/** Could this app's hook tell a row stored by itself from one stored with others? */
function couldTell(hook: Partial<Hook>, event: InsertEvent): boolean {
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

/**
 * The fields that must hold the same value in every row stored together: the
 * parents the rows belong to (`master_detail`), so that a hook which numbers
 * the rows of one parent meets that parent's rows alone. `undefined`: store
 * them one by one.
 */
export function rowsSavedTogether(object: string, beside: readonly WriteBeside[], reads: RowsTogetherReads): readonly string[] | undefined {
  const fields = reads.fieldsOf(object);
  if (!fields || reads.hasOwnMiddleware(object) || aHookCouldTell(object, reads.hooksOn) || computesFromOwnRollUp(object, reads)) return undefined;
  const read = reads.readByRules();
  const rollUps = pendingRollUps([object], reads);
  const parents = [...rollUps.keys()].map((holder): WriteBeside => ({ object: holder, action: 'update' }));
  if (aRepeatIsSeen([{ object, action: 'create' }, ...beside, ...parents], reads)) return undefined;
  for (const [holder, names] of rollUps) {
    for (const name of names) if (read.has(ruleReadKey(holder, name))) return undefined;
  }
  return Object.keys(fields).filter((name) => fields[name]?.type === 'master_detail');
}
