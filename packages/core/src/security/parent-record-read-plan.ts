// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which objects a row may name as its parent record, and how a read reaches
 * each: the registry-only half of the parent-record read gates
 * (ADR-0139 D4, D5), shared by every producer of a `ReadableIds` leaf over a
 * parent named in the ADR-0052 §5 pointer pair (`object_name`, `record_id`).
 *
 * Two producers ask it:
 *
 *  - `@objectstack/plugin-audit`'s parent-record read gate (the activity
 *    stream and the compliance ledger), which ANDs one branch per parent into
 *    a read and sends D5's two classes to its bounded probe;
 *  - the sharing layer's primary-record arm for `sys_task` and `sys_note`
 *    (ADR-0139 D7, `primary-record-read-parents.ts`), which ORs one arm per
 *    parent beside the owner match and writes no arm for D5's classes.
 *
 * ⛔ Nothing here derives readability, reads a row, asks the security service
 * or reads the caller: every answer is a function of the registry, the
 * middleware registrations and the datasource bindings as they stand when it
 * is asked, so it is the same for every caller. It is asked on every read and
 * records nothing: an object registered or redeclared after boot is judged by
 * its current declaration.
 */

import type { EngineSchemaRegistryView, IDataEngine, IObjectQLEngine } from '@objectstack/spec/contracts';
import { canServeApiOperation, type EnableLike } from '@objectstack/spec/data';

/**
 * The engine slice the plan reads: the registry the parents are enumerated
 * from, and the two questions that decide between a leaf and D5's classes.
 * Each is optional on its contract; without all three a caller cannot tell a
 * composable parent from one the engine refuses a leaf over.
 */
export type ParentReadPlanEngine = {
  /**
   * The registry the parent objects are enumerated from
   * (`EngineSchemaRegistryView.getAllObjects`). The member is optional here so
   * a consumer's narrower engine slice is assignable; it is probed before use.
   */
  registry?: { getAllObjects?: EngineSchemaRegistryView['getAllObjects'] };
} & Partial<Pick<IObjectQLEngine, 'hasObjectMiddleware'>> &
  Partial<Pick<IDataEngine, 'resolveEffectiveDatasource'>>;

/** The object whose rows name the parents, and the names it never enumerates. */
export interface ParentReadPlanSubject {
  /** The object the read is of. Never its own parent. */
  object: string;
  /** Registered objects this subject does not enumerate as parents. */
  excluded?: Iterable<string>;
}

/**
 * Why a parent object is not written as a `ReadableIds` leaf — ADR-0139 D5's
 * two remaining classes, by name, plus the two states in which no leaf can be
 * written at all. Every value is decided before any leaf is written. A
 * delegated caller is none of them (D5.1, as amended: the engine composes its
 * leaf).
 */
export type ParentProbeClass =
  /** D5.2 — an object-scoped read middleware narrows this parent. */
  | 'object-middleware'
  /** D5.3 — this parent is bound to another datasource than the subject. */
  | 'federated-parent'
  /** The engine exposes no registry view, `hasObjectMiddleware` or
   * `resolveEffectiveDatasource`. */
  | 'engine-cannot-classify'
  /** The security service answers no `canReadObject`, or none is composed. */
  | 'no-object-admission';

/**
 * How one read reaches its parents: the parent objects a leaf can be written
 * for, and the ones in D5's classes, each with its class — or the one state in
 * which no parent can be told apart.
 */
export type ParentReadPlan =
  | { probeWholeRead: 'engine-cannot-classify' | 'no-object-admission' }
  | {
      probeWholeRead: null;
      /** One `ReadableIds` leaf each, in name order. */
      leaves: string[];
      /** In one of D5's two classes, each with its class, in name order. */
      probed: Map<string, 'object-middleware' | 'federated-parent'>;
    };

/** Object machine-name shape (`ObjectSchema.name` in packages/spec). */
export const PARENT_OBJECT_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/** The data door's operation a reader opens one record by. */
const PARENT_DOOR_OPERATION = 'get';

