// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An approval flow that runs `runAs: 'user'` writes a record as somebody whose
 * permission sets do not let them make that write.
 *
 * Under `runAs: 'user'` (the default) whose rights a step has changes along the
 * flow: the steps before the first approval run as the person who created or
 * changed the record, and the steps after an approval run as the person who
 * decided it. An approver commonly may read the record and not edit it, and a
 * submitter commonly may not edit the status field the approval keeps. The flow
 * and the permission sets are each valid, so nothing refuses the pair; at run
 * time the write is refused, the run fails there and the record keeps the
 * status it had. An author testing as an administrator never sees it.
 *
 * ── Whose rights each write has ─────────────────────────────────────────────
 *
 * The walk starts at the `start` node with the submitter and follows the edges.
 * Leaving an approval, the acting person is each of its approvers; leaving an
 * `approval_revise` node, nobody this rule can name, so the steps up to the
 * next approval are not judged. Every other node keeps the acting person. A
 * node several paths reach is judged for each. A node inside a region
 * (`loop`, `parallel`, `try_catch`) acts for whoever its container acts for.
 *
 * ── What each person may do ─────────────────────────────────────────────────
 *
 * Everybody holds the sets of the `everyone` position. The platform declares
 * that position, so the CLI's stack does not hold it; there, the first set
 * marked `isDefault` stands for it, because that is the one the app gives every
 * member.
 * Sets merge as the runtime merges them: any set granting the verb grants it,
 * and a field is closed only when some set declares it and none of them opens
 * it.
 *
 *   - An approver named by `position` holds the sets that position names
 *     (`permissionSets`), with everybody's. A position whose sets were changed
 *     in Setup (`_adjustment`) and that names none now gives none: its holders
 *     have everybody's sets alone.
 *   - Any other approver (a user, a manager, a team, a department, a queue, a
 *     record field, an expression) is a person whose sets the metadata does not
 *     say. The write is reported only when no set that reads the object allows
 *     it beside everybody's: whoever they are, no set of this stack gives it to
 *     them. A position that names no set, or is not in this stack, is read the
 *     same way.
 *   - The submitter is whoever may make the change that starts the flow:
 *     everybody, when everybody's sets allow it; and each position whose sets
 *     allow it, and each set that allows it and no position names. When the
 *     write is refused for everybody, only that is reported. Only a set that
 *     names the object counts, not a wildcard one.
 *
 * A set this stack does not hold could grant anything. So a position that names
 * one is not judged, and nobody is when the `everyone` position names one.
 *
 * ── Which set a name means ──────────────────────────────────────────────────
 *
 * Two packages may each hold a set of one name, so a position's set is found as
 * a run finds it (ADR-0150 D3, D7), by the run's own rule
 * (`resolvePackageScopedHolders`): the set of the package that declares the
 * position, else the one holder in that package's dependencies; for
 * `everyone`, `guest` and a position no package ships, the customer's own set,
 * else the one holder there is. A set Setup added with its package is that
 * package's set and no other. Where a run refuses the name because several hold
 * it, the position is not judged. A name one package holds means that set,
 * whoever asks.
 *
 * The save door states on each position (`_setScope`) who names the sets, what
 * that package reaches, and the package of each set Setup added; each set
 * carries its own package (`_packageId`). In the CLI both are read from the
 * stack's `packages[]`.
 *
 * An administrator changes an installed app's set or position in Setup, and the
 * change is stored as its own item (`permission_extension`,
 * `position_extension`). The save door joins it to the set or the position
 * before this rule reads them, as a run does, so both are read here as they are
 * in force. The change itself is judged too: once it is stored, this rule reads
 * the flows of every package by the rights in force before it and after it, and
 * the change's answer names the steps it adds ({@link addedDeciderWriteFindings};
 * `adjustment-advisories.ts`, `@objectstack/metadata-protocol`). The CLI judges the app as it ships.
 *
 * ── An app of several packages ──────────────────────────────────────────────
 *
 * The people of one deployment hold the sets of all its packages, so the app is
 * judged once, as a whole: in the run over the whole stack, with every
 * package's flows, sets, positions and objects, and with the app's first
 * `isDefault` set as everybody's. The run over one package alone reports
 * nothing: judged by that package's own sets, it would name other people for
 * the same step.
 *
 * ── Advisory, deliberately ──────────────────────────────────────────────────
 *
 * A set can be given to a person directly, and a person can hold two positions;
 * both live in records, not in metadata. So the rule says "may not" and warns,
 * and never refuses (the posture of `validate-caller-write-ungranted.ts`, which
 * judges actions and leaves a flow with an approval to this rule).
 *
 * ── Not judged ──────────────────────────────────────────────────────────────
 *
 *   - a flow declared `runAs: 'system'`, and a flow with no approval node;
 *   - the steps before the first approval of a flow no record change starts;
 *   - an approver by `platform_admin`, who may write anything, or by
 *     organization membership level, which names no permission set: `owner` and
 *     `admin` administer the organization, `member` and `delegated_admin` hold
 *     what everybody holds, and `external` does not hold `everyone`;
 *   - the person an approval keeps acting for when nobody decides it (a deadline
 *     or an empty approver list that approves by itself), and the people of
 *     `fallbackApprovers` and `escalateTo`;
 *   - a write whose object is templated, is platform-provided, or is not in
 *     this stack, and a `fields` map that is not literal;
 *   - record-level reach (sharing, write depth) and a field permission's row
 *     condition: which rows they admit is a fact of the data;
 *   - a stack that declares no permission sets.
 */

