// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0090 Addendum] The pre-upgrade list: whose reach changes
 * under the rule `record-depth.ts` states, where a record depth is read post by
 * post.
 *
 * For each person, organization, object and read/write it compares two reaches:
 *
 *  - reach BEFORE: ONE depth, the widest any set of the person declares. A unit
 *    depth is taken over one set of units: every unit the person's valid
 *    assignments name or, when none names one, the units the person is a member
 *    of;
 *  - reach AFTER: what {@link recordDepthOver} answers. The rule is not
 *    restated here.
 *
 * A reach is business units, the people below the person on the manager chain,
 * or the whole organization. Units are expanded the same way on both sides
 * (`unit` is the unit, `unit_and_below` its subtree). What a person gains and
 * what they lose are told apart, and the people who gain come first.
 *
 * Beside the changes it lists every assignment without a unit that brings a
 * unit depth to a person who belongs to several units: that depth applies in
 * each of them, before and after. For information, it also lists the people
 * whose posts bring different depths in different units.
 *
 * ## Who is resolved
 *
 * What a person holds is a function of their rows: the assignments with their
 * units, the direct grants and the membership roles. Everyone's rows are read
 * once, in pages; one person per distinct combination is resolved, and the
 * combination decides whether the depth can change for anyone who holds it. A
 * person who is listed is then resolved on their own.
 *
 * The person's sets are the resolver's own answer (`resolveUserAuthzGrants`),
 * read at the holder each address names. Reads only: `find` is the one engine
 * verb called.
 *
 * What the list does not cover is part of its answer
 * ({@link RECORD_REACH_NOT_COVERED}), so every reader of it states the same
 * limits.
 */

import {
  isGrantActive,
  permissionSetAddressKey,
  resolveUserAuthzGrants,
  securityCatalogReaderOf,
  type SecurityCatalogReader,
  type UserAuthzGrants,
} from '@objectstack/core';
import type { RecordDepth } from '@objectstack/spec/contracts';
import type { ObjectAccessScope, PermissionSet } from '@objectstack/spec/security';
import { clampPermissionSetsToAgentCeiling } from './agent-ceiling-clamp.js';
import { describeOwd } from './explain-engine.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { DEPTH_READING_WRITES, depthByPost, holdingsAt, recordDepthOver, type HeldPost, type PermissionSetHolding } from './record-depth.js';
import { readAcceptedEveryoneSets } from './suggested-audience-bindings.js';

/** A business unit as the list names it: `name` is its id where the unit row carries none. */
export interface RecordReachUnit {
  readonly id: string;
  readonly name: string;
}

type UnitDepth = 'unit' | 'unit_and_below';

/** The records a person reaches beside their own. */
export interface RecordReach {
  /** Every record of the organization: the two other parts are then left empty. */
  readonly organizationWide: boolean;
  /** The records of everyone below the person on the manager chain. */
  readonly reports: boolean;
  /** The records of the people of these units. */
  readonly units: readonly RecordReachUnit[];
}

/** One way a depth reaches the person. */
export interface RecordReachSource {
  readonly permissionSet: string;
  readonly depth: Exclude<ObjectAccessScope, 'own'>;
  /** `standing` = the `everyone` baseline or a membership role: held by no assignment and no grant row. */
  readonly heldBy: 'assignment' | 'direct_grant' | 'standing';
  /** The assigned position, or the membership role's. */
  readonly position?: string;
  /** The assignment's unit; `null` for a holding without one. */
  readonly unit: RecordReachUnit | null;
  /** `false` for a write depth no write grant stands beside: none of its post, the direct grants or the `everyone` baseline. */
  readonly counts: boolean;
}

/**
 * What an administrator can do about a change:
 *  - `give_assignment_its_unit`: an assignment names no unit, name it;
 *  - `anchor_at_common_parent`: move the assignment to a unit above both;
 *  - `use_second_position`: one person holds a position once in an
 *    organization, so the other unit takes a second position with the same sets;
 *  - `replace_direct_grant`: a direct grant has no unit, a position does;
 *  - `review_standing_set`: the set comes from the `everyone` baseline or a
 *    membership role, which have no unit to give;
 *  - `grant_write_with_depth`: a write depth counts beside a write grant of the
 *    same post, a direct one or the `everyone` baseline's, add that grant;
 *  - `review_reports_depth`: a post brings `own_and_reports`, take it off if the
 *    person is not to reach the people below them.
 */
