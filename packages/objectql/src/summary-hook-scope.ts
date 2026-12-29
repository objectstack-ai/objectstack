// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] PROTOTYPE. A hook's writes leave the totals above them pending until
 * something could read one, or the hook ends.
 *
 * An app's hook that changes a document's lines in a loop had every parent of
 * those lines recomputed after each line. Now each run of the hook opens a
 * roll-up scope of its own (`deferSummaryRecompute`, kept current for reads as
 * `POST /batch` keeps its own), so each parent is written once.
 *
 * A hook wrote one line after another before this and must read what it read
 * then, so this scope is stricter than the one of a batch. Beside what
 * `needsPendingRollUps` asks, what is pending runs first when
 *
 * - anything but a write's own work reads or writes an object that holds a
 *   pending total, whatever columns or answer it asks for;
 * - the object read or written has a computed field that comes from one, over any
 *   number of formulas;
 * - a write runs an `after*` hook registered in code for that object by name;
 * - an object that holds a pending total has a hook of its own on its update. That
 *   hook may write anything, so every read of the hook asks for it, and so does
 *   every write of another object or one judged by other records.
 *
 * What still moves is on the card: the hooks of a parent run once and not for
 * each line, and its refusal arrives at the read or at the end of the hook.
 */

import type { ObjectQL } from './engine.js';
import type { SummariesAndExpansionHost } from './engine-summaries-and-expansion.js';
import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { summariesAndExpansionHost, updateHost } from './engine-facet-hosts.js';
import { hookMatchesObject, type HookEntry, type OperationContext } from './engine-top-level.js';
import { AFTER_EVENT_OF, inEngineWork, namesOneOf, pendingRollUps, withComputed, type RollUpReads } from './summary-batch-current-reads.js';
import { judgedOnOtherRecords } from './engine-update-each.js';

/** `off`: as on main. `no-parent-hooks`: only where no object above the lines has a hook on its update. */
export type HookScopeMode = 'on' | 'no-parent-hooks' | 'off';
let chosen: HookScopeMode | undefined;
export const hookScope: { mode: HookScopeMode } = {
  get mode() { return chosen ?? ((process.env.OS_PROTO_46908 as HookScopeMode) || 'on'); },
  set mode(mode) { chosen = mode; },
};

const byName = (entry: HookEntry, object: string): boolean => (Array.isArray(entry.object) ? entry.object.includes(object) : entry.object === object);
/** A hook of the app, or one in code for this object by name that does not say its only effect is on access. */
const counts = (entry: HookEntry, object: string): boolean => (entry.meta ? hookMatchesObject(entry, object) : byName(entry, object) && entry.accessReads === undefined);

export function holderIsHooked(holders: Iterable<string>, reads: RollUpReads): boolean {
  const entries = [...reads.hooksOn('beforeUpdate'), ...reads.hooksOn('afterUpdate')];
  for (const holder of holders) if (entries.some((entry) => counts(entry, holder))) return true;
  return false;
}

/** Every name of a value that comes from one of `held`, and the objects with a field that does. */
function reachOf(held: ReadonlyMap<string, ReadonlySet<string>>, objects: readonly { name: string }[], reads: RollUpReads): { names: Set<string>; objects: Set<string> } {
  const names = new Set<string>();
  const reached = new Set<string>(held.keys());
  for (const [object, fields] of held) for (const field of withComputed(fields, reads.fieldsOf(object))) names.add(field);
  for (let grown = true; grown;) {
    grown = false;
    for (const { name: object } of objects) {
      for (const [field, def] of Object.entries(reads.fieldsOf(object) ?? {})) {
        const expression = def?.expression;
        const source = typeof expression === 'string' ? expression : (expression as { source?: unknown } | null | undefined)?.source;
        if (typeof source !== 'string') continue;
        const hops = [...analyzeRelationshipTraversals(source, 'record')?.traversals.values() ?? []];
        if (!hops.some((related) => [...related].some((path) => names.has(path) || path.split('.').some((part) => names.has(part))))) continue;
        reached.add(object);
        for (const name of withComputed(new Set([field]), reads.fieldsOf(object))) if (!names.has(name)) { names.add(name); grown = true; }
      }
    }
  }
  return { names, objects: reached };
}
const REACH = new WeakMap<object, Map<string, ReturnType<typeof reachOf>>>();

/** Beside {@link needsPendingRollUps}: could `op`, one step of a hook, tell the recorded writes from ones that recomputed at once? */
export function hookCouldTell(host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'summaryIndex'>, op: Pick<OperationContext, 'object' | 'operation' | 'ast'>, children: readonly string[], reads: RollUpReads): boolean {
  if (inEngineWork()) return false;
  const held = pendingRollUps(children, reads);
  const known = host.summaryIndex ? REACH.get(host.summaryIndex) ?? new Map() : new Map();
  if (host.summaryIndex) REACH.set(host.summaryIndex, known);
  const key = [...new Set(children)].sort().join(' ');
  const reach: ReturnType<typeof reachOf> = known.get(key) ?? reachOf(held, host._registry.getAllObjects() as never, reads);
  known.set(key, reach);
  if (reach.objects.has(op.object)) return true;
  const { fields: _fields, object: _object, ...predicate } = (op.ast ?? {}) as unknown as Record<string, unknown>;
  if (namesOneOf(predicate, reach.names)) return true;

  const after = AFTER_EVENT_OF[op.operation];
  if (after && reads.hooksOn(after).some((entry) => !entry.meta && byName(entry, op.object))) return true;
  if (!holderIsHooked(held.keys(), reads)) return false;
  return !after || !children.includes(op.object) || judgedOnOtherRecords(updateHost.of(host.facade as ObjectQL), summariesAndExpansionHost.of(host.facade as ObjectQL), op.object);
}