import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE, canonicalApproverType } from '@objectstack/spec/automation';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import {
  ADMIN_FULL_ACCESS,
  AUDIENCE_ANCHOR_POSITIONS,
  EVERYONE_POSITION,
  ORGANIZATION_ADMIN,
  ORGANIZATION_ADMIN_NO_BYPASS,
} from '@objectstack/spec/identity';
import type { AccessMatrixEntry } from '@objectstack/spec/security';
import { customizationBasePackageId } from '@objectstack/spec/kernel';
import { isPlatformProvidedObjectName } from '@objectstack/spec/system';
import {
  packageResolutionClosure,
  packageScopedHolderSource,
  resolvePackageScopedHolders,
  type PackageClosureRegistry,
} from '@objectstack/metadata-core';
import { buildAccessMatrix } from './build-access-matrix.js';
import type { UserTextParams } from './finding-user-text.js';
import { flowNodeLabel, walkFlowNodes, type WalkedFlowNode } from './flow-walk.js';
import { objectsAsServed, packagesOf, recordsOf } from './object-graph.js';

export const FLOW_DECIDER_WRITE_UNGRANTED = 'flow-decider-write-ungranted';

export type DeciderWriteUngrantedSeverity = 'warning';

export interface DeciderWriteUngrantedFinding {
  /** Always `warning`: a grant may be made to a person, outside this stack. */
  severity: DeciderWriteUngrantedSeverity;
  rule: string;
  /** Human-readable location, e.g. `flow "purchase_approval" › node "Set status to approved"`. */
  where: string;
  /** Config path of the node, e.g. `flows[0].nodes[5]`. */
  path: string;
  message: string;
  hint: string;
  /** What the user sentence interpolates (`validate-decider-write-ungranted.user-text.ts`). */
  userTextParams: UserTextParams;
}

type AnyRec = Record<string, unknown>;
type WriteVerb = 'create' | 'edit' | 'delete';

const VERB_BIT: Readonly<Record<WriteVerb, string>> = {
  create: 'allowCreate',
  edit: 'allowEdit',
  delete: 'allowDelete',
};

const FLOW_WRITE_NODE_VERBS: ReadonlyMap<unknown, WriteVerb> = new Map<unknown, WriteVerb>([
  ['create_record', 'create'],
  ['update_record', 'edit'],
  ['delete_record', 'delete'],
]);

/**
 * Platform sets that say nothing about an approver: the administrators' own,
 * and the ceilings of an AI assistant, which grant a person nothing.
 */
const NOT_AN_APPROVERS_SET: ReadonlySet<string> = new Set([
  ADMIN_FULL_ACCESS,
  ORGANIZATION_ADMIN,
  ORGANIZATION_ADMIN_NO_BYPASS,
  ...MCP_AGENT_PERMISSION_SETS,
]);

/** Approver types this rule does not judge (the header's "Not judged" says why). */
const UNJUDGED_APPROVER_TYPES: ReadonlySet<string> = new Set(['org_membership_level', 'platform_admin']);

/** A record-change start's token and the operation it names. */
const RECORD_TRIGGER = /^record-(?:before|after)-(create|insert|update|write)$/;

