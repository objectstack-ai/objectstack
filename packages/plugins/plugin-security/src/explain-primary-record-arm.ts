// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] The explainer's record pass over a PRIMARY-RECORD ARM in the
 * sharing service's read filter: **the arm is resolved at the record.**
 *
 * For a task or a note the sharing service adds one arm per object its
 * `object_name` column holds: `{ object_name: P, record_id: { $in:
 * ReadableIds.of(P) } }`, "this row points at a record of P the caller can
 * read". The read hands that leaf to the engine, which composes P's own read
 * scope into the statement. The record pass matches the filter against one
 * record in process, where a leaf is not a list, so it asks the leaf ONE
 * question about the judged record: can the explained principal read the
 * record of P this row points at? That is one caller-scoped read of P by id
 * ({@link ReadableParentRecordResolver}, wired by the plugin), so P's own
 * sharing, RLS and object permissions decide, as they decide the read. ⛔ No
 * scope restated by hand.
 *
 * Each arm's leaf is then replaced, in a copy of the filter, by what it holds
 * of the judged record: `[record_id]` when the row points at P and the
 * principal reads that record, and nothing otherwise. An arm that holds
 * nothing is left out of the `$or` it sits in, so the published `rowFilter`
 * names the one arm that admits the record, or none. ⛔ It never carries the
 * leaf: its brand is a symbol no JSON keeps.
 *
 * What it does not resolve is refused (`INTERNAL_ERROR` / 500, logged at
 * `error` once per log), ⛔ never read as an ordinary comparand: a
 * `ReadableIds` leaf anywhere but that arm, and any leaf where the host wired
 * no resolver.
 */

import { fixedReadLeafRefusal, isAskedByAWrite, type ReadableIdsRefusalLog } from '@objectstack/core';
import { isComposedReadableIds, isReadableIds, type ReadableIds } from '@objectstack/spec/data';

/** The evaluator the explainer's refusals name. */
export const EXPLAIN_PRIMARY_RECORD_ARM_EVALUATOR = 'plugin-security explain';

/** The column of the arm that names the parent object, and the one that holds its record's id. */
const PARENT_OBJECT_COLUMN = 'object_name';
const PARENT_RECORD_COLUMN = 'record_id';

/**
 * Of `ids`, the records of `parentObject` the explained principal can read:
 * one read of `parentObject` under that principal's `context`, keyed by the ids.
 * A rejection is the read failing.
 */
export type ReadableParentRecordResolver = (
  parentObject: string,
  ids: readonly string[],
  context: unknown,
) => Promise<ReadonlySet<string>>;

const LOGGED = new WeakSet<object>();

function isPlainContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Does `filter` carry a `ReadableIds` leaf anywhere? */
export function carriesReadableIdsLeaf(filter: unknown): boolean {
  const onPath = new Set<object>();
  const visit = (value: unknown): boolean => {
    if (isReadableIds(value)) return true;
    // A composed leaf is the engine's, built at its executor boundary: the
    // sharing service places none, and the fixed-read-leaf pass judges it.
    if (isComposedReadableIds(value)) return false;
    if (!isPlainContainer(value) || onPath.has(value)) return false;
    onPath.add(value);
    try {
      return (Array.isArray(value) ? value : Object.values(value)).some(visit);
    } finally {
      onPath.delete(value);
    }
  };
  return visit(filter);
}

function refusal(at: string, object: string, why: string, log: ReadableIdsRefusalLog | undefined): Error {
  const err = fixedReadLeafRefusal(
    EXPLAIN_PRIMARY_RECORD_ARM_EVALUATOR,
    `the sharing read filter of '${object}': ${at} holds a ReadableIds leaf${why} The explanation was NOT ` +
      'produced, rather than match the leaf as an ordinary comparand or publish it.',
    object,
  );
  if (log !== undefined && !LOGGED.has(log)) {
    LOGGED.add(log);
    log.error?.(err.message);
  }
  return err;
}

/** The arm's leaf, when `node` is `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }` and nothing else. */
function armLeafOf(node: unknown): ReadableIds | undefined {
  if (!isPlainContainer(node) || Array.isArray(node)) return undefined;
  const keys = Object.keys(node);
  if (keys.length !== 2 || typeof node[PARENT_OBJECT_COLUMN] !== 'string') return undefined;
  const spec = node[PARENT_RECORD_COLUMN];
  if (!isPlainContainer(spec) || Array.isArray(spec)) return undefined;
  const ops = Object.keys(spec);
  if (ops.length !== 1 || ops[0] !== '$in' || !isReadableIds(spec.$in)) return undefined;
  return spec.$in.object === node[PARENT_OBJECT_COLUMN] ? spec.$in : undefined;
}

