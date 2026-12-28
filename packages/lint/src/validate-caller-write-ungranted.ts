// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D6] An action that writes AS THE CALLER, on an object no permission
 * set its invokers can hold lets them write.
 *
 * Two action shapes perform a record write under the invoking user's own
 * identity, never system-elevated:
 *
 *   - the declarative single-record write, `operation: 'update'` + `patch`
 *     (`ActionSchema.operation`, `@objectstack/spec/ui`): the platform action
 *     door updates the current record under the caller's execution context, so
 *     the caller's object permissions decide whether it lands;
 *   - a `type: 'flow'` action whose `target` flow runs `runAs: 'user'` (the
 *     default): the flow's `create_record` / `update_record` /
 *     `delete_record` nodes run as the user who pressed the button.
 *
 * Neither the action nor the permission set is wrong on its own, so nothing
 * refuses the pair. At run time every invocation by a user whose sets withhold
 * the verb is refused permission-denied, and the author who tested as an
 * administrator never saw it. This rule is the access matrix
 * (`buildAccessMatrix`) joined against those writes, the shape
 * `nav-object-ungranted` (`validate-nav-access.ts`) joins it against
 * navigation.
 *
 * ── Who can invoke ──────────────────────────────────────────────────────────
 *
 * An action that declares `requiredPermissions` (ADR-0066 D4) is invoked only
 * by a caller whose `systemPermissions` cover every named capability; a flow
 * action also inherits its target flow's own `requiredPermissions`. Those are
 * the invoking sets: the sets whose `systemPermissions` name every capability
 * of the union. An action that declares none is invocable by any caller who
 * can read its object, so the invoking sets are the ones that grant read on
 * the action's bound object (every set, for an action bound to no object).
 * The rule warns when NO invoking set grants the verb on the written object.
 *
 * Each set is judged on its own. A user holding two sets has the union of
 * both, so a design that puts the capability on one set and the grant on
 * another, always assigned together, reads as ungranted here. That is the
 * price of naming the sets that can invoke; it is one reason the ceiling is a
 * warning.
 *
 * ── Advisory, deliberately ──────────────────────────────────────────────────
 *
 * A grant can live outside this stack (another installed package's set, a
 * platform default, an org-level assignment made after install), so the rule
 * warns and never refuses (the posture `nav-object-ungranted` and
 * `validate-capability-references` take).
 *
 * ── Not judged ──────────────────────────────────────────────────────────────
 *
 *   - a script action (`type: 'script'` with a `body`): its body runs
 *     system-elevated by design (`buildActionExecutionContext` is
 *     `{ ...ec, isSystem: true }`, see `validate-readonly-action-writes.ts`),
 *     so a set that withholds the verb is the legitimate way to let a button
 *     do what a user may not;
 *   - a flow declared `runAs: 'system'`, for the same reason;
 *   - a flow that carries an approval node: the nodes after a decision run as
 *     the decider, not the invoker, and which nodes those are is a question of
 *     the graph this rule does not walk;
 *   - a node whose object is templated, a `subflow` / `map` callee, and an
 *     action whose target flow this stack does not declare;
 *   - a platform-provided object and an object this stack does not define:
 *     their grants are not this stack's to make;
 *   - an action no set can invoke at all (no set holds its capabilities, or
 *     none reads its object): that is a different defect, and naming a missing
 *     write grant would point at the wrong fix;
 *   - a stack that declares no permission sets: its permissions are managed
 *     elsewhere.
 */

import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import type { AccessMatrixEntry } from '@objectstack/spec/security';
import { isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { buildAccessMatrix } from './build-access-matrix.js';
import { flowNodeLabel, walkFlowNodes } from './flow-walk.js';
import { recordsOf } from './object-graph.js';

export const ACTION_CALLER_WRITE_UNGRANTED = 'action-caller-write-ungranted';

export type CallerWriteUngrantedSeverity = 'error' | 'warning';

export interface CallerWriteUngrantedFinding {
  /** Always `warning`: a grant may come from a package this stack cannot see. */
  severity: CallerWriteUngrantedSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `action "approve" on "deal"`. */
  where: string;
  /** Config path, e.g. `objects[0].actions[2].operation`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

/** The access-matrix verbs a caller-identity write needs. */
type WriteVerb = 'create' | 'edit' | 'delete';

/** The object-permission bit that grants each verb, as an author writes it. */
const VERB_BIT: Readonly<Record<WriteVerb, string>> = {
  create: 'allowCreate',
  edit: 'allowEdit',
  delete: 'allowDelete',
};

/** The verb as the message says it. */
const VERB_PAST: Readonly<Record<WriteVerb, string>> = {
  create: 'creates',
  edit: 'updates',
  delete: 'deletes',
};

/** Flow record-write node types and the verb each performs on its object. */
const FLOW_WRITE_NODE_VERBS: ReadonlyMap<string, WriteVerb> = new Map([
  ['create_record', 'create'],
  ['update_record', 'edit'],
  ['delete_record', 'delete'],
]);

/** Node types after whose decision the run acts for the decider, not the invoker. */
const DECISION_NODE_TYPES: ReadonlySet<string> = new Set([APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE]);

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0) : [];
}