/** Who acts at a step. `submitter` and `approver` are judged, `unknown` is not. */
type Actor =
  | { kind: 'submitter' }
  | { kind: 'approver'; position?: string; step: string }
  | { kind: 'unknown' };

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The name a user sentence shows: the stored label, else the API name. */
function shownName(doc: unknown, fallback: string): string {
  const label = isRec(doc) ? doc.label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

function literalNodeObject(config: AnyRec): string | undefined {
  const raw = strName(config.objectName ?? config.object);
  return raw === undefined || raw.includes('{') ? undefined : raw;
}

/** The verbs that start a flow from a record, with the object, or `null` when none does. */
function startingChange(flow: AnyRec): { object: string; verbs: WriteVerb[] } | null {
  const start = recordsOf(flow.nodes).find((n) => n.type === 'start');
  const config = isRec(start?.config) ? start.config : {};
  const object = literalNodeObject(config);
  if (!object) return null;
  const tokens = Array.isArray(config.triggerType) ? config.triggerType : [config.triggerType];
  const verbs = new Set<WriteVerb>();
  for (const token of tokens) {
    const op = typeof token === 'string' ? RECORD_TRIGGER.exec(token)?.[1] : undefined;
    if (op === 'create' || op === 'insert' || op === 'write') verbs.add('create');
    if (op === 'update' || op === 'write') verbs.add('edit');
  }
  return verbs.size > 0 ? { object, verbs: [...verbs] } : null;
}

/** The approvers a decision at this node may come from, one actor each. */
function approversOf(node: AnyRec, step: string): Actor[] {
  const config = isRec(node.config) ? node.config : {};
  const actors: Actor[] = [];
  let unnamed = false;
  for (const approver of recordsOf(config.approvers)) {
    const type = typeof approver.type === 'string' ? canonicalApproverType(approver.type) : '';
    if (UNJUDGED_APPROVER_TYPES.has(type)) continue;
    const position = type === 'position' ? strName(approver.value) : undefined;
    if (position !== undefined) actors.push({ kind: 'approver', position, step });
    else unnamed = true;
  }
  if (unnamed) actors.push({ kind: 'approver', step });
  return actors;
}

const actorKey = (a: Actor): string =>
  a.kind === 'approver' ? `approver\u0000${a.step}\u0000${a.position ?? ''}` : a.kind;

/** Every top-level node, with each person it can act for. */
function actorsByNode(flow: AnyRec): Map<string, Map<string, Actor>> {
  const nodes = new Map<string, AnyRec>();
  const labels = new Map<string, string>();
  recordsOf(flow.nodes).forEach((node, index) => {
    const id = strName(node.id);
    if (id === undefined || nodes.has(id)) return;
    nodes.set(id, node);
    labels.set(id, flowNodeLabel(node, index));
  });
  const next = new Map<string, string[]>();
  for (const edge of recordsOf(flow.edges)) {
    const source = strName(edge.source);
    const target = strName(edge.target);
    if (source === undefined || target === undefined) continue;
    next.set(source, [...(next.get(source) ?? []), target]);
  }

  const reached = new Map<string, Map<string, Actor>>();
  const queue: Array<[string, Actor]> = [];
  const reach = (id: string, actor: Actor): void => {
    if (!nodes.has(id)) return;
    let actors = reached.get(id);
    if (!actors) reached.set(id, (actors = new Map()));
    const key = actorKey(actor);
    if (actors.has(key)) return;
    actors.set(key, actor);
    queue.push([id, actor]);
  };
  for (const [id, node] of nodes) if (node.type === 'start') reach(id, { kind: 'submitter' });
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    const [id, actor] = at;
    const node = nodes.get(id)!;
    const leaving: Actor[] =
      node.type === APPROVAL_NODE_TYPE ? approversOf(node, labels.get(id)!)
        : node.type === APPROVAL_REVISE_NODE_TYPE ? [{ kind: 'unknown' }]
          : [actor];
    for (const target of next.get(id) ?? []) for (const who of leaving) reach(target, who);
  }
  return reached;
}

/** One permission set, as this rule reads it. */
interface SetRow {
  name: string;
  /** Its label, else its name. */
  shown: string;
  /** The package that holds it; `null` for the environment's own set. */
  holder: string | null;
  objects: Map<string, AccessMatrixEntry>;
  fields: AnyRec;
}

/** A set or a position, with the package that declares it (`null`: none). */
interface Owned {
  item: AnyRec;
  owner: string | null;
}