/**
 * `filter` with every primary-record arm resolved at `record` (see the module
 * note), or `filter` itself, by reference, when it carries no `ReadableIds`
 * leaf.
 *
 * Two failures, kept apart as the fixed-read-leaf pass keeps them: the refusal
 * of a leaf the pass does not resolve is THROWN, before any read; the
 * resolver's rejection REJECTS the returned promise, which the record pass
 * reads as the read filter failing.
 */
export function resolvePrimaryRecordArmsAtRecord(
  filter: unknown,
  object: string,
  record: Record<string, unknown>,
  context: unknown,
  resolve: ReadableParentRecordResolver | undefined,
  log: ReadableIdsRefusalLog | undefined,
): Promise<unknown> {
  if (!carriesReadableIdsLeaf(filter)) return Promise.resolve(filter);
  // Find the arms first, so a misplaced leaf is refused before anything is read.
  const arms = new Set<object>();
  const onPath = new Set<object>();
  const find = (value: unknown, at: string): void => {
    if (isComposedReadableIds(value)) return;
    if (isReadableIds(value)) {
      throw refusal(
        at, object,
        ', where the record pass resolves none: it resolves the leaf of a primary-record arm, ' +
          '{ object_name: P, record_id: { $in: ReadableIds.of(P) } } (ADR-0139 D7).',
        log,
      );
    }
    if (!isPlainContainer(value) || onPath.has(value)) return;
    if (armLeafOf(value) !== undefined) {
      arms.add(value);
      return;
    }
    onPath.add(value);
    try {
      if (Array.isArray(value)) value.forEach((item, i) => find(item, `${at}[${i}]`));
      else for (const key of Object.keys(value)) find(value[key], `${at}.${key}`);
    } finally {
      onPath.delete(value);
    }
  };
  find(filter, 'rowFilter');
  if (resolve === undefined) {
    throw refusal(
      'rowFilter', object,
      ' with no reader of the parent record wired for the record pass (resolveReadableParentRecord).',
      log,
    );
  }
  const pointedObject = record[PARENT_OBJECT_COLUMN];
  const pointedId = record[PARENT_RECORD_COLUMN];
  const pointsAt = typeof pointedObject === 'string' && pointedObject.length > 0 && pointedId != null && pointedId !== ''
    ? { object: pointedObject, id: String(pointedId) }
    : undefined;
  return (async () => {
    // At most one arm names the object this row points at; only that one is asked.
    let admitted = false;
    if (pointsAt !== undefined && [...arms].some((arm) => armLeafOf(arm)!.object === pointsAt.object)) {
      admitted = (await resolve(pointsAt.object, [pointsAt.id], context)).has(pointsAt.id);
    }
    const substitute = (value: unknown): unknown => {
      if (!isPlainContainer(value) || !carriesReadableIdsLeaf(value)) return value;
      if (arms.has(value)) {
        const leaf = armLeafOf(value)!;
        const held = admitted && pointsAt !== undefined && leaf.object === pointsAt.object ? [pointsAt.id] : [];
        return { [PARENT_OBJECT_COLUMN]: leaf.object, [PARENT_RECORD_COLUMN]: { $in: held } };
      }
      if (Array.isArray(value)) return value.map(substitute);
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) out[key] = substitute(value[key]);
      if (Array.isArray(out.$or)) {
        const source = value.$or as unknown[];
        const kept = out.$or.filter((arm, i) => {
          if (!arms.has(source[i] as object)) return true;
          return ((arm as Record<string, { $in: unknown[] }>)[PARENT_RECORD_COLUMN]!.$in).length > 0;
        });
        // Every arm emptied is the empty set: one emptied arm keeps saying so.
        out.$or = kept.length > 0 ? kept : out.$or.slice(0, 1);
        if ((out.$or as unknown[]).length === 1 && Object.keys(out).length === 1) return (out.$or as unknown[])[0];
      }
      return out;
    };
    return substitute(filter);
  })();
}

/**
 * A resolver for a batch of explanations: one question per (context, parent
 * object, record id) is read once, and every later record of the batch that points at
 * the same parent record is answered from that read. A question on a write's
 * behalf (`askedByAWrite`) is another question.
 */
export function memoizedReadableParentRecordResolver(): (
  resolve: ReadableParentRecordResolver,
) => ReadableParentRecordResolver {
  const readsByContext = new Map<unknown, Map<string, Promise<boolean>>>();
  return (resolve) => async (parentObject, ids, context) => {
    let reads = readsByContext.get(context);
    if (reads === undefined) readsByContext.set(context, (reads = new Map()));
    const held = new Set<string>();
    const onAWritesBehalf = isAskedByAWrite();
    for (const id of ids) {
      const key = `${onAWritesBehalf}\u0000${parentObject}\u0000${id}`;
      let read = reads.get(key);
      if (read === undefined) reads.set(key, (read = resolve(parentObject, [id], context).then((set) => set.has(id))));
      if (await read) held.add(id);
    }
    return held;
  };
}