/** The object an action binds to, by the rule `collectBundleActions` uses. */
function actionBinding(action: AnyRec, parentObject: string | undefined): string | undefined {
  return strName(action.object) ?? strName(action.objectName) ?? parentObject;
}

/**
 * The literal target object of a flow CRUD node, or `undefined` when it is
 * templated (resolved from flow variables at run time) or absent. Reads the
 * canonical `objectName` and its historical `object` alias, as
 * `validate-flow-node-writes.ts` does.
 */
function literalNodeObject(config: unknown): string | undefined {
  if (!isRec(config)) return undefined;
  const raw = config.objectName ?? config.object;
  if (typeof raw !== 'string' || raw.length === 0 || raw.includes('{')) return undefined;
  return raw;
}

/** One record write an action performs as its caller. */
interface CallerWrite {
  object: string;
  verb: WriteVerb;
  /** How the action reaches the write, for `where` (empty for the action's own write). */
  via: string;
  /** What performs the write, for the message. */
  by: string;
}

/** One action that writes as its caller, and the facts its verdict needs. */
interface CallerWriteSite {
  name: string;
  binding: string | undefined;
  path: string;
  /** The union of the action's and its target flow's `requiredPermissions`. */
  required: string[];
  writes: CallerWrite[];
}

/** The caller-identity writes of a `type: 'flow'` action's target, or `undefined` when not judged. */
function flowCallerWrites(flow: AnyRec, flowIndex: number): CallerWrite[] | undefined {
  // `runAs` defaults to `'user'`; only an explicit `'system'` elevates.
  if (flow.runAs === 'system') return undefined;
  const flowName = strName(flow.name) ?? `#${flowIndex}`;
  const walked = walkFlowNodes(flow, `flows[${flowIndex}]`);
  if (walked.some(({ node }) => typeof node.type === 'string' && DECISION_NODE_TYPES.has(node.type))) {
    return undefined;
  }
  const writes: CallerWrite[] = [];
  walked.forEach(({ node }, index) => {
    const verb = typeof node.type === 'string' ? FLOW_WRITE_NODE_VERBS.get(node.type) : undefined;
    if (!verb) return;
    const object = literalNodeObject(node.config);
    if (!object) return;
    const label = flowNodeLabel(node, index);
    writes.push({
      object,
      verb,
      via: ` › flow "${flowName}" node "${label}"`,
      by: `flow "${flowName}"`,
    });
  });
  return writes;
}

/** Every action that writes as its caller, from both places the runtime registers actions. */
function collectCallerWriteSites(stack: AnyRec): CallerWriteSite[] {
  const sites: CallerWriteSite[] = [];
  // A top-level action carrying `objectName` is ALSO appended to its object's
  // `actions` by `defineStack`'s merge, so the same action arrives twice; the
  // top-level entry (the authored location) is walked first and kept.
  const seen = new Set<string>();

  const flows = recordsOf(stack.flows);
  const flowIndexByName = new Map<string, number>();
  flows.forEach((flow, index) => {
    const name = strName(flow.name);
    if (name && !flowIndexByName.has(name)) flowIndexByName.set(name, index);
  });

  const collect = (actions: unknown, pathPrefix: string, parentObject?: string): void => {
    recordsOf(actions).forEach((action, index) => {
      const name = strName(action.name) ?? `#${index}`;
      const binding = actionBinding(action, parentObject);
      const key = `${binding ?? ''}\u0000${name}`;
      if (seen.has(key)) return;
      seen.add(key);

      const required = stringList(action.requiredPermissions);
      const path = `${pathPrefix}[${index}]`;

      // The declarative write. Read BEFORE `type`, as both server doors read
      // it: data at rest whose `type` contradicts its `operation` is still
      // routed by `operation`.
      if (action.operation === 'update') {
        if (!binding) return; // `defineStack` refuses an unbound one with its own message
        sites.push({
          name,
          binding,
          path: `${path}.operation`,
          required,
          writes: [{ object: binding, verb: 'edit', via: '', by: "`operation: 'update'`" }],
        });
        return;
      }

      const type = typeof action.type === 'string' ? action.type : 'script';
      if (type !== 'flow') return; // a script body runs elevated; other types write nothing server-side here
      const target = strName(action.target);
      const flowIndex = target === undefined ? undefined : flowIndexByName.get(target);
      if (flowIndex === undefined) return; // not this stack's flow: not judged
      const flow = flows[flowIndex];
      const writes = flowCallerWrites(flow, flowIndex);
      if (!writes || writes.length === 0) return;
      sites.push({
        name,
        binding,
        path: `${path}.target`,
        required: [...new Set([...required, ...stringList(flow.requiredPermissions)])],
        writes,
      });
    });
  };

  collect(stack.actions, 'actions');
  recordsOf(stack.objects).forEach((obj, objIndex) => {
    collect(obj.actions, `objects[${objIndex}].actions`, strName(obj.name));
  });
  return sites;
}