/**
 * Whether the data door opens a record of this registered object: its
 * `enable` block, judged by the door's own decision
 * (`canServeApiOperation`, `@objectstack/spec/data`). No `enable` block
 * refuses nothing. A row about a record is served only when the reader can
 * open that record through the data door, so an object this answers `false`
 * for is never a parent.
 */
export function doorServesParentObject(schema: unknown): boolean {
  const enable = (schema as { enable?: EnableLike | null } | null | undefined)?.enable;
  return canServeApiOperation(enable, PARENT_DOOR_OPERATION);
}

/**
 * The registered objects whose records the data door opens — `null` when the
 * engine exposes no registry view, so nothing can be confirmed served and
 * every caller fails closed.
 */
export function doorServedParentObjects(engine: ParentReadPlanEngine): Set<string> | null {
  const getAllObjects = engine.registry?.getAllObjects;
  if (typeof getAllObjects !== 'function') return null;
  const served = new Set<string>();
  for (const schema of getAllObjects.call(engine.registry) ?? []) {
    const name = (schema as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string' || !PARENT_OBJECT_NAME_RE.test(name)) continue;
    if (doorServesParentObject(schema)) served.add(name);
  }
  return served;
}

/** The machine names a comparand on `object_name` confines a row to, or `null` for a shape not read. */
function confinedObjectNames(comparand: unknown): string[] | null {
  const machineName = (v: unknown): v is string => typeof v === 'string' && PARENT_OBJECT_NAME_RE.test(v);
  if (typeof comparand === 'string') return machineName(comparand) ? [comparand] : null;
  if (typeof comparand !== 'object' || comparand === null || Array.isArray(comparand)) return null;
  const operators = Object.keys(comparand);
  if (operators.length !== 1) return null;
  const operand = (comparand as Record<string, unknown>)[operators[0]];
  if (operators[0] === '$eq') return machineName(operand) ? [operand] : null;
  if (operators[0] === '$in') return Array.isArray(operand) && operand.every(machineName) ? [...operand] : null;
  return null;
}

/**
 * [ADR-0139 D4] The parent objects a read's own `where` confines its rows to,
 * or `null` when it confines them to no set this can prove — and then every
 * enumerated parent keeps its branch.
 *
 * A confinement is a conjunct every row the read can match satisfies: a key of
 * the root condition, or of a condition inside a root `$and` (at any depth of
 * `$and`). Of those, three shapes on `object_name` are read: a plain value,
 * `{ $eq: V }` and `{ $in: [V, …] }`, each the only key of its comparand and
 * each `V` a machine name. Two distinct machine names (lowercase ASCII letters,
 * digits, `_`) compare unequal under every collation and coercion a driver
 * applies, so no row matches both a named value and the branch of a parent the
 * read does not name; a value of any other spelling (another case, a padded
 * string, a number) could, so its conjunct is not read. Several confinements
 * intersect. Anything else — an `$or`, a `$not`, any other operator — is passed
 * over: it is still a conjunct of the read, so it can only narrow the rows
 * further, and the set stays an over-approximation of the parents they name.
 */
export function namedParentObjects(where: unknown): ReadonlySet<string> | null {
  let named: Set<string> | null = null;
  const walk = (condition: unknown): void => {
    if (typeof condition !== 'object' || condition === null || Array.isArray(condition)) return;
    for (const [key, value] of Object.entries(condition)) {
      if (key === '$and' && Array.isArray(value)) {
        for (const sub of value) walk(sub);
        continue;
      }
      if (key !== 'object_name') continue;
      const confined = confinedObjectNames(value);
      if (confined === null) continue;
      const before: Set<string> | null = named;
      named = new Set(before === null ? confined : confined.filter((name) => before.has(name)));
    }
  };
  walk(where);
  return named;
}

/**
 * The parent objects `subject` enumerates, in name order: every registered
 * object outside `subject.excluded` and other than the subject itself, and of
 * those only the ones the data door opens a record of
 * ({@link doorServesParentObject}) — `null` when the engine exposes no
 * registry view to enumerate.
 *
 * Given one read's own `where` (before any gate ANDs into it), only those the
 * read names ({@link namedParentObjects}), when it names any: a parent it does
 * not name is one no row of that read can be about.
 */
export function enumerateParentObjects(
  engine: ParentReadPlanEngine,
  subject: ParentReadPlanSubject,
  where?: unknown,
): string[] | null {
  const getAllObjects = engine.registry?.getAllObjects;
  if (typeof getAllObjects !== 'function') return null;
  const excluded = new Set<string>(subject.excluded ?? []);
  const readNames = namedParentObjects(where);
  const names = new Set<string>();
  for (const schema of getAllObjects.call(engine.registry) ?? []) {
    const name = (schema as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string' || !PARENT_OBJECT_NAME_RE.test(name)) continue;
    if (name === subject.object || excluded.has(name)) continue;
    if (readNames !== null && !readNames.has(name)) continue;
    if (!doorServesParentObject(schema)) continue;
    names.add(name);
  }
  return [...names].sort();
}

/**
 * [ADR-0139 D5.2 / D5.3] Which of D5's two remaining classes a leaf over
 * `parent`, in a read of `object`, falls in — `null` for neither, and
 * `'engine-cannot-classify'` when the engine answers neither question.
 * D5.2 is judged first, as the engine's read path judges it.
 *
 * `undefined` from `resolveEffectiveDatasource` is "rides the default
 * driver", for the object and a parent alike: two `undefined`s are one
 * datasource, and an explicit binding to the default driver's own name reads
 * as another one, which puts that parent in D5.3 — the closed direction.
 */
export function parentProbeClassOf(
  engine: ParentReadPlanEngine,
  object: string,
  parent: string,
): 'object-middleware' | 'federated-parent' | 'engine-cannot-classify' | null {
  const hasObjectMiddleware = engine.hasObjectMiddleware;
  const datasourceOf = engine.resolveEffectiveDatasource;
  if (typeof hasObjectMiddleware !== 'function' || typeof datasourceOf !== 'function') {
    return 'engine-cannot-classify';
  }
  if (hasObjectMiddleware.call(engine, parent)) return 'object-middleware';
  if (datasourceOf.call(engine, parent) !== datasourceOf.call(engine, object)) return 'federated-parent';
  return null;
}

/**
 * [ADR-0139 D4, D5] How one read of `subject.object` reaches its parents.
 * Reads whether the security service answers `canReadObject`
 * (`objectAdmission`, resolved by the caller), the read's own `where` (the
 * parents it names), the registry, the middleware registrations and the
 * datasource bindings only — it asks the security service nothing and reads
 * no row, so the class is decided up front, never by catching a refusal. It
 * reads nothing of the caller: the plan is the same for every caller, a
 * delegated one included (D5.1, as amended).
 */
export function planParentReads(
  engine: ParentReadPlanEngine,
  subject: ParentReadPlanSubject,
  objectAdmission: boolean,
  where?: unknown,
): ParentReadPlan {
  if (!objectAdmission) return { probeWholeRead: 'no-object-admission' };
  const parents = enumerateParentObjects(engine, subject, where);
  if (
    parents === null ||
    typeof engine.hasObjectMiddleware !== 'function' ||
    typeof engine.resolveEffectiveDatasource !== 'function'
  ) {
    return { probeWholeRead: 'engine-cannot-classify' };
  }
  const leaves: string[] = [];
  const probed = new Map<string, 'object-middleware' | 'federated-parent'>();
  for (const parent of parents) {
    const probeClass = parentProbeClassOf(engine, subject.object, parent);
    if (probeClass === 'object-middleware' || probeClass === 'federated-parent') probed.set(parent, probeClass);
    else leaves.push(parent);
  }
  return { probeWholeRead: null, leaves, probed };
}