export interface RecordReachRepair {
  readonly kind: 'give_assignment_its_unit' | 'anchor_at_common_parent' | 'use_second_position' | 'replace_direct_grant'
    | 'review_standing_set' | 'grant_write_with_depth' | 'review_reports_depth';
  readonly position?: string;
  readonly permissionSet?: string;
  /** The same, as one sentence. */
  readonly text: string;
}

/** One change of one person's reach, for every object it is the same on. */
export interface RecordReachChange {
  readonly access: 'read' | 'write';
  readonly objects: readonly string[];
  readonly reachBefore: RecordReach;
  readonly reachAfter: RecordReach;
  /** In `reachAfter` and not in `reachBefore`; `null` when nothing is gained. */
  readonly gained: RecordReach | null;
  /** In `reachBefore` and not in `reachAfter`; `null` when nothing is lost. */
  readonly lost: RecordReach | null;
  readonly sources: readonly RecordReachSource[];
  readonly repairs: readonly RecordReachRepair[];
}

/** Who a line of the list is about. */
export interface RecordReachWho {
  readonly userId: string;
  readonly name?: string;
  readonly email?: string;
  readonly organizationId: string;
  readonly organization: string;
}

/** One person, in one organization, whose reach changes. */
export interface RecordReachPerson extends RecordReachWho {
  readonly changes: readonly RecordReachChange[];
}

/** An assignment without a unit that brings a unit depth to a person who belongs to several units. */
export interface RecordReachUnitlessAssignment extends RecordReachWho {
  readonly position: string;
  /** The units the person is a member of: the depth applies in each. */
  readonly memberOf: readonly RecordReachUnit[];
  readonly depths: ReadonlyArray<{ readonly access: 'read' | 'write'; readonly depth: UnitDepth; readonly objects: readonly string[] }>;
}

/** A person whose posts bring different depths on one object in different units. It only informs. */
export interface RecordReachMixedDepths extends RecordReachWho {
  readonly depths: ReadonlyArray<{
    readonly access: 'read' | 'write';
    readonly objects: readonly string[];
    readonly posts: ReadonlyArray<{ readonly position: string; readonly unit: RecordReachUnit; readonly depth: ObjectAccessScope }>;
  }>;
}

export interface RecordReachReport {
  /** How many (person, organization) pairs were compared: each member, and each holder of a valid assignment or grant there. */
  readonly checked: number;
  /** How many of {@link people} gain something. */
  readonly gaining: number;
  /** How many of {@link people} lose something. A person who does both is in both counts. */
  readonly losing: number;
  /** Everyone whose reach changes, the people who gain first. */
  readonly people: readonly RecordReachPerson[];
  readonly unitlessAssignments: readonly RecordReachUnitlessAssignment[];
  readonly mixedDepths: readonly RecordReachMixedDepths[];
  readonly notCovered: readonly string[];
}

export interface RecordReachInput {
  /** The data engine, with its security catalog reader bound (`bindSecurityCatalogReader`). */
  readonly ql: any;
  readonly metadata?: unknown;
  /** Clock injection for validity windows (tests). */
  readonly nowMs?: number;
}

/** What the list does not say, stated with it. */
export const RECORD_REACH_NOT_COVERED: readonly string[] = [
  'It compares units, the manager chain and the whole organization, not records: a unit with no other member, or whose members own no record, reaches nothing more, and a record reached one way may be reached another way too.',
  'It reads validity windows as of now: an assignment that has ended or has not started is not counted.',
  'It takes a hierarchy resolver that applies the legs it is handed. With one that does not, the reach changes only for a person who holds a write depth that no write grant of the same post, of a direct grant or of the defaults every member holds stands beside.',
  'Record shares, sharing rules, row-level rules and queues are not compared: they do not depend on a post.',
  'An object whose access follows its parent record is not listed: its parent is.',
  'A person\'s own requests are compared. An agent or a connected app acting for them reaches at most what they do.',
  'A request made with no active organization is not compared: an assignment applies in its own organization.',
  'Default permission sets a walled deployment names in its own configuration (acceptedDefaultPermissionSets) are not read.',
];

/** The owner column a record depth is applied through (plugin-sharing's `OWNER_FIELD`). */
const OWNER_FIELD = 'owner_id';
const SYSTEM = { isSystem: true };
const PAGE = 500;

type Row = Record<string, unknown>;

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null;

/** Every row of `object`, in id order, a page at a time. A failed read throws. */
async function readAll(ql: any, object: string, fields: string[], where: Row = {}): Promise<Row[]> {
  const out: Row[] = [];
  let after: unknown;
  for (;;) {
    const page = await ql.find(object, {
      where: after === undefined ? where : { $and: [where, { id: { $gt: after } }] },
      fields: ['id', ...fields], orderBy: [{ field: 'id', order: 'asc' }], limit: PAGE, context: SYSTEM,
    });
    const rows = (Array.isArray(page) ? page : []).filter(isRow);
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = rows[rows.length - 1]!.id;
  }
}

