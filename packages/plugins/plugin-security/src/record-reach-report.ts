// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0090 Addendum] The pre-upgrade list: whose reach changes
 * under the rule `record-depth.ts` states, where a record depth is read post by
 * post, over the memberships and units that count.
 *
 * For each person, organization, object and read/write it compares two reaches:
 *
 *  - reach BEFORE: what the version before the upgrade reads for the person. On a
 *    deployment that ran without a hierarchy resolver that is their own records
 *    for every unit or manager-chain depth ({@link RecordReachInput.before});
 *  - reach AFTER: what these rules read: the depth as {@link recordDepthOver}
 *    answers it, not restated here, over the rows that count
 *    ({@link reachedBy}). A post and a membership count within their dates; a
 *    unit that is switched off gives its own people nothing, by a membership or
 *    by a post, and is walked through from above.
 *
 * Whose records a unit holds goes by the dates of a membership too. That does not
 * move the units a person reaches, so it is a section of its own
 * (`record-reach-owners.ts`).
 *
 * A reach is business units, the people below the person on the manager chain,
 * or the whole organization. Units are expanded the same way on both sides
 * (`unit` is the unit, `unit_and_below` its subtree). What a person gains and
 * what they lose are told apart, and the people who gain come first.
 *
 * Beside the changes it lists every assignment without a unit that brings a
 * unit depth to a person who belongs to several units: that depth applies in
 * each of them. For information, it also lists the people whose posts bring
 * different depths in different units.
 *
 * The `company` depth is newer than both sides, so neither counts it: what else
 * the same sets declare is compared as if they did not.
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
 * read at the holder each address names. Every resolution lists the members of
 * the organization, and they are read once ({@link membersReadOnce}). Reads only:
 * `find`, and `aggregate` for the number of records.
 *
 * What the list does not cover is part of its answer
 * ({@link RECORD_REACH_NOT_COVERED}), so every reader of it states the same
 * limits.
 */

import {
  isGrantActive,
  isUnitMembershipActive,
  permissionSetAddressKey,
  resolveUserAuthzGrants,
  securityCatalogReaderOf,
  type SecurityCatalogReader,
  type UserAuthzGrants,
} from '@objectstack/core';
import type { RecordDepth } from '@objectstack/spec/contracts';
import { isOwnerAnchorUnprovable } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import { clampPermissionSetsToAgentCeiling } from './agent-ceiling-clamp.js';
import { describeOwd } from './explain-engine.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { DEPTH_READING_WRITES, depthByPost, holdingsAt, recordDepthOver, type HeldPost, type PermissionSetHolding } from './record-depth.js';
import { correctDates, ownerRepairs, readOwnersOutsideDates, type Membership, type Reached, type RecordReachOwner } from './record-reach-owners.js';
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
  readonly depth: Exclude<RecordDepth['scope'], 'own'>;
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
 *  - `assign_in_second_unit`: assign the same position in the other unit too;
 *    a version before the upgrade takes a second position with the same sets;
 *  - `replace_direct_grant`: a direct grant has no unit, a position does;
 *  - `review_standing_set`: the set comes from the `everyone` baseline or a
 *    membership role, which have no unit to give;
 *  - `grant_write_with_depth`: a write depth counts beside a write grant of the
 *    same post, a direct one or the `everyone` baseline's, add that grant;
 *  - `keep_own_records`: the deployment had no hierarchy resolver, so a declared
 *    depth begins to apply: set it to `own` if the person is not to gain by it;
 *  - `review_reports_depth`: a post brings `own_and_reports`, take it off if the
 *    person is not to reach the people below them;
 *  - `correct_membership_dates`: a membership is outside its dates, correct or
 *    clear them if the person belongs to the unit today;
 *  - `switch_unit_on`: a unit is switched off, switch it on or move the person;
 *  - `hand_over_records`: a person's records follow the person, give them to
 *    somebody who is in the unit;
 *  - `move_person`: a person is in no unit today, give them the one they are in.
 */
