// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] Which objects a task or a note derives read access through.
 *
 * `sys_task` and `sys_note` name one primary record in the pointer pair
 * `object_name` + `record_id`, and whoever may read that record reads the
 * row: the sharing layer's private read scope of the two objects gains, per
 * parent object P, the arm
 *
 *     { object_name: P, record_id: { $in: ReadableIds.of(P) } }
 *
 * ORed beside the owner match (`@objectstack/plugin-sharing`,
 * `SharingService.buildReadFilter`). The seven consumers of the leaf before
 * this one AND it into a read and can only remove rows; this one widens. The
 * parents are data: one member's pointer chooses them for every reader. So
 * the engine's three whole-read refusals — a chain of read scopes that
 * returns to a parent already on it, a chain deeper than the bound, and a
 * parent of ADR-0139 D5's two classes at any level of a chain — must not be
 * reachable through the arm, or one task pointed at the wrong object would
 * fail every read of tasks.
 *
 * This module is that judgement (D7.2, D7.3 and the registry half of D7.5),
 * made where the arm is built and ⛔ never by catching the engine's refusal:
 * a walk of the registry, the middleware registrations and the datasource
 * bindings as they stand when it is asked. It reads no row, asks the security
 * service nothing and reads nothing of the caller. A parent it withholds
 * derives nothing: a row naming it is read as a row with no primary record
 * is, by creator, assignee and share. ⛔ No bounded probe stands in for a
 * withheld parent — a cut list inside a widening arm is a silently short
 * answer.
 *
 * The invariant: no read is refused for a cycle, a depth or a parent class of
 * D5 that this consumer introduced.
 */

import { controlledByParentMasterOf } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import {
  PARENT_OBJECT_NAME_RE,
  doorServesParentObject,
  parentProbeClassOf,
  type ParentReadPlanEngine,
} from './parent-record-read-plan.js';

/** The objects whose private read scope carries the primary-record arm (ADR-0139 D7). No other object gains it. */
export const PRIMARY_RECORD_READ_OBJECTS: readonly string[] = Object.freeze(['sys_task', 'sys_note']);

/** Whether `object`'s private read scope carries the primary-record arm. */
export function derivesReadFromPrimaryRecord(object: string): boolean {
  return PRIMARY_RECORD_READ_OBJECTS.includes(object);
}

/**
 * How deep a chain of composed read scopes the engine composes — the engine's
 * own bound (`READABLE_IDS_MAX_CHAIN_DEPTH`, `@objectstack/objectql`, which
 * this package cannot import) and the `controlled_by_parent` derivation's
 * (`CBP_MAX_CHAIN_DEPTH`, `@objectstack/plugin-security`). One cut, three
 * spellings, pinned equal where all three are in reach.
 */
export const PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH = 8;

/** Why a named object is not a parent of the arm. */
export type PrimaryRecordParentWithheld =
  /** Not a machine name, or no such object is registered (D7.5). */
  | 'not-registered'
  /** The data door opens no record of it (D7.5, the gates' rule). */
  | 'door-not-served'
  /** `sys_task` or `sys_note` itself (D7.2): a task on a note and a note on a task close the cycle in two hops. */
  | 'work-object'
  /** Its own read scope carries a leaf that leads back to `sys_task` or `sys_note` (D7.2). */
  | 'reaches-work-object'
  /** Its chain of derived scopes, joined to the chains that read through the work object, passes the depth bound (D7.2). */
  | 'chain-depth'
  /** It, or an object on its chain, is narrowed by an object-scoped read middleware (D7.3, D5.2). */
  | 'object-middleware'
  /** It, or an object on its chain, is bound to another datasource than the work object (D7.3, D5.3). */
  | 'federated-parent'
  /**
   * It, or an object on its chain, is stored under another name than its own
   * (the legacy `namespace__name` form, whose table drops the namespace). The
   * engine composes a leaf by the OBJECT's name and the driver reads it as the
   * table's, so an arm over one would fail the statement: every read of the
   * work object would fail for a row nobody may even point at.
   */
  | 'storage-name'
  /** It, or its chain, cannot be classified: the engine answers neither class question, or a derived scope on the chain names no resolvable master or returns to itself (D7.3). */
  | 'cannot-classify';