/** The rows of `object` whose `column` is one of `ids`, asked a page of ids at a time. */
async function readBy(ql: any, object: string, column: string, ids: readonly string[], fields: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    out.push(...await readAll(ql, object, fields, { [column]: { $in: ids.slice(i, i + PAGE) } }));
  }
  return out;
}

/** The unit tree, asked one organization at a time: a unit of another one is never reached. */
class Units {
  private readonly rows = new Map<string, { name: string; organizationId?: string }>();
  private readonly children = new Map<string, string[]>();
  private readonly parent = new Map<string, string>();

  constructor(rows: readonly Row[]) {
    for (const row of rows) {
      const id = String(row.id);
      this.rows.set(id, { name: text(row.name) ?? id, ...(text(row.organization_id) ? { organizationId: String(row.organization_id) } : {}) });
      const parent = text(row.parent_business_unit_id);
      if (!parent) continue;
      this.parent.set(id, parent);
      this.children.set(parent, [...(this.children.get(parent) ?? []), id]);
    }
  }

  within(id: string, organizationId: string): boolean {
    const row = this.rows.get(id);
    return row !== undefined && (row.organizationId === undefined || row.organizationId === organizationId);
  }

  /** The units `depth` over `seeds` reaches: the seeds, with their subtrees for `unit_and_below`. */
  expand(depth: UnitDepth, seeds: Iterable<string>, organizationId: string): Set<string> {
    const reached = new Set<string>();
    const walk = [...seeds];
    for (let id = walk.pop(); id !== undefined; id = walk.pop()) {
      if (reached.has(id) || !this.within(id, organizationId)) continue;
      reached.add(id);
      if (depth === 'unit_and_below') walk.push(...(this.children.get(id) ?? []));
    }
    return reached;
  }

  /** `id` and every unit above it, nearest first. */
  private above(id: string): string[] {
    const line: string[] = [];
    for (let at: string | undefined = id; at !== undefined && !line.includes(at); at = this.parent.get(at)) line.push(at);
    return line;
  }

  /** The nearest unit that is `ids`' own or stands above each of them. */
  commonParent(ids: readonly string[]): RecordReachUnit | undefined {
    const [first, ...rest] = ids.map((id) => this.above(id));
    const at = first?.find((id) => rest.every((line) => line.includes(id)));
    return at === undefined ? undefined : this.named([at])[0];
  }