/** Per permission set: its matrix rows by object, the `'*'` row included. */
type SetGrants = Map<string, Map<string, AccessMatrixEntry>>;

function indexGrants(stack: AnyRec): SetGrants {
  const bySet: SetGrants = new Map();
  for (const entry of buildAccessMatrix(stack).entries) {
    let rows = bySet.get(entry.permissionSet);
    if (!rows) bySet.set(entry.permissionSet, (rows = new Map()));
    rows.set(entry.object, entry);
  }
  return bySet;
}

/**
 * Whether one set grants `verb` on `object`. An explicit row for the object
 * decides; otherwise the set's `'*'` row does (the shape the platform's own
 * admin set uses). The `'*'` row is read without the private-object posture
 * the runtime adds (a plain wildcard does not cover a `private` object): a
 * wildcard counts as a grant here, which can only make the rule quieter.
 *
 * `allowDeleteOwn` is no grant of the verb: it admits the invoker who owns the
 * record, and every other one is refused ({@link setGrantsOwnDelete}).
 */
function setGrants(rows: Map<string, AccessMatrixEntry> | undefined, object: string, verb: WriteVerb | 'read'): boolean {
  const row = rows?.get(object) ?? rows?.get('*');
  return row?.[verb] === true;
}

/** Whether one set lets its holder delete a record of `object` they own. The bit grants nothing on `'*'`. */
function setGrantsOwnDelete(rows: Map<string, AccessMatrixEntry> | undefined, object: string): boolean {
  const row = rows?.get(object);
  return row?.read === true && row.deleteOwn === true;
}

/**
 * Validate that every action writing as its caller targets an object some
 * permission set that can invoke it grants the verb on. Returns findings
 * (empty = clean).
 */
export function validateCallerWriteUngranted(stack: AnyRec): CallerWriteUngrantedFinding[] {
  const findings: CallerWriteUngrantedFinding[] = [];
  if (!isRec(stack)) return findings;

  // No permission sets in this stack ⇒ permissions are managed elsewhere.
  const permissionSets = recordsOf(stack.permissions);
  if (permissionSets.length === 0) return findings;

  const sites = collectCallerWriteSites(stack);
  if (sites.length === 0) return findings;

  const ownObjects = new Set<string>();
  for (const obj of recordsOf(stack.objects)) {
    const n = strName(obj.name);
    if (n) ownObjects.add(n);
  }

  const grants = indexGrants(stack);
  const setNames = permissionSets.map((ps) => strName(ps.name)).filter((n): n is string => n !== undefined);
  const capabilitiesOf = new Map<string, Set<string>>(
    permissionSets
      .filter((ps) => strName(ps.name) !== undefined)
      .map((ps) => [ps.name as string, new Set(stringList(ps.systemPermissions))]),
  );

  for (const site of sites) {
    const invokers = site.required.length > 0
      ? setNames.filter((set) => site.required.every((cap) => capabilitiesOf.get(set)?.has(cap)))
      : site.binding
        ? setNames.filter((set) => setGrants(grants.get(set), site.binding as string, 'read'))
        : setNames;
    if (invokers.length === 0) continue; // nobody can invoke it: not this rule's defect

    const reported = new Set<string>();
    for (const write of site.writes) {
      const key = `${write.object}\u0000${write.verb}`;
      if (reported.has(key)) continue;
      if (isPlatformProvidedObjectName(write.object)) continue; // granted by its own package
      if (!ownObjects.has(write.object)) continue; // not ours to grant
      if (invokers.some((set) => setGrants(grants.get(set), write.object, write.verb))) continue;
      reported.add(key);
      const ownOnly = write.verb === 'delete' && invokers.some((set) => setGrantsOwnDelete(grants.get(set), write.object));

      const holders = site.required.length > 0
        ? `that holds ${site.required.join(', ')}`
        : site.binding
          ? `that reads "${site.binding}"`
          : 'its users hold';
      const on = site.binding ? ` on "${site.binding}"` : '';
      findings.push({
        severity: 'warning',
        rule: ACTION_CALLER_WRITE_UNGRANTED,
        where: `action "${site.name}"${on}${write.via}`,
        path: site.path,
        // One verdict sentence; who counts as an invoker, which writes are
        // judged and why it only warns are `os explain action-caller-write-ungranted`.
        message:
          `action "${site.name}" ${VERB_PAST[write.verb]} "${write.object}" as the caller (${write.by}), but ` +
          (ownOnly
            ? 'the permission sets that can invoke it grant it on the invoker\'s own records alone (`allowDeleteOwn`)'
            : `no permission set that can invoke it grants ${write.verb} there, so its invokers are refused`),
        hint:
          `Grant \`${VERB_BIT[write.verb]}: true\` on "${write.object}" in a permission set ${holders}, ` +
          `or perform the write elevated (a script action, or a flow declared \`runAs: 'system'\`)`,
      });
    }
  }

  return findings;
}
