// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0090 Addendum] The pre-upgrade list: whose reach changes
 * under the rule `record-depth.ts` states (a post's record depth applies in
 * the unit the post is anchored to; a post without a unit applies in the
 * person's own units).
 *
 * For each person, organization, object and read/write it compares two sets of
 * business units:
 *
 *  - reach BEFORE: the widest depth over ONE set of units — every unit the
 *    person's valid assignments name or, when none names one, the units the
 *    person is a member of;
 *  - reach AFTER: each depth over the units it is held at, as
 *    {@link recordDepthOver} answers it. The rule is not restated here.
 *
 * Both are expanded the same way (`unit` is the unit, `unit_and_below` its
 * subtree), and a person is listed when they differ, in either direction. A
 * person none of whose valid assignments names a unit has the same reach on
 * both sides, so only the holders of an anchored assignment are resolved.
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
import type { EffectivePermissionSetOrigin } from '@objectstack/spec/contracts';
import type { PermissionSet } from '@objectstack/spec/security';
import { clampPermissionSetsToAgentCeiling } from './agent-ceiling-clamp.js';
import { describeOwd } from './explain-engine.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { holdingsAt, recordDepthOver, type PermissionSetHolding } from './record-depth.js';
import { readAcceptedEveryoneSets } from './suggested-audience-bindings.js';

/** A business unit as the list names it: `name` is its id where the unit row carries none. */
export interface RecordReachUnit {
  readonly id: string;
  readonly name: string;
}

type UnitDepth = 'unit' | 'unit_and_below';

/** One way a depth in play reaches the person. */
export interface RecordReachSource {
  readonly permissionSet: string;
  readonly depth: UnitDepth;
  /** `standing` = the `everyone` baseline or a membership role: held by no assignment and no grant row. */
  readonly heldBy: 'assignment' | 'direct_grant' | 'standing';
  /** The assigned position, or the membership role's. */
  readonly position?: string;
  /** The assignment's unit; `null` for a holding without one. */
  readonly unit: RecordReachUnit | null;
}

/**
 * What an administrator can do about a change:
 *  - `give_assignment_its_unit`: an assignment names no unit, name it;
 *  - `assign_position_in_unit`: assign the same position in the other unit;
 *  - `replace_direct_grant`: a direct grant has no unit, a position does;
 *  - `review_standing_set`: the set comes from the `everyone` baseline or a
 *    membership role, which have no unit to give.
 */
export interface RecordReachRepair {
  readonly kind: 'give_assignment_its_unit' | 'assign_position_in_unit' | 'replace_direct_grant' | 'review_standing_set';
  readonly position?: string;
  readonly permissionSet?: string;
  /** The same, as one sentence. */
  readonly text: string;
}

/** One change of one person's reach, for every object it is the same on. */
export interface RecordReachChange {
  readonly access: 'read' | 'write';
  readonly objects: readonly string[];
  readonly reachBefore: readonly RecordReachUnit[];
  readonly reachAfter: readonly RecordReachUnit[];
  /** In `reachAfter` and not in `reachBefore`. */
  readonly gained: readonly RecordReachUnit[];
  /** In `reachBefore` and not in `reachAfter`. */
  readonly lost: readonly RecordReachUnit[];
  readonly sources: readonly RecordReachSource[];
  readonly repairs: readonly RecordReachRepair[];
}

/** One person, in one organization, whose reach changes. */
export interface RecordReachPerson {
  readonly userId: string;
  readonly name?: string;
  readonly email?: string;
  readonly organizationId: string;
  readonly organization: string;
  readonly changes: readonly RecordReachChange[];
}

export interface RecordReachReport {
  /** How many (person, organization) pairs hold a valid assignment that names a unit. */
  readonly checked: number;
  readonly people: readonly RecordReachPerson[];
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
  'It compares business units, not records: a unit with no other member, or whose members own no record, reaches nothing more.',
  'It reads validity windows as of now: an assignment that has ended or has not started is not counted.',
  'It takes a hierarchy resolver that applies the units it is handed. With one that does not, the reach stays the reach before.',
  'Record shares, sharing rules, row-level rules, queues and own-and-reports are not compared: they do not depend on the unit of a post.',
  'An object whose access follows its parent record is not listed: its parent is.',
  'A person\'s own requests are compared. An agent or a connected app acting for them reaches at most what they do.',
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

  private within(id: string, organizationId: string): boolean {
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
  readonly origins: readonly EffectivePermissionSetOrigin[];
}

interface Person {
  readonly userId: string;
  readonly organizationId: string;
  readonly assignments: ReadonlyArray<{ position: string; unit: string | null }>;
  readonly memberUnits: readonly string[];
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
  const held: Holding[] = holdingsAt(sets, grants.permissionSetAddresses)
    .map((holding) => ({ ...holding, origins: grants.permissionOrigins?.[holding.set.name] ?? [] }));
  if (grants.positions.includes('everyone')) {
    const known = new Set(sets.map(addressOf));
    for (const set of defaults) {
      if (!known.has(addressOf(set))) held.push({ set, units: [null], origins: [{ kind: 'default' }] });
    }
  }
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

/** The ways `held` bring a unit depth on `object`. */
function sourcesOf(evaluator: PermissionEvaluator, access: 'read' | 'write', object: string, held: readonly Holding[], person: Person, units: Units, isPrivate: boolean): RecordReachSource[] {
  const sources: RecordReachSource[] = [];
  for (const { set, origins } of held) {
    const depth = evaluator.getDeclaredScope(access, object, [set], { isPrivate });
    if (depth !== 'unit' && depth !== 'unit_and_below') continue;
    const via = (heldBy: RecordReachSource['heldBy'], unit: string | null, position?: string): void => {
      sources.push({ permissionSet: set.name, depth, heldBy, ...(position ? { position } : {}), unit: unit === null ? null : units.named([unit])[0]! });
    };
    for (const origin of origins) {
      if (origin.kind === 'direct') via('direct_grant', null);
      else if (origin.kind !== 'position') via('standing', null);
      else {
        const rows = person.assignments.filter((row) => row.position === origin.position);
        if (rows.length === 0) via('standing', null, origin.position);
        for (const row of rows) via('assignment', row.unit, origin.position);
      }
    }
  }
  return sources;
}

/** What to do about the units `lost` and the ones gained, from the holdings that decide them. */
function repairsFor(widest: UnitDepth, sources: readonly RecordReachSource[], lost: readonly RecordReachUnit[], gains: boolean): RecordReachRepair[] {
  const repairs = new Map<string, RecordReachRepair>();
  const add = (repair: RecordReachRepair): void => { repairs.set(repair.text, repair); };
  const keep = lost.length > 0 ? ` To keep the reach in ${listed(lost)}, that is the unit to name.` : '';
  for (const { depth, heldBy, position, permissionSet, unit } of sources) {
    // Only a holding of the widest depth restores a unit that depth reached.
    const restores = lost.length > 0 && depth === widest;
    if (heldBy === 'assignment' && unit === null) {
      if (restores || gains) {
        add({ kind: 'give_assignment_its_unit', position: position!, text: `Give the assignment of position '${position}' its business unit: its depth then applies there.${restores ? keep : ''}` });
      }
    } else if (heldBy === 'assignment') {
      if (restores) add({ kind: 'assign_position_in_unit', position: position!, text: `Assign position '${position}' in ${listed(lost)} as well, if the person is to reach it.` });
    } else if (heldBy === 'direct_grant') {
      if (restores || gains) {
        add({ kind: 'replace_direct_grant', permissionSet, text: `Replace the direct grant of permission set '${permissionSet}' with a position that carries it, assigned in the unit it is for.${restores ? keep : ''}` });
      }
    } else if (restores || gains) {
      add({ kind: 'review_standing_set', permissionSet, text: `Permission set '${permissionSet}' comes from ${position ? `the membership role '${position}'` : 'the defaults every member holds'}, which has no unit: its depth applies in the person's own units. For another unit, assign a position that carries it there.` });
    }
  }
  return [...repairs.values()];
}

/** The list for one person, or `undefined` when nothing changes. */
function changesOf(evaluator: PermissionEvaluator, schemas: readonly any[], person: Person, held: readonly Holding[], external: boolean, units: Units): RecordReachChange[] {
  const { organizationId, assignments, memberUnits } = person;
  const anchors = assignments.flatMap((row) => (row.unit === null ? [] : [row.unit]));
  const sets = held.map((holding) => holding.set);
  const grouped = new Map<string, RecordReachChange & { objects: string[] }>();
  for (const schema of schemas) {
    const object = text(schema?.name);
    if (!object) continue;
    const decides = depthDecides(schema, external);
    const isPrivate = schema?.access?.default === 'private';
    for (const access of ['read', 'write'] as const) {
      if (!decides[access]) continue;
      const allowed = (access === 'read' ? ['find'] : ['update', 'delete'])
        .some((operation) => evaluator.checkObjectPermission(operation, object, sets, { isPrivate }));
      if (!allowed) continue;
      const depth = recordDepthOver(evaluator, access, object, held, { isPrivate });
      if (!depth.legs) continue;
      const widest = depth.scope as UnitDepth;
      const before = units.expand(widest, anchors.length > 0 ? anchors : memberUnits, organizationId);
      const after = new Set<string>();
      for (const leg of depth.legs) for (const id of units.expand(leg.scope, leg.units ?? memberUnits, organizationId)) after.add(id);
      const gained = new Set([...after].filter((id) => !before.has(id)));
      const lost = new Set([...before].filter((id) => !after.has(id)));
      if (gained.size === 0 && lost.size === 0) continue;
      const sources = sourcesOf(evaluator, access, object, held, person, units, isPrivate);
      const change = {
        access,
        reachBefore: units.named(before),
        reachAfter: units.named(after),
        gained: units.named(gained),
        lost: units.named(lost),
        sources,
        repairs: repairsFor(widest, sources, units.tops(lost), gained.size > 0),
      };
      const key = JSON.stringify(change);
      const same = grouped.get(key);
      if (same) same.objects.push(object);
      else grouped.set(key, { ...change, objects: [object] });
    }
  }
  return [...grouped.values()].map((change) => ({ ...change, objects: change.objects.sort() }));
}

/** The pre-upgrade list (module doc). Reads only; a read that fails throws. */
export async function buildRecordReachReport(input: RecordReachInput): Promise<RecordReachReport> {
  const { ql, metadata } = input;
  const nowMs = input.nowMs ?? Date.now();
  const catalog = securityCatalogReaderOf(ql);
  if (!catalog) throw new Error('No security catalog is bound to this data engine, so the permission sets people hold cannot be read.');

  const valid = (await readAll(ql, 'sys_user_position', ['user_id', 'position', 'business_unit_id', 'organization_id', 'valid_from', 'valid_until']))
    .filter((row) => isGrantActive(row as never, nowMs) && text(row.user_id) && text(row.organization_id) && text(row.position));
  const byPerson = new Map<string, Row[]>();
  for (const row of valid) {
    const key = JSON.stringify([row.organization_id, row.user_id]);
    byPerson.set(key, [...(byPerson.get(key) ?? []), row]);
  }
  const candidates = [...byPerson.values()].filter((rows) => rows.some((row) => text(row.business_unit_id)));
  if (candidates.length === 0) return { checked: 0, people: [], notCovered: RECORD_REACH_NOT_COVERED };

  const userIds = [...new Set(candidates.map((rows) => String(rows[0]!.user_id)))];
  const units = new Units(await readAll(ql, 'sys_business_unit', ['name', 'parent_business_unit_id', 'organization_id']));
  const memberUnits = new Map<string, string[]>();
  for (const row of await readBy(ql, 'sys_business_unit_member', 'user_id', userIds, ['user_id', 'business_unit_id'])) {
    const unit = text(row.business_unit_id);
    if (unit) memberUnits.set(String(row.user_id), [...(memberUnits.get(String(row.user_id)) ?? []), unit]);
  }
  const defaults = await acceptedDefaultSets(catalog, ql, metadata);
  const evaluator = new PermissionEvaluator();
  const schemas: any[] = typeof ql.registry?.getAllObjects === 'function' ? ql.registry.getAllObjects() : [];

  const found: Array<Omit<RecordReachPerson, 'organization'>> = [];
  for (const rows of candidates) {
    const userId = String(rows[0]!.user_id);
    const organizationId = String(rows[0]!.organization_id);
    const grants = await resolveUserAuthzGrants(ql, userId, { tenantId: organizationId, nowMs, withPermissionOrigins: true });
    const person: Person = {
      userId, organizationId, memberUnits: memberUnits.get(userId) ?? [],
      assignments: rows.map((row) => ({ position: String(row.position), unit: text(row.business_unit_id) ?? null })),
    };
    const held = await holdingsOf(catalog, grants, defaults);
    const changes = changesOf(evaluator, schemas, person, held, grants.audience === 'external', units);
    if (changes.length > 0) found.push({ userId, organizationId, changes });
  }

  const users = new Map((await readBy(ql, 'sys_user', 'id', found.map((p) => p.userId), ['name', 'email'])).map((row) => [String(row.id), row]));
  const organizations = new Map((await readBy(ql, 'sys_organization', 'id', [...new Set(found.map((p) => p.organizationId))], ['name']))
    .map((row) => [String(row.id), text(row.name)]));
  const people = found.map((person): RecordReachPerson => {
    const name = text(users.get(person.userId)?.name);
    const email = text(users.get(person.userId)?.email);
    return {
      userId: person.userId, ...(name ? { name } : {}), ...(email ? { email } : {}),
      organizationId: person.organizationId, organization: organizations.get(person.organizationId) ?? person.organizationId,
      changes: person.changes,
    };
  });
  const label = (person: RecordReachPerson): string => person.name ?? person.email ?? person.userId;
  people.sort((a, b) => a.organization.localeCompare(b.organization) || label(a).localeCompare(label(b)) || a.userId.localeCompare(b.userId));
  return { checked: candidates.length, people, notCovered: RECORD_REACH_NOT_COVERED };
}