/**
 * What a position gives: its sets, `unsaid` when its author names none, `unknown`
 * when it names one this stack does not hold, or one a run refuses.
 */
type PositionSets = readonly SetRow[] | 'unsaid' | 'unknown';

/** How a position's set names are read (the header's "Which set a name means"). */
interface SetScope {
  /** The package the names are read from; `null` for a caller with no package. */
  caller: string | null;
  /** The other packages `caller` may take a set from. */
  reach: ReadonlySet<string>;
  /** The sets Setup added, by name: the package written on each, `null` for none. */
  added: ReadonlyMap<string, string | null>;
}

/** The package an item says it came from; a row restored from the store alone names none. */
function packageOf(item: AnyRec): string | null {
  const id = strName(item._packageId);
  return id === undefined || id === 'sys_metadata' ? null : id;
}

/** The scope the save door stated on a position, or `undefined`. */
function statedScope(position: AnyRec): SetScope | undefined {
  const stated = position._setScope;
  if (!isRec(stated)) return undefined;
  const reach = Array.isArray(stated.reach) ? stated.reach.filter((id): id is string => typeof id === 'string') : [];
  const added = isRec(stated.added) ? Object.entries(stated.added) : [];
  return {
    caller: strName(stated.caller) ?? null,
    reach: new Set(reach),
    added: new Map(added.map(([name, id]) => [name, strName(id) ?? null])),
  };
}

/** The grants of the stack's permission sets and positions. */
class Grants {
  /** Every set, two of one name included. */
  readonly sets: readonly SetRow[];
  /** The sets everybody holds; `null` when one of them is not in this stack. */
  readonly everyone: readonly SetRow[] | null;
  /** The sets of each name, by holder. */
  private readonly held = new Map<string, Map<string | null, SetRow>>();
  private readonly positions = new Map<string, Owned>();

  constructor(sets: readonly Owned[], positions: readonly Owned[], private readonly packages: PackageClosureRegistry) {
    let appDefault: SetRow | undefined;
    for (const { item: set, owner } of sets) {
      const name = strName(set.name);
      if (!name) continue;
      const row: SetRow = {
        name,
        shown: shownName(set, name),
        holder: owner,
        // One set at a time: the matrix names a set by its name alone.
        objects: new Map(buildAccessMatrix({ permissions: [set] }).entries.map((entry) => [entry.object, entry])),
        fields: isRec(set.fields) ? set.fields : {},
      };
      let holders = this.held.get(name);
      if (!holders) this.held.set(name, (holders = new Map()));
      holders.set(owner, row);
      if (set.isDefault === true) appDefault ??= row;
    }
    // A customer's override of a package's own set is that package's set, as it is in force.
    for (const holders of this.held.values()) {
      for (const [id, row] of holders) {
        const base = id === null ? null : customizationBasePackageId(id);
        if (base === null || !holders.has(base)) continue;
        holders.delete(id);
        holders.set(base, row);
      }
    }
    this.sets = [...this.held.values()].flatMap((holders) => [...holders.values()]);
    for (const position of positions) {
      const name = strName(position.item.name);
      if (name) this.positions.set(name, position);
    }
    const named = this.positions.has(EVERYONE_POSITION) ? this.namedBy(EVERYONE_POSITION) : appDefault ? [appDefault] : [];
    this.everyone = named === 'unknown' ? null : named === 'unsaid' ? [] : named;
  }

  positionLabel(name: string): string {
    return shownName(this.positions.get(name)?.item, name);
  }

  /** Every position but `everyone`, whose sets are {@link everyone}. */
  get positionNames(): string[] {
    return [...this.positions.keys()].filter((name) => name !== EVERYONE_POSITION);
  }

  /** Every set a position may give: where a run refuses a name, each set that has it. */
  setsNamedIn(position: string): SetRow[] {
    const scope = this.scopeOf(position);
    return this.namesIn(position).flatMap((name) => {
      const row = typeof name === 'string' ? this.find(name, scope) : undefined;
      return row ? [row] : [...this.held.get(name as string)?.values() ?? []];
    });
  }

  namedBy(position: string): PositionSets {
    const names = this.namesIn(position);
    // Emptied in Setup, it gives no set; authored empty, it does not say.
    if (names.length === 0) return isRec(this.positions.get(position)?.item._adjustment) ? [] : 'unsaid';
    const scope = this.scopeOf(position);
    const rows: SetRow[] = [];
    for (const name of names) {
      const row = typeof name === 'string' ? this.find(name, scope) : undefined;
      if (!row) return 'unknown';
      rows.push(row);
    }
    return rows;
  }