  /** `ids` as the list names them, by name. */
  named(ids: Iterable<string>): RecordReachUnit[] {
    return [...ids].map((id) => ({ id, name: this.rows.get(id)?.name ?? id }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** The units of `ids` whose parent is not one of them: the ones a repair names. */
  tops(ids: ReadonlySet<string>): RecordReachUnit[] {
    return this.named([...ids].filter((id) => !ids.has(this.parent.get(id) ?? '')));
  }
}

interface Holding extends PermissionSetHolding {
  /** Does the person hold the set through a grant row of their own? */
  readonly direct: boolean;
}

/** What a combination of rows holds, once resolved. */
interface Held {
  readonly holdings: readonly Holding[];
  readonly external: boolean;
}

interface Person {
  readonly userId: string;
  readonly organizationId: string;
  readonly assignments: Array<{ position: string; unit: string | null }>;
  /** The combination of rows the person holds, order aside (module doc). */
  signature: string;
}

/** The default sets the deployment accepted for everyone: each held without a unit. */
async function acceptedDefaultSets(catalog: SecurityCatalogReader, ql: unknown, metadata: unknown): Promise<PermissionSet[]> {
  const { accepted, acceptedScopes } = await readAcceptedEveryoneSets(ql, metadata);
  const sets: PermissionSet[] = [];
  for (const name of accepted) {
    for (const scope of acceptedScopes?.get(name) ?? [undefined]) {
      const entry = await catalog.resolve('permission', name, scope);
      if (entry) sets.push({ ...(entry.definition as unknown as PermissionSet), name: entry.name });
    }
  }
  return sets;
}

/** What `grants` hold, each set read at the holder its address names. */
async function holdingsOf(
  catalog: SecurityCatalogReader,
  grants: UserAuthzGrants,
  defaults: readonly PermissionSet[],
): Promise<Holding[]> {
  const sets: PermissionSet[] = [];
  for (const { packageId, name } of grants.permissionSetAddresses ?? []) {
    const entry = packageId === null
      ? await catalog.resolve('permission', name)
      : await catalog.resolve('permission', name, { packageId, holderOnly: true });
    if (entry) sets.push({ ...(entry.definition as unknown as PermissionSet), name: entry.name });
  }
  if (grants.positions.includes('everyone')) {
    const known = new Set(sets.map(addressOf));
    sets.push(...defaults.filter((set) => !known.has(addressOf(set))));
  }
  const held = holdingsAt(sets, grants.permissionSetAddresses)
    .map((holding) => ({ ...holding, direct: (grants.permissionOrigins?.[holding.set.name] ?? []).some((origin) => origin.kind === 'direct') }));
  return grants.principalKind === 'agent'
    ? held.map((holding) => ({ ...holding, set: clampPermissionSetsToAgentCeiling([holding.set])[0]! }))
    : held;
}

const addressOf = (set: PermissionSet): string =>
  permissionSetAddressKey((set as { _packageId?: string })._packageId ?? null, set.name);

/** Where a record depth decides anything on `schema`, for this audience: reads, writes, or neither. */
function depthDecides(schema: any, external: boolean): { read: boolean; write: boolean } {
  const owned = isRow(schema?.fields) && OWNER_FIELD in schema.fields;
  const { model, effect } = describeOwd(schema);
  if (!owned || model === 'controlled_by_parent') return { read: false, write: false };
  // `public_read_write` opens the edit, not the delete: that one follows the owner.
  return { read: effect === 'private' || external, write: effect !== 'public' || external || model === 'public_read_write' };
}

const listed = (units: readonly RecordReachUnit[]): string => units.map((unit) => `'${unit.name}'`).join(', ');
const NOTHING: RecordReach = { organizationWide: false, reports: false, units: [] };
const isNothing = (reach: RecordReach): boolean => !reach.organizationWide && !reach.reports && reach.units.length === 0;
const samePost = (a: HeldPost, b: HeldPost): boolean => a.position === b.position && a.unit === b.unit;

/** One (object, access) a combination of rows holds a depth on: the two depths compared. */
interface DepthPair {
  readonly object: string;
  readonly isPrivate: boolean;
  readonly access: 'read' | 'write';
  readonly before: ObjectAccessScope;
  readonly after: RecordDepth;
}

/** What `held` reaches by depth, per object and access; the objects a depth decides nothing on are left out. */
function depthsOf(evaluator: PermissionEvaluator, schemas: readonly any[], { holdings, external }: Held): DepthPair[] {
  const sets = holdings.map((holding) => holding.set);
  const pairs: DepthPair[] = [];
  for (const schema of schemas) {
    const object = text(schema?.name);
    if (!object) continue;
    const decides = depthDecides(schema, external);
    const isPrivate = schema?.access?.default === 'private';
    for (const access of ['read', 'write'] as const) {
      if (!decides[access]) continue;
      const allowed = (access === 'read' ? ['find'] : DEPTH_READING_WRITES)
        .some((operation) => evaluator.checkObjectPermission(operation, object, sets, { isPrivate }));
      if (!allowed) continue;
      const before = evaluator.getEffectiveScope(access, object, sets, { isPrivate });
      if (before === 'own') continue;
      pairs.push({ object, isPrivate, access, before, after: recordDepthOver(evaluator, access, object, holdings, { isPrivate }) });
    }
  }
  return pairs;
}

/** Whether the two depths of `pair` can reach differently for a person whose assignments name `anchored` units or none. */
const canDiffer = ({ before, after }: DepthPair, anchored: boolean): boolean =>
  before !== after.scope || (after.legs !== undefined && (anchored || after.legs.some((leg) => leg.scope === 'own_and_reports')));

/** What a change is worked out from, beside the two depths. */
interface Ground {
  readonly evaluator: PermissionEvaluator;
  readonly units: Units;
  /** The units each person is a member of. */
  readonly memberUnits: ReadonlyMap<string, readonly string[]>;
  /** The people somebody reports to. */
  readonly managers: ReadonlySet<string>;
}

/** The reach of a depth for `person`. A unit depth without legs is read over all their units, as before. */
function reachOf(ground: Ground, person: Person, { scope, legs }: RecordDepth): RecordReach {
  const { units, managers } = ground;
  if (scope === 'org') return { ...NOTHING, organizationWide: true };
  if (scope === 'own') return NOTHING;
  const memberUnits = ground.memberUnits.get(person.userId) ?? [];
  const anchors = person.assignments.flatMap((row) => (row.unit === null ? [] : [row.unit]));
  const parts: ReadonlyArray<{ scope: 'own_and_reports' } | { scope: UnitDepth; units: readonly string[] | null }> =
    legs ?? [scope === 'own_and_reports' ? { scope } : { scope, units: anchors.length > 0 ? anchors : null }];
  const reached = new Set<string>();
  let reports = false;
  for (const part of parts) {
    if (part.scope === 'own_and_reports') reports = managers.has(person.userId);
    else for (const id of units.expand(part.scope, part.units ?? memberUnits, person.organizationId)) reached.add(id);
  }
  return { organizationWide: false, reports, units: units.named(reached) };
}

/** What `a` reaches and `b` does not. */
function beyond(a: RecordReach, b: RecordReach): RecordReach | null {
  if (b.organizationWide) return null;
  const known = new Set(b.units.map((unit) => unit.id));
  const more: RecordReach = { organizationWide: a.organizationWide, reports: a.reports && !b.reports, units: a.units.filter((unit) => !known.has(unit.id)) };
  return isNothing(more) ? null : more;
}

/** The ways `held` bring a depth on the object of `pair`, post by post. */
function sourcesOf({ evaluator, units }: Ground, { access, object, isPrivate }: DepthPair, held: readonly Holding[], person: Person): RecordReachSource[] {
  const sources: RecordReachSource[] = [];
  const brought = depthByPost(evaluator, access, object, held, { isPrivate });
  for (const { set, posts, direct } of held) {
    const depth = evaluator.getDeclaredScope(access, object, [set], { isPrivate });
    if (depth === undefined || depth === 'own') continue;
    for (const post of posts) {
      const assigned = person.assignments.some((row) => samePost(row, post));
      sources.push({
        permissionSet: set.name, depth,
        heldBy: assigned ? 'assignment' : post.position === null && direct ? 'direct_grant' : 'standing',
        ...(post.position !== null && (assigned || post.position !== 'everyone') ? { position: post.position } : {}),
        unit: post.unit === null ? null : units.named([post.unit])[0]!,
        counts: brought.some((by) => samePost(by, post) && by.depth !== 'own'),
      });
    }
  }
  return sources;
}

/** Who brings a source, at the start of a sentence. */
const broughtBy = ({ heldBy, position, permissionSet }: RecordReachSource): string =>
  heldBy === 'assignment' ? `Position '${position}'`
    : heldBy === 'direct_grant' ? `The direct grant of permission set '${permissionSet}'`
      : `Permission set '${permissionSet}', from ${position ? `the membership role '${position}'` : 'the defaults every member holds'},`;

/** What to do about the units `lost` and what is gained, from the holdings that decide them. */
function repairsFor(units: Units, before: ObjectAccessScope, sources: readonly RecordReachSource[], lost: RecordReach | null, gained: RecordReach | null): RecordReachRepair[] {
  const repairs = new Map<string, RecordReachRepair>();
  const add = (repair: RecordReachRepair): void => { repairs.set(repair.text, repair); };
  const tops = units.tops(new Set(lost?.units.map((unit) => unit.id)));
  const keep = tops.length === 0 ? '' : ` To keep the reach in ${listed(tops)}, name ${tops.length === 1 ? 'that unit' : 'a unit above them'}.`;
  for (const source of sources) {
    const { depth, heldBy, position, permissionSet, unit } = source;
    const held = { ...(position ? { position } : {}), permissionSet };
    if (!source.counts) {
      if (lost) {
        add({ kind: 'grant_write_with_depth', ...held, text: `${broughtBy(source)} states a write depth here, and no write grant on these objects stands beside it, so that depth does not count. If the person is to write there, add the edit or delete grant ${position ? `to a permission set of position '${position}', or grant it to the person directly` : `beside it`}.` });
      }
      continue;
    }
    if (depth === 'own_and_reports') {
      if (gained?.reports) {
        add({ kind: 'review_reports_depth', ...held, text: `${broughtBy(source)} brings the depth 'own_and_reports': the person reaches the records of everyone below them on the manager chain. Take that depth off if they are not to.` });
      }
      continue;
    }
    if (depth === 'org') continue;
    // Only a holding of the widest depth restores a unit that depth reached.
    const restores = tops.length > 0 && depth === before;
    const moves = restores || (gained !== null && gained.units.length > 0);
    if (heldBy === 'assignment' && unit !== null) {
      if (!restores) continue;
      const parent = depth === 'unit_and_below' ? units.commonParent([unit.id, ...tops.map((top) => top.id)]) : undefined;
      if (parent) {
        add({ kind: 'anchor_at_common_parent', position: position!, text: `If the person is to reach ${listed(tops)} through position '${position}' too, anchor that assignment at '${parent.name}', above both: its depth then applies in every unit below it.` });
      }
      add({ kind: 'use_second_position', position: position!, text: `${parent ? 'Or, for those units alone, assign' : `If the person is to reach ${listed(tops)} too, assign`} a second position there that carries the same permission sets as '${position}'. One person holds a position once in an organization, so '${position}' itself cannot be assigned in two units.` });
    } else if (!moves) {
      continue;
    } else if (heldBy === 'assignment') {
      add({ kind: 'give_assignment_its_unit', position: position!, text: `Give the assignment of position '${position}' its business unit: its depth then applies there.${restores ? keep : ''}` });
    } else if (heldBy === 'direct_grant') {
      add({ kind: 'replace_direct_grant', permissionSet, text: `Replace the direct grant of permission set '${permissionSet}' with a position that carries it, assigned in the unit it is for.${restores ? keep : ''}` });
    } else {
      add({ kind: 'review_standing_set', permissionSet, text: `${broughtBy(source)} has no unit: its depth applies in the units the person belongs to. For another unit, assign a position that carries it there.` });
    }
  }
  return [...repairs.values()];
}

/** The changes of one person, each with every object it is the same on. */
function changesOf(ground: Ground, pairs: readonly DepthPair[], person: Person, held: readonly Holding[]): RecordReachChange[] {
  const grouped = new Map<string, RecordReachChange & { objects: string[] }>();
  for (const pair of pairs) {
    const reachBefore = reachOf(ground, person, { scope: pair.before });
    const reachAfter = reachOf(ground, person, pair.after);
    const gained = beyond(reachAfter, reachBefore);
    const lost = beyond(reachBefore, reachAfter);
    if (!gained && !lost) continue;
    const sources = sourcesOf(ground, pair, held, person);
    const change = { access: pair.access, reachBefore, reachAfter, gained, lost, sources, repairs: repairsFor(ground.units, pair.before, sources, lost, gained) };
    const key = JSON.stringify(change);
    const same = grouped.get(key);
    if (same) same.objects.push(pair.object);
    else grouped.set(key, { ...change, objects: [pair.object] });
  }
  return [...grouped.values()].map((change) => ({ ...change, objects: change.objects.sort() }));
}

/** The unit depths the post `(position, no unit)` brings on its own. */
function unitDepthsOf(ground: Ground, pairs: readonly DepthPair[], held: readonly Holding[], position: string): RecordReachUnitlessAssignment['depths'] {
  const grouped = new Map<string, { access: 'read' | 'write'; depth: UnitDepth; objects: string[] }>();
  for (const { access, object, isPrivate } of pairs) {
    const depth = depthByPost(ground.evaluator, access, object, held, { isPrivate }).find((by) => samePost(by, { position, unit: null }))?.depth;
    if (depth !== 'unit' && depth !== 'unit_and_below') continue;
    const key = `${access} ${depth}`;
    const same = grouped.get(key);
    if (same) same.objects.push(object);
    else grouped.set(key, { access, depth, objects: [object] });
  }
  return [...grouped.values()].map((brought) => ({ ...brought, objects: brought.objects.sort() }));
}

/**
 * Where the posts `held` bring, in different units, bring different depths; an
 * organization-wide depth ignores the units, so its objects are left out.
 */
function mixedDepthsOf(evaluator: PermissionEvaluator, units: Units, pairs: readonly DepthPair[], held: readonly Holding[]): RecordReachMixedDepths['depths'] {
  const grouped = new Map<string, { access: 'read' | 'write'; objects: string[]; posts: Array<{ position: string; unit: RecordReachUnit; depth: ObjectAccessScope }> }>();
  for (const { access, object, isPrivate, after } of pairs) {
    if (after.scope === 'org') continue;
    const posts = depthByPost(evaluator, access, object, held, { isPrivate }).flatMap(({ position, unit, sets, depth }) => {
      // A post whose sets do not name the object has no depth there: the evaluator answers `org`, and none is declared.
      const named = evaluator.getEffectiveScope(access, object, sets, { isPrivate }) !== 'org' || evaluator.getDeclaredScope(access, object, sets, { isPrivate }) !== undefined;
      return position !== null && unit !== null && named ? [{ position, unit: units.named([unit])[0]!, depth }] : [];
    });
    if (!posts.some((a) => posts.some((b) => a.unit.id !== b.unit.id && a.depth !== b.depth))) continue;
    const key = JSON.stringify([access, posts]);
    const same = grouped.get(key);
    if (same) same.objects.push(object);
    else grouped.set(key, { access, objects: [object], posts });
  }
  return [...grouped.values()].map((mixed) => ({ ...mixed, objects: mixed.objects.sort() }));
}

/** Everyone who holds something in an organization, with the combination of rows they hold. */
async function readPeople(ql: any, nowMs: number): Promise<Person[]> {
  const window = ['user_id', 'organization_id', 'valid_from', 'valid_until'];
  const valid = async (object: string, fields: string[]): Promise<Row[]> =>
    (await readAll(ql, object, [...window, ...fields])).filter((row) => isGrantActive(row as never, nowMs) && text(row.user_id));
  const people = new Map<string, Person & { rows: string[] }>();
  const personOf = (row: Row): Person & { rows: string[] } => {
    const [organizationId, userId] = [String(row.organization_id), String(row.user_id)];
    const key = JSON.stringify([organizationId, userId]);
    const person = people.get(key) ?? { userId, organizationId, assignments: [], signature: '', rows: [] };
    people.set(key, person);
    return person;
  };
  for (const row of await valid('sys_user_position', ['position', 'business_unit_id'])) {
    if (!text(row.organization_id) || !text(row.position)) continue;
    const assignment = { position: String(row.position), unit: text(row.business_unit_id) ?? null };
    const person = personOf(row);
    person.assignments.push(assignment);
    person.rows.push(JSON.stringify(['assignment', assignment.position, assignment.unit]));
  }
  for (const row of await valid('sys_member', ['role'])) {
    if (text(row.organization_id)) personOf(row).rows.push(JSON.stringify(['member', row.role ?? null]));
  }
  const everywhere = new Map<string, string[]>();
  for (const row of await valid('sys_user_permission_set', ['permission_set', 'permission_set_package'])) {
    const grant = JSON.stringify(['grant', row.permission_set ?? null, row.permission_set_package ?? null]);
    if (text(row.organization_id)) personOf(row).rows.push(grant);
    else everywhere.set(String(row.user_id), [...(everywhere.get(String(row.user_id)) ?? []), grant]);
  }
  // An agent account holds less than a person with the same rows. A database
  // from before the column cannot be asked: each person is then their own combination.
  const agents = await readAll(ql, 'sys_user', [], { principal_kind: 'agent' })
    .then((rows) => new Set(rows.map((row) => String(row.id))), () => null);
  return [...people.values()].map(({ rows, ...person }) => ({
    ...person,
    signature: JSON.stringify([
      person.organizationId, agents ? agents.has(person.userId) : person.userId, [...rows, ...(everywhere.get(person.userId) ?? [])].sort(),
    ]),
  }));
}

/** The pre-upgrade list (module doc). Reads only; a read that fails throws. */
export async function buildRecordReachReport(input: RecordReachInput): Promise<RecordReachReport> {
  const { ql, metadata } = input;
  const nowMs = input.nowMs ?? Date.now();
  const catalog = securityCatalogReaderOf(ql);
  if (!catalog) throw new Error('No security catalog is bound to this data engine, so the permission sets people hold cannot be read.');

  const people = await readPeople(ql, nowMs);
  if (people.length === 0) return { checked: 0, gaining: 0, losing: 0, people: [], unitlessAssignments: [], mixedDepths: [], notCovered: RECORD_REACH_NOT_COVERED };
  const defaults = await acceptedDefaultSets(catalog, ql, metadata);
  const evaluator = new PermissionEvaluator();
  const schemas: any[] = typeof ql.registry?.getAllObjects === 'function' ? ql.registry.getAllObjects() : [];
  const units = new Units(await readAll(ql, 'sys_business_unit', ['name', 'parent_business_unit_id', 'organization_id']));

  type Resolved = Held & { readonly pairs: readonly DepthPair[]; readonly mixed: RecordReachMixedDepths['depths'] };
  const resolve = async ({ userId, organizationId }: Person): Promise<Resolved & { readonly derived: boolean }> => {
    const grants = await resolveUserAuthzGrants(ql, userId, { tenantId: organizationId, nowMs, withPermissionOrigins: true });
    const held: Held = { holdings: await holdingsOf(catalog, grants, defaults), external: grants.audience === 'external' };
    // A configured administrator holds more than their rows say.
    const derived = Object.values(grants.permissionOrigins ?? {}).some((origins) => origins.some((origin) => origin.kind === 'derived'));
    const pairs = depthsOf(evaluator, schemas, held);
    return { ...held, pairs, mixed: mixedDepthsOf(evaluator, units, pairs, held.holdings), derived };
  };

  // Who can change, or holds an assignment without a unit: one resolution per combination of rows.
  const byCombination = new Map<string, Resolved>();
  const candidates: Person[] = [];
  const unitless: Person[] = [];
  const mixed: Array<{ person: Person } & Pick<RecordReachMixedDepths, 'depths'>> = [];
  for (const person of people) {
    let held = byCombination.get(person.signature);
    if (!held) {
      const own = await resolve(person);
      if (!own.derived) byCombination.set(person.signature, own);
      held = own;
    }
    const anchored = person.assignments.some((row) => row.unit !== null);
    if (held.pairs.some((pair) => canDiffer(pair, anchored))) candidates.push(person);
    if (person.assignments.some((row) => row.unit === null)) unitless.push(person);
    if (held.mixed.length > 0) mixed.push({ person, depths: held.mixed });
  }

  const asked = [...new Set([...candidates, ...unitless].map((person) => person.userId))];
  const memberUnits = new Map<string, string[]>();
  for (const row of await readBy(ql, 'sys_business_unit_member', 'user_id', asked, ['user_id', 'business_unit_id'])) {
    const unit = text(row.business_unit_id);
    if (unit) memberUnits.set(String(row.user_id), [...new Set([...(memberUnits.get(String(row.user_id)) ?? []), unit])]);
  }
  const managers = new Set((await readBy(ql, 'sys_user', 'manager_id', [...new Set(candidates.map((person) => person.userId))], ['manager_id']))
    .map((row) => String(row.manager_id)));
  const ground: Ground = { evaluator, units, memberUnits, managers };

  const changed: Array<{ person: Person; changes: RecordReachChange[] }> = [];
  for (const person of candidates) {
    const shared = byCombination.get(person.signature);
    if (shared && changesOf(ground, shared.pairs, person, shared.holdings).length === 0) continue;
    const own = await resolve(person);
    const changes = changesOf(ground, own.pairs, person, own.holdings);
    if (changes.length > 0) changed.push({ person, changes });
  }
  const loose: Array<{ person: Person } & Pick<RecordReachUnitlessAssignment, 'position' | 'memberOf' | 'depths'>> = [];
  for (const person of unitless) {
    const memberOf = units.named((memberUnits.get(person.userId) ?? []).filter((unit) => units.within(unit, person.organizationId)));
    if (memberOf.length < 2) continue;
    const { pairs, holdings } = await resolve(person);
    for (const { position, unit } of person.assignments) {
      const depths = unit === null ? unitDepthsOf(ground, pairs, holdings, position) : [];
      if (depths.length > 0) loose.push({ person, position, memberOf, depths });
    }
  }

  const named = [...changed, ...loose, ...mixed].map(({ person }) => person);
  const users = new Map((await readBy(ql, 'sys_user', 'id', [...new Set(named.map((p) => p.userId))], ['name', 'email'])).map((row) => [String(row.id), row]));
  const organizations = new Map((await readBy(ql, 'sys_organization', 'id', [...new Set(named.map((p) => p.organizationId))], ['name']))
    .map((row) => [String(row.id), text(row.name)]));
  const whoIs = ({ userId, organizationId }: Person): RecordReachWho => {
    const name = text(users.get(userId)?.name);
    const email = text(users.get(userId)?.email);
    return { userId, ...(name ? { name } : {}), ...(email ? { email } : {}), organizationId, organization: organizations.get(organizationId) ?? organizationId };
  };
  const label = (who: RecordReachWho): string => who.name ?? who.email ?? who.userId;
  const byName = (a: RecordReachWho, b: RecordReachWho): number =>
    a.organization.localeCompare(b.organization) || label(a).localeCompare(label(b)) || a.userId.localeCompare(b.userId);
  const gains = (person: RecordReachPerson): boolean => person.changes.some((change) => change.gained !== null);
  const list = changed.map(({ person, changes }): RecordReachPerson => ({ ...whoIs(person), changes }))
    .sort((a, b) => Number(gains(b)) - Number(gains(a)) || byName(a, b));
  return {
    checked: people.length,
    gaining: list.filter(gains).length,
    losing: list.filter((person) => person.changes.some((change) => change.lost !== null)).length,
    people: list,
    unitlessAssignments: loose.map(({ person, ...assignment }) => ({ ...whoIs(person), ...assignment }))
      .sort((a, b) => byName(a, b) || a.position.localeCompare(b.position)),
    mixedDepths: mixed.map(({ person, depths }) => ({ ...whoIs(person), depths })).sort(byName),
    notCovered: RECORD_REACH_NOT_COVERED,
  };
}