/** One withheld object: the reason, and the chain of derived scopes the walk read, the object first. */
export interface PrimaryRecordParentRefusal {
  object: string;
  why: PrimaryRecordParentWithheld;
  /** `object`, then each master its derived scope leads to, as far as the walk went. */
  chain: string[];
}

/** The answer for a set of named objects: the parents an arm is written for, and the ones withheld. */
export interface PrimaryRecordParentJudgement {
  /** One arm each, in name order. */
  parents: string[];
  /** Named, and no arm: each with its reason, in name order. */
  withheld: PrimaryRecordParentRefusal[];
}

export type RegisteredSchema = {
  name?: unknown;
  sharingModel?: unknown;
  security?: { sharingModel?: unknown } | null;
  fields?: unknown;
};

/** The spellings a master's reference is read under, as the `controlled_by_parent` derivation reads it. */
const REFERENCE_SPELLINGS = ['reference', 'reference_to', 'referenceTo'] as const;

/**
 * The master a `controlled_by_parent` object's derived scope reads through:
 * its name, `'none'` for another sharing model (its scope carries no leaf),
 * or `'unresolved'` for a `controlled_by_parent` object that names no master
 * this can read. The pick is `controlledByParentMasterOf`'s (one required
 * `master_detail`, or the one optional), over a field map or a field list,
 * and the reference is read under every spelling the derivation resolves —
 * so a master the derivation writes a leaf over is one this walk sees.
 */
function derivedScopeMasterOf(schema: RegisteredSchema): string | 'none' | 'unresolved' {
  if ((schema.sharingModel ?? schema.security?.sharingModel) !== 'controlled_by_parent') return 'none';
  const raw = schema.fields;
  const entries: Array<[string, unknown]> = Array.isArray(raw)
    ? raw.map((f) => [String((f as { name?: unknown } | null)?.name), f] as [string, unknown])
    : raw !== null && typeof raw === 'object'
      ? Object.entries(raw as Record<string, unknown>)
      : [];
  const fields = Object.fromEntries(entries);
  const relation = controlledByParentMasterOf(fields);
  if (!relation) return 'unresolved';
  const def = fields[relation.field] as Record<string, unknown> | null | undefined;
  for (const spelling of REFERENCE_SPELLINGS) {
    const master = def?.[spelling];
    if (master == null) continue;
    return typeof master === 'string' && master.length > 0 ? master : 'unresolved';
  }
  return 'unresolved';
}

/** The registered objects by name, or `null` when the engine exposes no registry view. */
function registeredObjects(engine: ParentReadPlanEngine): Map<string, RegisteredSchema> | null {
  const getAllObjects = engine.registry?.getAllObjects;
  if (typeof getAllObjects !== 'function') return null;
  const byName = new Map<string, RegisteredSchema>();
  for (const schema of getAllObjects.call(engine.registry) ?? []) {
    const name = (schema as RegisteredSchema | null | undefined)?.name;
    if (typeof name === 'string' && PARENT_OBJECT_NAME_RE.test(name)) byName.set(name, schema as RegisteredSchema);
  }
  return byName;
}

/**
 * The chain of derived scopes from `object`: the object, then each registered
 * master its `controlled_by_parent` scope leads to. A master the registry
 * does not hold ends the chain (the engine answers its leaf `$in: []` and
 * asks nothing). `fault` when a derived scope on the chain names no
 * resolvable master, or the chain returns to an object already on it.
 */
export function derivedScopeChainOf(
  registry: Pick<ReadonlyMap<string, RegisteredSchema>, 'get' | 'has'>,
  object: string,
): { chain: string[]; fault: boolean } {
  const chain = [object];
  for (let current = object; ; ) {
    const schema = registry.get(current);
    if (!schema) return { chain, fault: false };
    const master = derivedScopeMasterOf(schema);
    if (master === 'none') return { chain, fault: false };
    if (master === 'unresolved' || chain.includes(master)) return { chain, fault: true };
    if (!registry.has(master)) return { chain, fault: false };
    chain.push(master);
    current = master;
  }
}