  private namesIn(position: string): readonly unknown[] {
    const names = this.positions.get(position)?.item.permissionSets;
    return Array.isArray(names) ? names : [];
  }

  private scopeOf(position: string): SetScope {
    const entry = this.positions.get(position);
    const stated = entry && statedScope(entry.item);
    if (stated) return stated;
    const caller = (AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(position) ? null : entry?.owner ?? null;
    const reach = caller === null ? new Set<string>() : packageResolutionClosure(this.packages, caller);
    return { caller, reach, added: new Map() };
  }

  /** The set a run gives for `name`, or `undefined` when this stack holds none or a run refuses the name. */
  private find(name: string, scope: SetScope): SetRow | undefined {
    const holders = this.held.get(name);
    if (!holders) return undefined;
    const from = scope.added.get(name);
    if (typeof from === 'string') return holders.get(from);
    if (holders.size === 1) return [...holders.values()][0];
    const answer = resolvePackageScopedHolders<SetRow>(
      { type: 'permission', name, callerPackageId: from === null ? null : scope.caller },
      packageScopedHolderSource(holders),
      () => scope.reach,
    );
    return answer.status === 'resolved' ? answer.item : undefined;
  }
}

/** `own` with the sets everybody holds. */
function withEveryone(own: readonly SetRow[], everyone: readonly SetRow[]): SetRow[] {
  return [...new Set([...own, ...everyone])];
}

/** Whether any of `sets` grants `verb` on `object`; an explicit row decides before the `'*'` row. */
function allows(sets: readonly SetRow[], object: string, verb: WriteVerb | 'read'): boolean {
  return sets.some((set) => (set.objects.get(object) ?? set.objects.get('*'))?.[verb] === true);
}

/** The first of `fields` that some set declares and none of them opens for editing. */
function closedField(sets: readonly SetRow[], object: string, fields: readonly string[]): string | undefined {
  return fields.find((field) => {
    const votes = sets.map((set) => set.fields[`${object}.${field}`]).filter(isRec);
    return votes.length > 0 && !votes.some((vote) => vote.editable === true);
  });
}

/** One literal record write of a flow. */
interface FlowWrite {
  object: string;
  verb: WriteVerb;
  fields: string[];
}

function writeOf(node: AnyRec): FlowWrite | undefined {
  const verb = FLOW_WRITE_NODE_VERBS.get(node.type);
  if (!verb || !isRec(node.config)) return undefined;
  const object = literalNodeObject(node.config);
  if (!object) return undefined;
  const fields = verb !== 'delete' && isRec(node.config.fields) ? Object.keys(node.config.fields) : [];
  return { object, verb, fields };
}

/** What a person may not do: the whole write, or one field of it. */
type Refusal = { field?: string };

function refusalOf(sets: readonly SetRow[], write: FlowWrite): Refusal | null {
  if (!allows(sets, write.object, write.verb)) return {};
  const field = closedField(sets, write.object, write.fields);
  return field === undefined ? null : { field };
}

/** The refusal each of `holdings` answers, or `null` when one of them allows the write. */
function refusedByEach(holdings: ReadonlyArray<readonly SetRow[]>, write: FlowWrite): Refusal | null {
  let refusal: Refusal | null = null;
  for (const held of holdings) {
    const own = refusalOf(held, write);
    if (own === null) return null;
    refusal ??= own;
  }
  return refusal;
}

/** One person the write is refused for, as the finding names them. */
interface Refused extends Refusal {
  /** `position`, `set` (a permission set that starts the flow) or `anyone` (an approver the metadata does not resolve). */
  who: 'position' | 'set' | 'anyone';
  /** The API name of the position or the set. */
  name: string;
  /** The label of the position or the set. */
  shown: string;
  /** The package that holds the set, when `who` is `set`. */
  holder?: string | null;
}

/** Who a write is refused for at one step. */
interface RefusedAt {
  /** Those a finding names, one finding each. */
  named: Refused[];
  /** Everyone it is refused for: `named`, and those that naming them would repeat. */
  people: Refused[];
}

function refusedApprover(grants: Grants, position: string | undefined, write: FlowWrite): Refused[] {
  const { everyone } = grants;
  if (everyone === null) return [];
  const own = position === undefined ? 'unsaid' : grants.namedBy(position);
  if (own === 'unknown') return [];
  if (own !== 'unsaid') {
    const refusal = refusalOf(withEveryone(own, everyone), write);
    return refusal ? [{ ...refusal, who: 'position', name: position!, shown: grants.positionLabel(position!) }] : [];
  }
  // Whoever they are, they read the object: through everybody's sets, or
  // through one more that they may hold.
  const holdings = [
    everyone,
    ...grants.sets.filter((set) => !NOT_AN_APPROVERS_SET.has(set.name)).map((set) => withEveryone([set], everyone)),
  ].filter((held) => allows(held, write.object, 'read'));
  if (!holdings.some((held) => held.some((set) => set.objects.has(write.object)))) return [];
  const refusal = refusedByEach(holdings, write);
  if (!refusal) return [];
  return position === undefined
    ? [{ ...refusal, who: 'anyone', name: '', shown: '' }]
    : [{ ...refusal, who: 'position', name: position, shown: grants.positionLabel(position) }];
}

function refusedSubmitters(
  grants: Grants,
  change: { object: string; verbs: readonly WriteVerb[] },
  write: FlowWrite,
): RefusedAt {
  const { everyone } = grants;
  if (everyone === null) return { named: [], people: [] };
  const starts = (sets: readonly SetRow[]): boolean =>
    sets.some((set) => change.verbs.some((verb) => set.objects.get(change.object)?.[verb] === true));
  const named: Refused[] = [];
  const people: Refused[] = [];
  const throughPosition = new Set<SetRow>(everyone);
  for (const name of grants.positionNames) {
    for (const set of grants.setsNamedIn(name)) throughPosition.add(set);
    const own = grants.namedBy(name);
    if (own === 'unsaid' || own === 'unknown') continue;
    const held = withEveryone(own, everyone);
    const refusal = starts(held) ? refusalOf(held, write) : null;
    if (!refusal) continue;
    const person: Refused = { ...refusal, who: 'position', name, shown: grants.positionLabel(name) };
    named.push(person);
    people.push(person);
  }
  for (const set of grants.sets) {
    const held = withEveryone([set], everyone);
    const refusal = starts(held) ? refusalOf(held, write) : null;
    if (!refusal) continue;
    const person: Refused = { ...refusal, who: 'set', name: set.name, shown: set.shown, holder: set.holder };
    if (!throughPosition.has(set) && starts([set])) named.push(person);
    people.push(person);
  }
  // Refused for everybody, whom a position's holders are part of: naming each
  // position beside that would repeat it.
  const refusedToAll = starts(everyone) ? refusalOf(everyone, write) : null;
  if (!refusedToAll) return { named, people };
  const all: Refused = { ...refusedToAll, who: 'position', name: EVERYONE_POSITION, shown: grants.positionLabel(EVERYONE_POSITION) };
  return { named: [all], people: [all, ...people] };
}

/** The container of a region node: its top-level ancestor's id, or its own at the top level. */
function topLevelIdOf(walked: readonly WalkedFlowNode[], index: number): string | undefined {
  for (let i = index; i >= 0; i -= 1) if (walked[i]!.depth === 0) return strName(walked[i]!.node.id);
  return undefined;
}

/** One item of a collection, with the path a finding gives it. */
interface Placed {
  item: AnyRec;
  path: string;
}

/**
 * The items of `key` over the whole stack: the top level's, then those only a
 * package body holds. A stack may carry a copy of every body's item at its top
 * level, so each top-level item answers for one body item of its name.
 */
function acrossPackages(stack: AnyRec, key: 'flows' | 'permissions' | 'positions' | 'objects'): Placed[] {
  const placed: Placed[] = recordsOf(stack[key]).map((item, i) => ({ item, path: `${key}[${i}]` }));
  const copies = new Map<unknown, number>();
  for (const { item } of placed) copies.set(item.name, (copies.get(item.name) ?? 0) + 1);
  packagesOf(stack).forEach((entry, i) => {
    if (!isRec(entry.manifest)) return;
    recordsOf(entry.manifest[key]).forEach((item, j) => {
      const left = copies.get(item.name) ?? 0;
      if (left > 0) copies.set(item.name, left - 1);
      else placed.push({ item, path: `packages[${i}].manifest.${key}[${j}]` });
    });
  });
  return placed;
}

/** The packages of the stack, as the dependency walk reads them. */
function packagesIn(stack: AnyRec): PackageClosureRegistry {
  const byId = new Map<string, { manifest: AnyRec }>();
  const own = isRec(stack.manifest) ? stack.manifest : undefined;
  for (const manifest of [...packagesOf(stack).map((entry) => entry.manifest), own]) {
    const id = isRec(manifest) ? strName(manifest.id) : undefined;
    if (id !== undefined && !byId.has(id)) byId.set(id, { manifest: manifest as AnyRec });
  }
  return { getPackage: (id) => byId.get(id), getAllPackages: () => [...byId.values()] };
}

/**
 * The sets or positions of the whole stack, in the order of
 * {@link acrossPackages}, each with the package that declares it: the one it
 * carries, else the body it stands in or is the copy of, else the stack's own.
 */
function ownedItems(stack: AnyRec, key: 'permissions' | 'positions'): Owned[] {
  const own = (isRec(stack.manifest) ? strName(stack.manifest.id) : undefined) ?? null;
  const bodies: Owned[] = packagesOf(stack).flatMap(({ manifest }) =>
    (isRec(manifest) ? recordsOf(manifest[key]).map((item) => ({ item, owner: strName(manifest.id) ?? null })) : []));
  return acrossPackages(stack, key).map(({ item }) => {
    const carried = packageOf(item);
    if (carried !== null || bodies.length === 0) return { item, owner: carried ?? own };
    // The body itself, else the body item this is a copy of: the equal one, where two packages hold the name.
    const named = bodies.filter((body) => body.item.name === item.name);
    const text = named.length > 1 ? JSON.stringify(item) : '';
    const source = named.find((body) => body.item === item)
      ?? named.find((body) => text !== '' && JSON.stringify(body.item) === text)
      ?? named[0];
    if (source === undefined) return { item, owner: own };
    bodies.splice(bodies.indexOf(source), 1);
    return { item, owner: source.owner };
  });
}

/**
 * Whether `stack` is the run over one package of several, which the CLI makes
 * after the run over the whole stack. It hands a rule one body as a stack whose
 * `manifest` is that body, so both carry the same `flows`.
 */
function isOnePackageRun(stack: AnyRec): boolean {
  return packagesOf(stack).length > 0 && isRec(stack.manifest) && stack.manifest.flows === stack.flows;
}

/** One write that is refused for somebody, and as whom the step acts. */
interface RefusedStep extends RefusedAt {
  at: Omit<Parameters<typeof findingFor>[0], 'person'>;
}

/** Every refused write of the stack's approval flows, once for each actor it is refused for. */
function refusedSteps(stack: AnyRec): RefusedStep[] {
  const steps: RefusedStep[] = [];
  if (!isRec(stack)) return steps;
  if (isOnePackageRun(stack)) return steps;
  const permissionSets = ownedItems(stack, 'permissions');
  const flows = acrossPackages(stack, 'flows');
  if (permissionSets.length === 0 || flows.length === 0) return steps;

  const objects = new Map<string, AnyRec>();
  for (const object of [...objectsAsServed(stack).objects, ...acrossPackages(stack, 'objects').map(({ item }) => item)]) {
    const name = strName(object.name);
    if (name && !objects.has(name)) objects.set(name, object);
  }
  let grants: Grants | undefined;

  flows.forEach(({ item: flow, path: flowPath }, flowIndex) => {
    if (flow.runAs === 'system') return;
    const walked = walkFlowNodes(flow, flowPath);
    if (!walked.some(({ node }) => node.type === APPROVAL_NODE_TYPE)) return;
    const flowName = strName(flow.name) ?? `#${flowIndex}`;
    const change = startingChange(flow);
    const reached = actorsByNode(flow);

    walked.forEach(({ node, path, regionTrail }, index) => {
      const write = writeOf(node);
      if (!write || isPlatformProvidedObjectName(write.object) || !objects.has(write.object)) return;
      const container = topLevelIdOf(walked, index);
      const actors = container === undefined ? undefined : reached.get(container);
      if (!actors) return;
      grants ??= new Grants(permissionSets, ownedItems(stack, 'positions'), packagesIn(stack));
      const label = flowNodeLabel(node, index);
      const object = objects.get(write.object)!;

      for (const actor of actors.values()) {
        if (actor.kind === 'unknown') continue;
        let refused: RefusedAt | undefined;
        if (actor.kind === 'approver') {
          const people = refusedApprover(grants, actor.position, write);
          refused = { named: people, people };
        } else if (change) {
          refused = refusedSubmitters(grants, change, write);
        }
        if (!refused?.people.length) continue;
        steps.push({ ...refused, at: { flow, flowName, label, path, regionTrail, write, object, actor, started: change !== null } });
      }
    });
  });
  return steps;
}

/**
 * Report every record write of an approval flow that the person it runs as may
 * not make. Returns findings (empty = clean).
 */
export function validateDeciderWriteUngranted(stack: AnyRec): DeciderWriteUngrantedFinding[] {
  return refusedSteps(stack).flatMap(({ at, named }) => findingsFor(at, named));
}

/**
 * The findings of `after` that `before` does not account for: the two hold the
 * same flows in the same order, and differ in the rights. They are compared by
 * step and by person, not by sentence. A step that everybody was refused at is
 * not new when a position is named for it afterwards, and one that is refused
 * for one more person is new, also where the finding goes on naming everybody.
 */
export function addedDeciderWriteFindings(before: AnyRec, after: AnyRec): DeciderWriteUngrantedFinding[] {
  const steps = refusedSteps(after).filter(({ named }) => named.length > 0);
  if (steps.length === 0) return [];
  const key = ({ path, actor }: RefusedStep['at'], person: Refused): string =>
    JSON.stringify([path, actorKey(actor), person.who, person.name, person.holder]);
  const known = new Set(refusedSteps(before).flatMap(({ at, people }) => people.map((person) => key(at, person))));
  return steps.flatMap(({ at, named, people }) => findingsFor(at, named
    .filter((person) => (person.who === 'position' && person.name === EVERYONE_POSITION ? people : [person]).some((one) => !known.has(key(at, one))))));
}

/** One finding for each of `named`; two sets of one name are said once. */
function findingsFor(at: RefusedStep['at'], named: readonly Refused[]): DeciderWriteUngrantedFinding[] {
  const findings = new Map<string, DeciderWriteUngrantedFinding>();
  for (const person of named) {
    const finding = findingFor({ ...at, person });
    if (!findings.has(finding.message)) findings.set(finding.message, finding);
  }
  return [...findings.values()];
}

function findingFor(at: {
  flow: AnyRec;
  flowName: string;
  label: string;
  path: string;
  regionTrail: string;
  write: FlowWrite;
  object: AnyRec;
  actor: Exclude<Actor, { kind: 'unknown' }>;
  person: Refused;
  started: boolean;
}): DeciderWriteUngrantedFinding {
  const { flow, write, person, actor } = at;
  const who = actor.kind === 'approver'
    ? `the approver of "${actor.step}"${person.who === 'position' ? ` (position "${person.name}")` : ''}`
    : `the person who starts the flow (${person.who === 'position' ? 'position' : 'permission set'} "${person.name}")`;
  const what = person.field === undefined
    ? `${write.verb} "${write.object}"`
    : `edit field "${person.field}" of "${write.object}"`;
  const bit = person.field === undefined
    ? `\`${VERB_BIT[write.verb]}: true\` on "${write.object}"`
    : `\`editable: true\` on "${write.object}.${person.field}"`;
  // A flow no record change starts is started by a person, and the start door
  // refuses a person an elevated `autolaunched` flow (`flow-start-admission.ts`).
  const canElevate = at.started || flow.type !== 'autolaunched';
  const field = person.field === undefined
    ? ''
    : shownName(recordsOf(at.object.fields).find((f) => f.name === person.field), person.field);
  return {
    severity: 'warning',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    where: `flow "${at.flowName}" › ${at.regionTrail ? `${at.regionTrail} › ` : ''}node "${at.label}"`,
    path: at.path,
    message: `node "${at.label}" runs as ${who}, whose permission sets do not let them ${what}, so the flow may fail there`,
    hint: canElevate
      ? `Declare \`runAs: 'system'\` on the flow (Run as in Studio), or grant ${bit} in a permission set they hold`
      : `Grant ${bit} in a permission set they hold`,
    userTextParams: {
      flow: shownName(flow, at.flowName),
      node: at.label,
      object: shownName(at.object, write.object),
      field,
      person: person.shown,
      step: actor.kind === 'approver' ? actor.step : '',
      actor: `${actor.kind}-${person.who}`,
      verb: write.verb,
      remedy: canElevate ? 'run-as' : 'grant',
    },
  };
}