export interface RecordReachRepair {
  readonly kind: 'give_assignment_its_unit' | 'anchor_at_common_parent' | 'assign_in_second_unit' | 'replace_direct_grant'
    | 'review_standing_set' | 'grant_write_with_depth' | 'review_reports_depth' | 'keep_own_records'
    | 'correct_membership_dates' | 'switch_unit_on' | 'hand_over_records' | 'move_person';
  readonly position?: string;
  readonly permissionSet?: string;
  readonly unit?: RecordReachUnit;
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

/** A person as the list names them. */
export interface RecordReachUser {
  readonly userId: string;
  readonly name?: string;
  readonly email?: string;
}

/** Who a line of the list is about. */
export interface RecordReachWho extends RecordReachUser {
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
  /** The units the person is in by a membership that counts: the depth applies in each. */
  readonly memberOf: readonly RecordReachUnit[];
  readonly depths: ReadonlyArray<{ readonly access: 'read' | 'write'; readonly depth: UnitDepth; readonly objects: readonly string[] }>;
}

/** A person whose posts bring different depths on one object in different units. It only informs. */
export interface RecordReachMixedDepths extends RecordReachWho {
  readonly depths: ReadonlyArray<{
    readonly access: 'read' | 'write';
    readonly objects: readonly string[];
    readonly posts: ReadonlyArray<{ readonly position: string; readonly unit: RecordReachUnit; readonly depth: RecordDepth['scope'] }>;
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
  /** How many memberships are outside their dates, whether or not the person owns a record. */
  readonly membershipsOutsideDates: number;
  /** The ones of them whose person owns records. */
  readonly owners: readonly RecordReachOwner[];
  /** The objects whose records could not be counted: a person who owns records only there is not in {@link owners}. */
  readonly uncountedObjects: readonly string[];
  readonly notCovered: readonly string[];
}

export interface RecordReachInput {
  /** The data engine, with its security catalog reader bound (`bindSecurityCatalogReader`). */
  readonly ql: any;
  readonly metadata?: unknown;
  /** Clock injection for validity windows (tests). */
  readonly nowMs?: number;
  /** Whether the database has no table for this object: its records are then none, and it is not asked. */
  readonly tableAbsent?: (object: string) => boolean;
  /**
   * What the version before the upgrade made of a unit or manager-chain depth:
   * `depths` (the default) = it applied them, through a hierarchy resolver;
   * `own_records` = it had no resolver, so each left the person at their own
   * records. An organization-wide depth never needed one.
   */
  readonly before?: RecordReachBefore;
}

export type RecordReachBefore = 'depths' | 'own_records';

/** The answer about a database that holds no assignment, membership or unit. */
export const EMPTY_RECORD_REACH_REPORT = (): RecordReachReport => ({
  checked: 0, gaining: 0, losing: 0, people: [], unitlessAssignments: [], mixedDepths: [],
  membershipsOutsideDates: 0, owners: [], uncountedObjects: [], notCovered: RECORD_REACH_NOT_COVERED,
});

/** What the list does not say, stated with it. */
export const RECORD_REACH_NOT_COVERED: readonly string[] = [
  'It compares units, the manager chain and the whole organization, not records: a unit with no other member, or whose members own no record, reaches nothing more, and a record reached one way may be reached another way too.',
  'It reads dates as of now: an assignment that has ended or has not started is not counted, and a membership that ends later is not listed. Run it again before a date that matters.',
  'The people who own records are listed for a membership that is still there, outside its dates. A membership that was removed left no row to list.',
  'The number of records is counted on every object a record depth decides on, for the owner of the record: for a person in several organizations it includes the others. Whoever reaches such a record through a share, a sharing rule or the manager chain keeps it.',
  'It takes the platform\'s own hierarchy resolver, or another that counts a membership within its dates, gives the people of a unit that is switched off nothing from it, and applies the legs it is handed. With one that does not apply the legs, the reach changes only for a person who holds a write depth that no write grant of the same post, of a direct grant or of the defaults every member holds stands beside.',
  'Record shares, sharing rules, row-level rules and queues are not compared: they do not depend on a post.',
  'A membership outside its dates does not count either for a sharing rule, a queue or an approval step that names the unit or one above it, or for whom a delegated administrator may give a position or a permission set. The list counts these memberships and does not name who loses what by it: look at the memberships that have ended or not begun, and correct a date that is wrong before the upgrade.',
  'An object whose access follows its parent record is not listed: its parent is.',
  'A person\'s own requests are compared. An agent or a connected app acting for them reaches at most what they do.',
  'A request made with no active organization is not compared by itself. On a deployment with one organization the people are compared under that organization; on any other an assignment applies in its own organization.',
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

/**
 * `ql` for a run of resolutions, with the members of an organization read once.
 * Every resolution lists them for a value this list does not read
 * (`org_user_ids`), in pages; the same question gets the first answer. Every
 * other read, a person's own memberships among them, goes to `ql` each time.
 * What is bound to the engine is found through its registry, which this view
 * of it shares.
 */
function membersReadOnce(ql: any): any {
  const asked = new Map<string, Promise<unknown>>();
  const find = (object: string, query: { where?: Row } | undefined, ...rest: unknown[]): Promise<unknown> => {
    const { where } = query ?? {};
    if (object !== 'sys_member' || where?.organization_id === undefined || where.user_id !== undefined) return ql.find(object, query, ...rest);
    const question = JSON.stringify(query);
    const answer = asked.get(question) ?? ql.find(object, query, ...rest);
    asked.set(question, answer);
    return answer;
  };
  return Object.create(ql, { find: { value: find } });
}

/** The unit tree, asked one organization at a time: a unit of another one is never reached. */
class Units {
  private readonly rows = new Map<string, { name: string; on: boolean; organizationId?: string }>();
  private readonly children = new Map<string, string[]>();
  private readonly parent = new Map<string, string>();

  constructor(rows: readonly Row[]) {
    for (const row of rows) {
      const id = String(row.id);
      this.rows.set(id, { name: text(row.name) ?? id, on: row.active !== false, ...(text(row.organization_id) ? { organizationId: String(row.organization_id) } : {}) });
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

  has(id: string): boolean {
    return this.rows.has(id);
  }

  /** Is the unit switched on? A unit with no value is. */
  isOn(id: string): boolean {
    return this.rows.get(id)?.on !== false;
  }

  organizationOf(id: string): string | null {
    return this.rows.get(id)?.organizationId ?? null;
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

const isoOf = (value: unknown): string | null => {
  const at = value === null || value === undefined || value === '' ? Number.NaN : new Date(value as string | number | Date).getTime();
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};

/** Every membership of a unit there is, by person. */
async function readMemberships(ql: any, units: Units, nowMs: number): Promise<Map<string, Membership[]>> {
  const byPerson = new Map<string, Membership[]>();
  for (const row of await readAll(ql, 'sys_business_unit_member', ['user_id', 'business_unit_id', 'effective_from', 'effective_to'])) {
    const [userId, unit] = [text(row.user_id), text(row.business_unit_id)];
    if (!userId || !unit || !units.has(unit)) continue;
    const begun = isUnitMembershipActive({ effective_from: row.effective_from }, nowMs);
    const dates = isUnitMembershipActive(row, nowMs) ? 'current' : begun ? 'ended' : 'not_begun';
    byPerson.set(userId, [...(byPerson.get(userId) ?? []), { userId, unit, dates, from: isoOf(row.effective_from), to: isoOf(row.effective_to) }]);
  }
  return byPerson;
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
const isNothing = (reach: RecordReach): boolean => !reach.organizationWide && !reach.reports && reach.units.length === 0;
const samePost = (a: HeldPost, b: HeldPost): boolean => a.position === b.position && a.unit === b.unit;

/** One (object, access) a combination of rows holds a depth on: the two depths compared. */
interface DepthPair {
  readonly object: string;
  readonly isPrivate: boolean;
  readonly access: 'read' | 'write';
  readonly before: RecordDepth['scope'];
  readonly after: RecordDepth;
}

/** What `held` reaches by depth, per object and access; the objects a depth decides nothing on are left out. */
function depthsOf(evaluator: PermissionEvaluator, schemas: readonly any[], { holdings, external }: Held, ran: RecordReachBefore): DepthPair[] {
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
      const widest = evaluator.getEffectiveScope(access, object, sets, { isPrivate });
      if (widest === 'own') continue;
      const before = widest === 'org' || ran === 'depths' ? widest : 'own';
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
  readonly memberships: ReadonlyMap<string, readonly Membership[]>;
  /** The people somebody reports to. */
  readonly managers: ReadonlySet<string>;
}

/** The rows a depth is resolved over: each there is, or the ones that count (module doc). */
type Rows = 'each' | 'counting';

/** The units the person is in by a membership. */
const memberUnits = ({ units, memberships }: Ground, userId: string, rows: Rows): string[] =>
  (memberships.get(userId) ?? []).flatMap(({ unit, dates }) => (rows === 'each' || (dates === 'current' && units.isOn(unit)) ? [unit] : []));

/**
 * The reach of a depth for `person` over `rows`. A depth without legs is
 * resolved as the resolver contract states for a call without `depthLegs`
 * (`HierarchyScopeContext.depthLegs`, `@objectstack/spec/contracts`).
 */
function reachedBy(ground: Ground, person: Person, { scope, legs }: RecordDepth, rows: Rows): Reached {
  const units = new Set<string>();
  if (scope === 'org' || scope === 'own') return { organizationWide: scope === 'org', reports: false, units };
  const anchors = person.assignments.flatMap((row) => (row.unit === null ? [] : [row.unit]));
  const parts: ReadonlyArray<{ scope: 'own_and_reports' } | { scope: UnitDepth; units: readonly string[] | null }> =
    legs ?? [scope === 'own_and_reports' ? { scope } : { scope, units: anchors.length > 0 ? anchors : null }];
  let reports = false;
  for (const part of parts) {
    if (part.scope === 'own_and_reports') {
      reports = true;
      continue;
    }
    const seeds = part.units?.filter((id) => rows === 'each' || ground.units.isOn(id)) ?? memberUnits(ground, person.userId, rows);
    for (const id of ground.units.expand(part.scope, seeds, person.organizationId)) units.add(id);
  }
  return { organizationWide: false, reports, units };
}

/** The same, as the list states it: the manager chain counts for a person somebody reports to. */
function reachOf(ground: Ground, person: Person, depth: RecordDepth, rows: Rows): RecordReach {
  const { organizationWide, reports, units } = reachedBy(ground, person, depth, rows);
  return { organizationWide, reports: reports && ground.managers.has(person.userId), units: ground.units.named(units) };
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
function repairsFor(units: Units, before: RecordDepth['scope'], sources: readonly RecordReachSource[], lost: RecordReach | null, gained: RecordReach | null): RecordReachRepair[] {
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
    if (before === 'own' && gained && depth !== 'org') {
      add({ kind: 'keep_own_records', ...held, text: `The depth '${depth}' of permission set '${permissionSet}' had no effect before the upgrade and has one after it. If the people who hold the set are to keep to their own records here, set that depth to 'own' before the upgrade.` });
    }
    if (depth === 'own_and_reports') {
      if (gained?.reports && before !== 'own') {
        add({ kind: 'review_reports_depth', ...held, text: `${broughtBy(source)} brings the depth 'own_and_reports': the person reaches the records of everyone below them on the manager chain. Take that depth off if they are not to.` });
      }
      continue;
    }
    if (depth === 'org') continue;
    // Only a holding of the depth `reachBefore` was read from restores a unit lost from it.
    const restores = tops.length > 0 && depth === before;
    const moves = restores || (gained !== null && gained.units.length > 0);
    if (heldBy === 'assignment' && unit !== null) {
      if (!restores) continue;
      const parent = depth === 'unit_and_below' ? units.commonParent([unit.id, ...tops.map((top) => top.id)]) : undefined;
      if (parent) {
        add({ kind: 'anchor_at_common_parent', position: position!, text: `If the person is to reach ${listed(tops)} through position '${position}' too, anchor that assignment at '${parent.name}', above both: its depth then applies in every unit below it.` });
      }
      add({ kind: 'assign_in_second_unit', position: position!, text: `${parent ? 'Or, for those units alone, assign' : `If the person is to reach ${listed(tops)} too, assign`} position '${position}' there as well. A version before this one refuses the same position in a second unit: to prepare before the upgrade, assign a second position there that carries the same permission sets.` });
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

/** What to do about the units a depth does not reach because a membership or a unit does not count. */
function rowRepairsFor(ground: Ground, person: Person, { legs = [] }: RecordDepth, taken: ReadonlySet<string>): RecordReachRepair[] {
  const { units, memberships } = ground;
  const repairs = new Map<string, RecordReachRepair>();
  const own = (memberships.get(person.userId) ?? []).filter(({ unit }) => units.within(unit, person.organizationId));
  for (const leg of legs) {
    if (leg.scope === 'own_and_reports') continue;
    const gives = (id: string): boolean => [...units.expand(leg.scope, [id], person.organizationId)].some((unit) => taken.has(unit));
    for (const membership of leg.units === null ? own : []) {
      if (membership.dates === 'current' || !gives(membership.unit)) continue;
      const repair = correctDates(units.named([membership.unit])[0]!, membership);
      repairs.set(repair.text, repair);
    }
    for (const id of leg.units ?? own.map(({ unit }) => unit)) {
      if (units.isOn(id) || !gives(id)) continue;
      const unit = units.named([id])[0]!;
      const held = leg.units === null ? 'the membership' : 'the assignment';
      const text = `Business unit '${unit.name}' is switched off and gives its own people nothing. Switch it on, or move ${held} to a unit that is on.`;
      repairs.set(text, { kind: 'switch_unit_on', unit, text });
    }
  }
  return [...repairs.values()];
}

/** The changes of one person, each with every object it is the same on. */
function changesOf(ground: Ground, pairs: readonly DepthPair[], person: Person, held: readonly Holding[]): RecordReachChange[] {
  const grouped = new Map<string, RecordReachChange & { objects: string[] }>();
  for (const pair of pairs) {
    const reachBefore = reachOf(ground, person, { scope: pair.before }, 'each');
    const reachAfter = reachOf(ground, person, pair.after, 'counting');
    const gained = beyond(reachAfter, reachBefore);
    const lost = beyond(reachBefore, reachAfter);
    if (!gained && !lost) continue;
    const sources = sourcesOf(ground, pair, held, person);
    // What the posts take away, apart from what a row that does not count does: each has its own repair.
    const byPost = reachOf(ground, person, pair.after, 'each');
    const kept = new Set(reachAfter.units.map((unit) => unit.id));
    const taken = new Set(byPost.units.flatMap(({ id }) => (kept.has(id) ? [] : [id])));
    const repairs = [
      ...repairsFor(ground.units, pair.before, sources, beyond(reachBefore, byPost), gained),
      ...(lost ? rowRepairsFor(ground, person, pair.after, taken) : []),
    ];
    const change = { access: pair.access, reachBefore, reachAfter, gained, lost, sources, repairs };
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
  const grouped = new Map<string, { access: 'read' | 'write'; objects: string[]; posts: Array<{ position: string; unit: RecordReachUnit; depth: RecordDepth['scope'] }> }>();
  for (const { access, object, isPrivate, after } of pairs) {
    if (after.scope === 'org') continue;
    const posts = depthByPost(evaluator, access, object, held, { isPrivate }).flatMap(({ position, unit, sets, depth }) => {
      // A post whose sets do not name the object has no depth there: the evaluator answers `org`, and none is declared.
      const named = evaluator.getEffectiveScope(access, object, sets, { isPrivate }) !== 'org' || evaluator.getDeclaredScope(access, object, sets, { isPrivate }) !== undefined;
      const applies = unit !== null && (units.isOn(unit) || (depth !== 'unit' && depth !== 'unit_and_below'));
      return position !== null && unit !== null && named && applies ? [{ position, unit: units.named([unit])[0]!, depth }] : [];
    });
    if (!posts.some((a) => posts.some((b) => a.unit.id !== b.unit.id && a.depth !== b.depth))) continue;
    const key = JSON.stringify([access, posts]);
    const same = grouped.get(key);
    if (same) same.objects.push(object);
    else grouped.set(key, { access, objects: [object], posts });
  }
  return [...grouped.values()].map((mixed) => ({ ...mixed, objects: mixed.objects.sort() }));
}

/**
 * Everyone who holds something in an organization, with the combination of rows they hold.
 *
 * An assignment, a grant and a membership apply in their own organization, so a
 * row that names none belongs to nobody the list can name. A database from
 * before the organization columns were filled has such rows, and they begin to
 * apply once it is upgraded: the list refuses there rather than leaving those
 * people out.
 */
async function readPeople(ql: any, nowMs: number): Promise<Person[]> {
  const window = ['user_id', 'organization_id', 'valid_from', 'valid_until'];
  const unplaced = new Map<string, number>(); // object → its rows without an organization
  const valid = async (object: string, fields: string[]): Promise<Row[]> => {
    const rows = (await readAll(ql, object, [...window, ...fields])).filter((row) => isGrantActive(row as never, nowMs) && text(row.user_id));
    const placed = rows.filter((row) => text(row.organization_id));
    if (placed.length < rows.length) unplaced.set(object, rows.length - placed.length);
    return placed;
  };
  const people = new Map<string, Person & { rows: string[] }>();
  const personOf = (row: Row): Person & { rows: string[] } => {
    const [organizationId, userId] = [String(row.organization_id), String(row.user_id)];
    const key = JSON.stringify([organizationId, userId]);
    const person = people.get(key) ?? { userId, organizationId, assignments: [], signature: '', rows: [] };
    people.set(key, person);
    return person;
  };
  for (const row of await valid('sys_user_position', ['position', 'business_unit_id'])) {
    if (!text(row.position)) continue;
    const assignment = { position: String(row.position), unit: text(row.business_unit_id) ?? null };
    const person = personOf(row);
    person.assignments.push(assignment);
    person.rows.push(JSON.stringify(['assignment', assignment.position, assignment.unit]));
  }
  for (const row of await valid('sys_member', ['role'])) {
    personOf(row).rows.push(JSON.stringify(['member', row.role ?? null]));
  }
  for (const row of await valid('sys_user_permission_set', ['permission_set', 'permission_set_package'])) {
    personOf(row).rows.push(JSON.stringify(['grant', row.permission_set ?? null, row.permission_set_package ?? null]));
  }
  if (unplaced.size > 0) {
    throw new Error(
      `The list cannot be made: ${[...unplaced].map(([object, rows]) => `${rows} row(s) of ${object}`).join(', ')} name no organization, `
        + 'so the people who hold them would be missing from it. Run `os migrate organization-ownership` first, correct or remove '
        + 'the rows it cannot place, and make the list again.',
    );
  }
  // An agent account holds less than a person with the same rows. A database
  // from before the column cannot be asked: each person is then their own combination.
  const agents = await readAll(ql, 'sys_user', [], { principal_kind: 'agent' })
    .then((rows) => new Set(rows.map((row) => String(row.id))), () => null);
  return [...people.values()].map(({ rows, ...person }) => ({
    ...person,
    signature: JSON.stringify([
      person.organizationId, agents ? agents.has(person.userId) : person.userId, [...rows].sort(),
    ]),
  }));
}

/** What a person holds, with the depths it gives on every object a depth decides on. */
type Resolved = Held & { readonly pairs: readonly DepthPair[]; readonly mixed: RecordReachMixedDepths['depths'] };

/** The objects a record depth decides on for a member, or for somebody who holds one there. */
function ownedObjects(schemas: readonly any[], held: Iterable<Resolved>): string[] {
  const reached = new Set([...held].flatMap(({ pairs }) => pairs.map(({ object }) => object)));
  return schemas.filter((schema) => {
    const { read, write } = depthDecides(schema, false);
    // A federated object without an owner column holds nobody's records.
    return text(schema?.name) !== undefined && (read || write || reached.has(schema.name)) && !isOwnerAnchorUnprovable(schema);
  }).map((schema) => String(schema.name)).sort();
}

/** The pre-upgrade list (module doc). Reads only; a read that fails throws, but for a count ({@link RecordReachReport.uncountedObjects}). */
export async function buildRecordReachReport(input: RecordReachInput): Promise<RecordReachReport> {
  const { ql, metadata } = input;
  const nowMs = input.nowMs ?? Date.now();
  const catalog = securityCatalogReaderOf(ql);
  if (!catalog) throw new Error('No security catalog is bound to this data engine, so the permission sets people hold cannot be read.');

  const people = await readPeople(ql, nowMs);
  const defaults = await acceptedDefaultSets(catalog, ql, metadata);
  const evaluator = new PermissionEvaluator();
  const schemas: any[] = typeof ql.registry?.getAllObjects === 'function' ? ql.registry.getAllObjects() : [];
  const units = new Units(await readAll(ql, 'sys_business_unit', ['name', 'parent_business_unit_id', 'organization_id', 'active']));
  const memberships = await readMemberships(ql, units, nowMs);

  const resolver = membersReadOnce(ql);
  const resolve = async ({ userId, organizationId }: Person): Promise<Resolved & { readonly derived: boolean }> => {
    const grants = await resolveUserAuthzGrants(resolver, userId, { tenantId: organizationId, nowMs, withPermissionOrigins: true });
    const held: Held = { holdings: await holdingsOf(catalog, grants, defaults), external: grants.audience === 'external' };
    // A configured administrator holds more than their rows say.
    const derived = Object.values(grants.permissionOrigins ?? {}).some((origins) => origins.some((origin) => origin.kind === 'derived'));
    const pairs = depthsOf(evaluator, schemas, held, input.before ?? 'depths');
    return { ...held, pairs, mixed: mixedDepthsOf(evaluator, units, pairs, held.holdings), derived };
  };

  // Who can change, or holds an assignment without a unit: one resolution per combination of rows.
  const byCombination = new Map<string, Resolved>();
  const heldBy = new Map<Person, Resolved>();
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
    heldBy.set(person, held);
    const anchored = person.assignments.some((row) => row.unit !== null);
    // A membership outside its dates, or a unit that is switched off, by either.
    const rowsDiffer = (memberships.get(person.userId) ?? []).some(({ unit, dates }) => dates !== 'current' || !units.isOn(unit))
      || person.assignments.some(({ unit }) => unit !== null && !units.isOn(unit));
    if (held.pairs.some((pair) => canDiffer(pair, anchored) || (rowsDiffer && pair.after.legs !== undefined))) candidates.push(person);
    if (person.assignments.some((row) => row.unit === null)) unitless.push(person);
    if (held.mixed.length > 0) mixed.push({ person, depths: held.mixed });
  }

  const managers = new Set((await readBy(ql, 'sys_user', 'manager_id', [...new Set(candidates.map((person) => person.userId))], ['manager_id']))
    .map((row) => String(row.manager_id)));
  const ground: Ground = { evaluator, units, memberships, managers };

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
    const memberOf = units.named(memberUnits(ground, person.userId, 'counting').filter((unit) => units.within(unit, person.organizationId)));
    if (memberOf.length < 2) continue;
    const { pairs, holdings } = await resolve(person);
    for (const { position, unit } of person.assignments) {
      const depths = unit === null ? unitDepthsOf(ground, pairs, holdings, position) : [];
      if (depths.length > 0) loose.push({ person, position, memberOf, depths });
    }
  }

  const { owners, uncounted } = await readOwnersOutsideDates({
    ql, memberships, objects: ownedObjects(schemas, heldBy.values()), tableAbsent: input.tableAbsent ?? (() => false),
    people: [...heldBy].map(([person, { pairs }]) => ({
      userId: person.userId,
      depths: pairs.map(({ object, access, before, after }) => ({ object, access, key: JSON.stringify([before, after]), reach: () => ({
        before: reachedBy(ground, person, { scope: before }, 'each'), after: reachedBy(ground, person, after, 'counting'),
      }) })),
    })),
    managersOf: async (userIds) => new Map((await readBy(ql, 'sys_user', 'id', userIds, ['manager_id'])).map((row) => [String(row.id), text(row.manager_id)])),
  });

  const named = [...changed, ...loose, ...mixed].map(({ person }) => person);
  const userIds = new Set([...named.map((p) => p.userId), ...owners.flatMap(({ membership, lostTo }) => [membership.userId, ...lostTo.keys()])]);
  const users = new Map((await readBy(ql, 'sys_user', 'id', [...userIds], ['name', 'email'])).map((row) => [String(row.id), row]));
  const organizationIds = new Set([...named.map((p) => p.organizationId), ...owners.flatMap(({ membership }) => units.organizationOf(membership.unit) ?? [])]);
  const organizations = new Map((await readBy(ql, 'sys_organization', 'id', [...organizationIds], ['name'])).map((row) => [String(row.id), text(row.name)]));
  const userOf = (userId: string): RecordReachUser => {
    const name = text(users.get(userId)?.name);
    const email = text(users.get(userId)?.email);
    return { userId, ...(name ? { name } : {}), ...(email ? { email } : {}) };
  };
  const whoIs = ({ userId, organizationId }: Person): RecordReachWho =>
    ({ ...userOf(userId), organizationId, organization: organizations.get(organizationId) ?? organizationId });
  const label = (who: RecordReachUser): string => who.name ?? who.email ?? who.userId;
  type Named = RecordReachUser & { readonly organization?: string | null };
  const byName = (a: Named, b: Named): number =>
    (a.organization ?? '').localeCompare(b.organization ?? '') || label(a).localeCompare(label(b)) || a.userId.localeCompare(b.userId);
  const gains = (person: RecordReachPerson): boolean => person.changes.some((change) => change.gained !== null);
  const list = changed.map(({ person, changes }): RecordReachPerson => ({ ...whoIs(person), changes }))
    .sort((a, b) => Number(gains(b)) - Number(gains(a)) || byName(a, b));
  const ownerList = owners.map(({ membership, records, lostTo }): RecordReachOwner => {
    const unit = units.named([membership.unit])[0]!;
    const organizationId = units.organizationOf(unit.id);
    const inUnits = units.named(new Set((memberships.get(membership.userId) ?? []).filter(({ dates }) => dates === 'current').map((row) => row.unit)));
    return {
      ...userOf(membership.userId),
      organizationId, organization: organizationId === null ? null : organizations.get(organizationId) ?? organizationId,
      unit, membership: membership.dates === 'ended' ? 'ended' : 'not_begun', effectiveFrom: membership.from, effectiveTo: membership.to, inUnits,
      records: [...records.values()].reduce((sum, count) => sum + count, 0),
      recordsByObject: [...records].map(([object, count]) => ({ object, records: count })),
      noLongerReachedBy: [...lostTo].map(([userId, { read, write }]) => ({ ...userOf(userId), read: [...read].sort(), write: [...write].sort() })).sort(byName),
      repairs: ownerRepairs(unit, membership, inUnits),
    };
  }).sort((a, b) => byName(a, b) || a.unit.name.localeCompare(b.unit.name) || a.unit.id.localeCompare(b.unit.id));
  return {
    checked: people.length,
    gaining: list.filter(gains).length,
    losing: list.filter((person) => person.changes.some((change) => change.lost !== null)).length,
    people: list,
    unitlessAssignments: loose.map(({ person, ...assignment }) => ({ ...whoIs(person), ...assignment }))
      .sort((a, b) => byName(a, b) || a.position.localeCompare(b.position)),
    mixedDepths: mixed.map(({ person, depths }) => ({ ...whoIs(person), depths })).sort(byName),
    membershipsOutsideDates: [...memberships.values()].flat().filter(({ dates }) => dates !== 'current').length,
    owners: ownerList,
    uncountedObjects: uncounted,
    notCovered: RECORD_REACH_NOT_COVERED,
  };
}