/**
 * How many read scopes can enclose `workObject`'s own when the engine
 * composes it as a parent: the longest chain of derived scopes that leads to
 * it. A detail mastered by a task is read through the task's scope, a detail
 * of that detail through both, and a gate that reads the top detail as a
 * parent (a comment on it) composes the whole chain. Zero when nothing
 * derives through it: the task's scope is then composed at most as a gate's
 * own parent, with nothing above it.
 */
function scopesEnclosing(registry: ReadonlyMap<string, RegisteredSchema>, workObject: string): number {
  let deepest = 0;
  for (const name of registry.keys()) {
    if (name === workObject) continue;
    const hops = derivedScopeChainOf(registry, name).chain.indexOf(workObject);
    if (hops > deepest) deepest = hops;
  }
  return deepest;
}

/**
 * [ADR-0139 D7.2, D7.3, D7.5] Of `names` — object names the `object_name`
 * column of `workObject` holds — the ones an arm is written for, and the
 * ones withheld with the reason. `null` when the engine exposes no registry
 * view: nothing can be judged, so no arm is written.
 *
 * A name is a parent only when it is a registered object whose records the
 * data door opens, is neither work object, and the whole chain of derived
 * scopes below it — the object, then every `controlled_by_parent` master its
 * scope leads to — reaches neither work object, holds no object of D5's two
 * classes (judged against `workObject`, the object the composed statement
 * runs on), is classifiable at every level, and stays inside the engine's
 * depth bound once joined to the deepest chain that reads through
 * `workObject`.
 *
 * `controlled_by_parent` is the one producer of a leaf inside a read scope
 * beside this arm. A later producer joins this walk in the change that adds
 * it.
 */
export function judgePrimaryRecordParents(
  engine: ParentReadPlanEngine,
  workObject: string,
  names: Iterable<string>,
): PrimaryRecordParentJudgement | null {
  const registry = registeredObjects(engine);
  if (registry === null) return null;
  const enclosing = scopesEnclosing(registry, workObject);
  const parents: string[] = [];
  const withheld: PrimaryRecordParentRefusal[] = [];
  for (const object of [...new Set(names)].sort()) {
    const refuse = (why: PrimaryRecordParentWithheld, chain: string[] = [object]): void => {
      withheld.push({ object, why, chain });
    };
    const schema = typeof object === 'string' && PARENT_OBJECT_NAME_RE.test(object) ? registry.get(object) : undefined;
    if (!schema) { refuse('not-registered'); continue; }
    if (!doorServesParentObject(schema)) { refuse('door-not-served'); continue; }
    if (derivesReadFromPrimaryRecord(object)) { refuse('work-object'); continue; }
    const { chain, fault } = derivedScopeChainOf(registry, object);
    if (chain.some(derivesReadFromPrimaryRecord)) { refuse('reaches-work-object', chain); continue; }
    if (fault) { refuse('cannot-classify', chain); continue; }
    if (chain.some((member) => StorageNameMapping.resolveTableName({ name: member }) !== member)) { refuse('storage-name', chain); continue; }
    const classes = chain.map((member) => parentProbeClassOf(engine, workObject, member));
    const refused = classes.find((c) => c !== null);
    if (refused === 'engine-cannot-classify') { refuse('cannot-classify', chain); continue; }
    if (refused) { refuse(refused, chain); continue; }
    // The engine refuses a parent composed under MAX enclosing scopes. The
    // last object of this chain is composed under: the scopes enclosing the
    // work object, the work object's own, and every object of the chain
    // before it.
    if (enclosing + chain.length > PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH - 1) { refuse('chain-depth', chain); continue; }
    parents.push(object);
  }
  return { parents, withheld };
}

/**
 * [ADR-0139 D7.2, D7.3] The registered objects whose records the data door
 * opens and that are nonetheless never a parent of `workObject`'s arm, each
 * with its reason — the instrument of the boot report. `null` when the engine
 * exposes no registry view. Read-only, and a reading of the registry as it
 * stands when asked: the arm is judged again on every read.
 */
export function withheldPrimaryRecordParents(
  engine: ParentReadPlanEngine,
  workObject: string,
): PrimaryRecordParentRefusal[] | null {
  const registry = registeredObjects(engine);
  if (registry === null) return null;
  const judged = judgePrimaryRecordParents(engine, workObject, registry.keys());
  return judged === null ? null : judged.withheld.filter((r) => r.why !== 'door-not-served');
}
