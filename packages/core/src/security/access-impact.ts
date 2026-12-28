// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] THE IMPACT OF A PROPOSED ACCESS CHANGE — who
 * actually loses or gains what, before the change is saved — and the
 * provenance explain reads for an answer that comes from the organization's
 * own adjustment.
 *
 * ## Why (the union)
 *
 * A person's access is the union of every set they hold: through each held
 * position, through their own grant (a personal exception), through the
 * everyone baseline. Taking a set off a position therefore takes nothing from
 * a holder who still gets it another way, and hiding a field in one set leaves
 * it readable for a holder of a set whose entry says readable. An
 * administrator who reads only the edited definition cannot see that; this
 * answers it per person.
 *
 * ## How — one composition, one position function, one resolution (risk R1)
 *
 * Nothing here composes a set or reads a position's sets on its own:
 *
 *  - a position's sets, before and after, are {@link positionGrantedSets}'
 *    answer; the proposed `position_extension` is handed to that same
 *    function through a catalog view whose `positionAdjustment` answers the
 *    proposal for the one position ({@link proposedPositionGrantedSets});
 *  - a permission set's definition is the catalog's (`resolve`, composed with
 *    the stored adjustment where the catalog composes it); the edited set's
 *    "after" is the adjustment door's derivation (`derivePermissionSetAdjustment`,
 *    then `keepStoredCells` over the stored row), handed in by the caller;
 *  - each person's sets and where each comes from are the resolver's
 *    (`resolveUserAuthzGrants` with `withPermissionOrigins`) and the set
 *    bodies the data plane evaluates (the caller's `resolveSets`, the security
 *    service's `resolvePermissionSetsForContext`).
 *
 * Each person is resolved ONCE, as they are now. The change is a set-level
 * difference worked out once — the sets a position stops or starts
 * distributing, or one set's definition before and after — and applied to
 * that person's sets: a removed set stays when another of its sources
 * remains. Then the person's effective object cells, field cells, apps and
 * feature permissions are folded before and after with the merges the
 * platform serves (`buildEffectiveObjectPermissions`,
 * `buildEffectiveFieldPermissions`, the highest-rank tab merge) and compared.
 *
 * ## What it never does
 *
 * It writes nothing — no metadata row, no history row, no cache entry. The
 * resolution bypasses the grants cache (`withPermissionOrigins` implies it),
 * so it neither reads a stale envelope nor fills one.
 *
 * Row-level rules are not evaluated: the answer names the changed sets that
 * carry some (`rowLevelRules`), and says per person where the rules on an
 * object they read change (`access-impact-record-rules.ts`), never which
 * records they match.
 */

import { AUDIENCE_ANCHOR_POSITIONS, BUILTIN_IDENTITY_NAMES } from '@objectstack/spec/identity';
import { objectPermissionGrants } from '@objectstack/spec/security';
import type {
  AccessImpactAnswerParsed,
  AccessImpactDeltaParsed,
  AccessImpactPersonParsed,
  EffectiveObjectPermission,
  ExplainAdjustment,
} from '@objectstack/spec/security';
import type { PermissionSetCellSummary } from '@objectstack/spec/contracts';
import {
  controlledByParentMasterOf,
  defaultVisibilityReach,
  isCompanySharingModel,
  isCustomSharingModel,
  type CustomSharingModel,
  type DefaultVisibilityReach,
} from '@objectstack/spec/data';
import { installedManifestsOf, pairsOf } from '@objectstack/metadata-core';
import { resolveCompanyCoverages, resolvePostCompanies } from '../post-companies.js';
import { recordsNameACompany } from './company-reach.js';
import {
  positionGrantedSets,
  type PositionAdjustmentRead,
  type PositionGrantedSet,
  type PositionGrantedSets,
} from './position-granted-sets.js';
import { securityCatalogReaderOf, type SecurityCatalogEntry, type SecurityCatalogReader } from './security-catalog.js';
import { describePermissionSetAdjustment } from './permission-set-adjustment.js';
import { describePermissionSetHolders } from './permission-set-adjustment-diff.js';
import {
  catalogEntryAddress,
  permissionSetSwitchedOff,
  readDisabledCatalogNames,
  resolveUserAuthzGrants,
  type UserAuthzGrants,
} from './resolve-authz-context.js';
import { contextOfUserGrants } from './user-security-context.js';
import {
  buildEffectiveFieldPermissions,
  buildEffectiveObjectPermissions,
  holdsSuperuserBypass,
  type EffectiveObjectPermissionsSchemaSource,
} from './effective-object-permissions.js';
import { compareRecordRules, mergeRecordRuleChanges, recordRuleNoticeParams, type RecordRuleComparison } from './access-impact-record-rules.js';

type Definition = Record<string, unknown>;
type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SYSTEM = { isSystem: true } as const;

/** The rows the holder reads ask per page (keyset paging by id). */
export const ACCESS_IMPACT_READ_PAGE_ROWS = 1000;
/** The most people one answer resolves; past it the counts are a floor (`holdersComplete: false`). */
export const ACCESS_IMPACT_HOLDER_CEILING = 5000;
/** How many people are resolved at once. */
const RESOLVE_CONCURRENCY = 16;

// ───────────────────────────────────────────────────────────────────────────
// The proposed change, at set level
// ───────────────────────────────────────────────────────────────────────────

/**
 * {@link positionGrantedSets} for `position` with the proposed
 * `position_extension` in place of the stored one — the one position function,
 * asked through a catalog view that answers the proposal for this position and
 * the catalog's own answer for every other. Nothing is stored.
 */
export async function proposedPositionGrantedSets(
  catalog: SecurityCatalogReader,
  position: SecurityCatalogEntry,
  proposal: { readonly packageId: string; readonly addSets?: readonly { name: string; package?: string }[]; readonly removeSets?: readonly string[] },
): Promise<PositionGrantedSets> {
  const proposed: PositionAdjustmentRead = {
    status: 'adjusted',
    packageId: proposal.packageId,
    addSets: (proposal.addSets ?? []).map((s) => ({ name: s.name, ...(s.package !== undefined ? { package: s.package } : {}) })),
    removeSets: [...(proposal.removeSets ?? [])],
    skipped: [],
  };
  const view: SecurityCatalogReader = {
    resolve: (type, name, scope) => catalog.resolve(type, name, scope),
    list: (type) => catalog.list(type),
    ...(catalog.resolveReference ? { resolveReference: (type, name, scope) => catalog.resolveReference!(type, name, scope) } : {}),
    ...(catalog.permissionExtensionFindings ? { permissionExtensionFindings: () => catalog.permissionExtensionFindings!() } : {}),
    positionAdjustment: (entry) => (entry.name === position.name
      ? proposed
      : (catalog.positionAdjustment ? catalog.positionAdjustment(entry) : { status: 'none', skipped: [] })),
  };
  return positionGrantedSets(view, position);
}

/**
 * The proposed change as the impact computation reads it:
 *
 *  - `position_extension` — the position's sets now and as proposed (both
 *    {@link positionGrantedSets}' answers);
 *  - `permission_set` — one set's definition now (the catalog's) and as
 *    edited (the adjustment door's derivation);
 *  - `sharing_model` — one object's default visibility now and as proposed.
 *    An "own company" value counts as sharing serves it: where the records of
 *    the object name no company it adds nothing, and what is left of it is the
 *    owner's or everyone's. Such a value can be in force after an upgrade of the
 *    app; proposing one there is the caller's to refuse, as the save does.
 */
export type AccessImpactPlan =
  | {
      readonly kind: 'position_extension';
      readonly position: SecurityCatalogEntry;
      readonly package?: string;
      readonly before: PositionGrantedSets;
      readonly after: PositionGrantedSets;
    }
  | {
      readonly kind: 'permission_set';
      readonly name: string;
      readonly packageId: string | null;
      readonly package?: string;
      readonly before: Readonly<Definition>;
      readonly after: Readonly<Definition>;
    }
  | {
      readonly kind: 'sharing_model';
      readonly object: string;
      readonly package?: string;
      readonly from: string;
      readonly to: string;
    };

/** What the computation needs besides the plan. */
export interface AccessImpactInput {
  /** The data engine: the resolver, the catalog and the holder reads read through it. */
  readonly ql: any;
  /** The organization the change is judged in: grants apply only there. */
  readonly tenantId: string | undefined;
  readonly plan: AccessImpactPlan;
  /**
   * The set bodies the data plane evaluates for a person's context — the
   * security service's `resolvePermissionSetsForContext`, baseline included.
   */
  readonly resolveSets: (context: AnyRecord) => Promise<readonly unknown[]>;
  /** The page: `limit` people after `offset`. */
  readonly limit: number;
  readonly offset: number;
  readonly nowMs?: number;
  /**
   * The member baseline the security service adds for every member who is not
   * external (`security.baselinePermissionSets`): a set in it reaches every
   * member, so every member is a candidate holder.
   */
  readonly baselinePermissionSets?: readonly string[];
  /** The most people resolved (default {@link ACCESS_IMPACT_HOLDER_CEILING}). */
  readonly ceiling?: number;
}

// ───────────────────────────────────────────────────────────────────────────
// Reads
// ───────────────────────────────────────────────────────────────────────────

/** Every row `where` matches, read in pages by id; `complete: false` when the ceiling stopped it. */
async function readPaged(
  ql: any,
  object: string,
  where: AnyRecord,
  fields: readonly string[],
  ceiling: number,
): Promise<{ rows: AnyRecord[]; complete: boolean }> {
  const rows: AnyRecord[] = [];
  let after: unknown;
  for (;;) {
    const page = await ql.find(object, {
      where: after === undefined ? where : { ...where, id: { $gt: after } },
      limit: ACCESS_IMPACT_READ_PAGE_ROWS,
      fields: ['id', ...fields],
      orderBy: [{ field: 'id', order: 'asc' }],
      context: SYSTEM,
    });
    const list: AnyRecord[] = Array.isArray(page) ? page : Array.isArray(page?.value) ? page.value : [];
    rows.push(...list);
    if (rows.length >= ceiling) return { rows: rows.slice(0, ceiling), complete: false };
    if (list.length < ACCESS_IMPACT_READ_PAGE_ROWS) return { rows, complete: true };
    const last = list[list.length - 1]?.id;
    if (last === undefined || last === null || last === after) return { rows, complete: false };
    after = last;
  }
}

const userIdOf = (row: AnyRecord): string | undefined => {
  const id = row.user_id ?? row.userId;
  return typeof id === 'string' && id !== '' ? id : undefined;
};

/** Positions no assignment row holds: the anchors and the built-in identity positions (held by projection). */
const isProjectedPosition = (name: string): boolean =>
  (AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(name) || (BUILTIN_IDENTITY_NAMES as readonly string[]).includes(name);

/**
 * The people who may hold what the plan changes, in the organization — a
 * superset; the resolution decides who does. A set held through the everyone
 * baseline or a projected position reaches every member, so every member is
 * read.
 */
async function readCandidates(
  ql: any,
  catalog: SecurityCatalogReader,
  tenantId: string,
  plan: AccessImpactPlan,
  baselineHolds: (name: string) => boolean,
  ceiling: number,
): Promise<{ userIds: string[]; complete: boolean }> {
  const members = async () => readPaged(ql, 'sys_member', { organization_id: tenantId }, ['user_id'], ceiling);
  const collect = (reads: Array<{ rows: AnyRecord[]; complete: boolean }>) => {
    const ids = new Set<string>();
    for (const read of reads) for (const row of read.rows) { const id = userIdOf(row); if (id) ids.add(id); }
    return { userIds: [...ids].sort(), complete: reads.every((r) => r.complete) && ids.size <= ceiling };
  };
  if (plan.kind === 'sharing_model') return collect([await members()]);
  if (plan.kind === 'position_extension') {
    return collect([await readPaged(ql, 'sys_user_position', { organization_id: tenantId, position: plan.position.name }, ['user_id'], ceiling)]);
  }
  if (baselineHolds(plan.name)) return collect([await members()]);
  const granting: string[] = [];
  for (const position of await catalog.list('position')) {
    const sets = await positionGrantedSets(catalog, position);
    if (sets.sets.some((s) => s.name === plan.name)) granting.push(position.name);
  }
  if (granting.some(isProjectedPosition)) return collect([await members()]);
  const reads = [await readPaged(ql, 'sys_user_permission_set', { organization_id: tenantId, permission_set: plan.name }, ['user_id'], ceiling)];
  if (granting.length > 0) {
    reads.push(await readPaged(ql, 'sys_user_position', { organization_id: tenantId, position: { $in: granting } }, ['user_id'], ceiling));
  }
  return collect(reads);
}

// ───────────────────────────────────────────────────────────────────────────
// The fold
// ───────────────────────────────────────────────────────────────────────────

const TAB_RANK: Record<string, number> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };

/** The highest-rank tab merge every grant envelope takes (`hidden` < `default_off` < `visible` < `default_on`). */
function foldTabs(sets: readonly Definition[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const set of sets) {
    if (!isRecord(set.tabPermissions)) continue;
    for (const [app, value] of Object.entries(set.tabPermissions)) {
      if (typeof value !== 'string' || !(value in TAB_RANK)) continue;
      if (out[app] === undefined || TAB_RANK[value] > TAB_RANK[out[app]]) out[app] = value;
    }
  }
  return out;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

interface Folded {
  objects: Record<string, AnyRecord>;
  fields: Record<string, { readable: boolean; editable: boolean }>;
  tabs: Record<string, string>;
  systemPermissions: Set<string>;
  /** The objects some held set names `allowDeleteOwn` on, by its own entry. */
  ownDeleteStated: Set<string>;
}

/**
 * One person's whole held sets, folded. The capabilities those sets give go
 * with them, so the object map withholds what an object's own
 * `requiredPermissions` refuse the person.
 */
function fold(sets: readonly Definition[], source: EffectiveObjectPermissionsSchemaSource): Folded {
  const systemPermissions = new Set(sets.flatMap((s) => strings(s.systemPermissions)));
  return {
    objects: buildEffectiveObjectPermissions(sets as any, { ...source, heldCapabilities: systemPermissions }) as unknown as Record<string, AnyRecord>,
    fields: buildEffectiveFieldPermissions(sets as any),
    tabs: foldTabs(sets),
    systemPermissions,
    ownDeleteStated: new Set(sets.flatMap((s) => (isRecord(s.objects) ? Object.entries(s.objects) : [])
      .filter(([, entry]) => isRecord(entry) && entry.allowDeleteOwn === true).map(([object]) => object))),
  };
}

/** A field no held set names follows the object grant: open on both axes. */
const fieldCell = (folded: Folded, key: string, cell: 'readable' | 'editable'): boolean =>
  folded.fields[key] === undefined ? true : folded.fields[key][cell] === true;

/**
 * Whether the object a field key names grants the verb that reaches the field
 * cell: `allowRead` for `readable`, `allowEdit` for `editable`, asked through
 * the same fold the enforcement door uses ({@link objectPermissionGrants}), so a
 * Modify All or View All holder reads as the door answers them. A field cell
 * gives nothing on an object whose verb is closed, so {@link compare} reports a
 * field change only where this holds. A key that names no object is not gated.
 */
function objectGatesField(folded: Folded, key: string, cell: 'readable' | 'editable'): boolean {
  const dot = key.indexOf('.');
  if (dot <= 0) return true;
  const object = key.slice(0, dot);
  const entry = (folded.objects[object] ?? folded.objects['*']) as EffectiveObjectPermission | undefined;
  return objectPermissionGrants(entry, cell === 'editable' ? 'allowEdit' : 'allowRead');
}

const emptyDelta = (): AccessImpactDeltaParsed => ({ objects: [], fields: [], apps: [], systemPermissions: [], records: [] });
const deltaIsEmpty = (d: AccessImpactDeltaParsed): boolean =>
  d.objects.length + d.fields.length + d.apps.length + d.systemPermissions.length + d.records.length + (d.recordRules?.length ?? 0) === 0;

/**
 * A set of cells: object cells, fields, apps and feature permissions. Two are
 * worked out per change — what the change TOUCHES (every cell the changed sets
 * name: the fields {@link compare} folds) and what it TAKES ({@link takenBy}:
 * what `remaining` and the keeper counts report). Fields are kept by cell,
 * like object cells: an edit that closes only `editable` takes only that.
 */
interface Touched {
  objects: Map<string, Set<string>>;
  fields: Map<string, Set<'readable' | 'editable'>>;
  apps: Set<string>;
  systemPermissions: Set<string>;
}

function touchedBy(sets: readonly Definition[]): Touched {
  const touched: Touched = { objects: new Map(), fields: new Map(), apps: new Set(), systemPermissions: new Set() };
  for (const set of sets) {
    if (isRecord(set.objects)) {
      for (const [object, entry] of Object.entries(set.objects)) {
        if (!isRecord(entry)) continue;
        const cells = touched.objects.get(object) ?? new Set<string>();
        for (const [cell, value] of Object.entries(entry)) if (typeof value === 'boolean') cells.add(cell);
        touched.objects.set(object, cells);
      }
    }
    if (isRecord(set.fields)) for (const key of Object.keys(set.fields)) touched.fields.set(key, new Set(['readable', 'editable']));
    if (isRecord(set.tabPermissions)) for (const app of Object.keys(set.tabPermissions)) touched.apps.add(app);
    for (const p of strings(set.systemPermissions)) touched.systemPermissions.add(p);
  }
  return touched;
}

const showsApp = (value: unknown): boolean => value === 'visible' || value === 'default_on';

/**
 * What one set's edit TAKES, cell by cell: what the set gives before and does
 * not give after. A cell the edit leaves alone or opens is not taken, so a
 * holder whose other set gives only those cells keeps nothing the change takes
 * (the keeper counts: holders "who keep something the change takes from the
 * changed source, through another source"). A field
 * entry the set did not name follows the object grant, so naming it closed
 * takes it; dropping an entry that granted takes it.
 */
function takenBy(before: Readonly<Definition>, after: Readonly<Definition>): Touched {
  const taken: Touched = { objects: new Map(), fields: new Map(), apps: new Set(), systemPermissions: new Set() };
  const b = { objects: isRecord(before.objects) ? before.objects : {}, fields: isRecord(before.fields) ? before.fields : {}, tabs: isRecord(before.tabPermissions) ? before.tabPermissions : {} };
  const a = { objects: isRecord(after.objects) ? after.objects : {}, fields: isRecord(after.fields) ? after.fields : {}, tabs: isRecord(after.tabPermissions) ? after.tabPermissions : {} };
  for (const [object, entry] of Object.entries(b.objects)) {
    if (!isRecord(entry)) continue;
    const next = isRecord(a.objects[object]) ? a.objects[object] as AnyRecord : {};
    const cells = Object.entries(entry).filter(([cell, value]) => value === true && next[cell] !== true).map(([cell]) => cell);
    if (cells.length) taken.objects.set(object, new Set(cells));
  }
  for (const key of new Set([...Object.keys(b.fields), ...Object.keys(a.fields)])) {
    const was = isRecord(b.fields[key]) ? b.fields[key] as AnyRecord : undefined;
    const now = isRecord(a.fields[key]) ? a.fields[key] as AnyRecord : undefined;
    const takes = (cell: 'readable' | 'editable') => (was === undefined ? now !== undefined && now[cell] !== true : was[cell] === true && now?.[cell] !== true);
    const cells = (['readable', 'editable'] as const).filter(takes);
    if (cells.length) taken.fields.set(key, new Set(cells));
  }
  for (const [app, value] of Object.entries(b.tabs)) if (showsApp(value) && !showsApp(a.tabs[app])) taken.apps.add(app);
  const kept = new Set(strings(after.systemPermissions));
  for (const p of strings(before.systemPermissions)) if (!kept.has(p)) taken.systemPermissions.add(p);
  return taken;
}

/** What `modifyAllRecords` grants on its own (`objectPermissionGrants`, and the read of every record). */
const MODIFY_ALL_IMPLIES: ReadonlySet<string> = new Set([
  'viewAllRecords', 'allowRead', 'allowEdit', 'allowDelete', 'allowDeleteOwn', 'allowTransfer', 'allowRestoreOwnDeleted', 'manageRecycleBin',
]);

/**
 * Whether the entry gives `cell`, stated, through `modifyAllRecords`, or (the
 * own-record delete) through `allowDelete`, which implies it. A capability the
 * person loses lowers `modifyAllRecords` to the plain cells it still
 * gives, so a cell stated on one side only is no change by itself.
 */
const givesCell = (entry: AnyRecord, cell: string): boolean =>
  entry[cell] === true || (entry.modifyAllRecords === true && MODIFY_ALL_IMPLIES.has(cell))
  || (cell === 'allowDeleteOwn' && entry.allowDelete === true);

/**
 * [ADR-0148 D2] Whether the person holds `allowDeleteOwn` itself on `object`.
 * Beside `allowDelete` it still gives something: a record of their own then
 * goes with its lines, a colleague's included. The folded map cannot say it (a
 * `modifyAllRecords` on `'*'` states the cell on every object), so the sets are
 * asked, and the map where the object lets nobody delete.
 */
const holdsOwnDelete = (folded: Folded, object: string): boolean =>
  folded.ownDeleteStated.has(object) && folded.objects[object]?.allowDeleteOwn === true;

/**
 * The objects whose rows are lines of a record of `object`: its
 * `controlled_by_parent` details, and theirs. The master is picked as the
 * engine's cascade picks it. The registry is read once.
 */
function linesReader(source: EffectiveObjectPermissionsSchemaSource): (object: string) => readonly string[] {
  let masters: Array<{ line: string; master: unknown }> | undefined;
  return (object) => {
    masters ??= ((source.allSchemas?.() ?? []) as readonly any[]).flatMap((schema) => {
      if ((schema?.sharingModel ?? schema?.security?.sharingModel) !== 'controlled_by_parent') return [];
      const field = controlledByParentMasterOf(schema.fields)?.field;
      return field === undefined ? [] : [{ line: String(schema.name), master: schema.fields[field].reference }];
    });
    const found = [object];
    for (const at of found) for (const { line, master } of masters) if (master === at && !found.includes(line)) found.push(line);
    return found.slice(1);
  };
}

function compare(
  before: Folded, after: Folded, touched: Touched, linesOf: (object: string) => readonly string[],
): { lost: AccessImpactDeltaParsed; gained: AccessImpactDeltaParsed } {
  const lost = emptyDelta();
  const gained = emptyDelta();
  const objects = new Set([...Object.keys(before.objects), ...Object.keys(after.objects)]);
  for (const object of [...objects].sort()) {
    if (object === '*') continue;
    const b = before.objects[object] ?? {};
    const a = after.objects[object] ?? {};
    const cells = new Set([...Object.keys(b), ...Object.keys(a)].filter((k) => typeof b[k] === 'boolean' || typeof a[k] === 'boolean'));
    const l: string[] = [];
    const g: string[] = [];
    for (const cell of cells) {
      if (b[cell] === true && !givesCell(a, cell)) l.push(cell);
      if (a[cell] === true && !givesCell(b, cell)) g.push(cell);
    }
    // `givesCell` reads `allowDelete` as this cell too, so it cannot see the key
    // itself come or go beside it. That is a change where the record has lines
    // the person cannot delete by a grant of their own.
    const holds = holdsOwnDelete(after, object);
    if (holds !== holdsOwnDelete(before, object)) {
      const without = (holds ? before : after).objects;
      const side = holds ? g : l;
      if (!side.includes('allowDeleteOwn')
        && linesOf(object).some((line) => !objectPermissionGrants(without[line] as EffectiveObjectPermission | undefined, 'allowDelete'))) side.push('allowDeleteOwn');
    }
    if (l.length) lost.objects.push({ object, cells: l.sort() });
    if (g.length) gained.objects.push({ object, cells: g.sort() });
  }
  for (const key of [...touched.fields.keys()].sort()) {
    const l: Array<'readable' | 'editable'> = [];
    const g: Array<'readable' | 'editable'> = [];
    for (const cell of ['readable', 'editable'] as const) {
      const b = fieldCell(before, key, cell);
      const a = fieldCell(after, key, cell);
      // A field cell is reached only through its object's verb. Closed under an
      // object the person could not reach before, it took nothing; closed with
      // the object, it is the object line's loss, not a second one. Opened
      // under an object the person cannot reach after the change, it opens
      // nothing.
      const gateAfter = objectGatesField(after, key, cell);
      if (b && !a && gateAfter && objectGatesField(before, key, cell)) l.push(cell);
      if (a && !b && gateAfter) g.push(cell);
    }
    if (l.length) lost.fields.push({ field: key, cells: l });
    if (g.length) gained.fields.push({ field: key, cells: g });
  }
  for (const app of [...new Set([...Object.keys(before.tabs), ...Object.keys(after.tabs)])].sort()) {
    const b = before.tabs[app] ?? null;
    const a = after.tabs[app] ?? null;
    if (b === a) continue;
    const rank = (v: string | null) => (v === null ? -1 : TAB_RANK[v]);
    (rank(a) < rank(b) ? lost : gained).apps.push({ app, from: b, to: a });
  }
  for (const p of [...before.systemPermissions].sort()) if (!after.systemPermissions.has(p)) lost.systemPermissions.push(p);
  for (const p of [...after.systemPermissions].sort()) if (!before.systemPermissions.has(p)) gained.systemPermissions.push(p);
  return { lost, gained };
}

// ───────────────────────────────────────────────────────────────────────────
// One person
// ───────────────────────────────────────────────────────────────────────────

type Source = AccessImpactPersonParsed['remaining'][number]['source'];

/** Where each held set comes from: the resolver's origins, and the baseline for a body the resolver did not name. */
function sourcesOf(grants: UserAuthzGrants, held: readonly Definition[]): Map<string, Source[]> {
  const out = new Map<string, Source[]>();
  const origins = grants.permissionOrigins ?? {};
  for (const set of held) {
    const name = typeof set.name === 'string' ? set.name : undefined;
    if (!name || out.has(name)) continue;
    const derived = origins[name] ?? [];
    const list: Source[] = derived.map((o) => o.kind === 'position'
      ? { kind: 'position' as const, position: o.position }
      : o.kind === 'default' ? { kind: 'baseline' as const } : o.kind === 'direct' ? { kind: 'direct' as const } : { kind: 'derived' as const });
    // A body the resolution did not name is the member baseline the security service adds.
    if (list.length === 0 && !grants.permissions.includes(name)) list.push({ kind: 'baseline' });
    out.set(name, list);
  }
  return out;
}

const sameSource = (a: Source, b: Source) => a.kind === b.kind && (a.position ?? null) === (b.position ?? null);

/** What `set` gives of the cells the change takes that the person still has after the change. */
function remainingGrant(set: Definition, touched: Touched, after: Folded): Omit<AccessImpactPersonParsed['remaining'][number], 'permissionSet' | 'source'> {
  const objects: Array<{ object: string; cells: string[] }> = [];
  if (isRecord(set.objects)) {
    for (const [object, cellsTouched] of touched.objects) {
      const entry = isRecord(set.objects[object]) ? set.objects[object] as AnyRecord : undefined;
      if (!entry) continue;
      const cells = [...cellsTouched].filter((c) => entry[c] === true && after.objects[object]?.[c] === true).sort();
      if (cells.length) objects.push({ object, cells });
    }
  }
  const fields: Array<{ field: string; cells: Array<'readable' | 'editable'> }> = [];
  if (isRecord(set.fields)) {
    for (const [key, cellsTouched] of touched.fields) {
      const entry = isRecord(set.fields[key]) ? set.fields[key] as AnyRecord : undefined;
      if (!entry) continue;
      const cells = (['readable', 'editable'] as const).filter((c) => cellsTouched.has(c) && entry[c] === true && fieldCell(after, key, c));
      if (cells.length) fields.push({ field: key, cells: [...cells] });
    }
  }
  const apps = isRecord(set.tabPermissions)
    ? [...touched.apps].filter((app) => {
        const v = (set.tabPermissions as AnyRecord)[app];
        return (v === 'visible' || v === 'default_on') && (after.tabs[app] === 'visible' || after.tabs[app] === 'default_on');
      }).sort()
    : [];
  const systemPermissions = strings(set.systemPermissions).filter((p) => touched.systemPermissions.has(p) && after.systemPermissions.has(p)).sort();
  return { objects, fields, apps, systemPermissions };
}

const grantsSomething = (r: Omit<AccessImpactPersonParsed['remaining'][number], 'permissionSet' | 'source'>) =>
  r.objects.length + r.fields.length + r.apps.length + r.systemPermissions.length > 0;

interface PersonOutcome {
  userId: string;
  holder: boolean;
  person: Omit<AccessImpactPersonParsed, 'name' | 'email'>;
  /** Positions held (for the sharing-rule notice). */
  positions: readonly string[];
  external: boolean;
  /** Apps the changed source hides that another held set still shows. */
  stillShown: Array<{ app: string; sets: string[] }>;
  /** What the change does to the row-level rules of the objects this person reads. */
  recordRules?: RecordRuleComparison;
}

type RecordVisibility = AccessImpactDeltaParsed['records'][number]['from'];

/** Who reads and who changes the records of the object, as one person meets it. */
interface RecordReach {
  readonly read: DefaultVisibilityReach;
  readonly write: DefaultVisibilityReach;
}

/** The answer's word for a reach. Nobody changes what they do not read, so the rest cannot occur. */
const RECORD_VISIBILITY_OF: Readonly<Record<string, RecordVisibility>> = {
  '0 0': 'private', '1 0': 'company_read', '1 1': 'company_read_write', '2 0': 'read', '2 1': 'read_company_write', '2 2': 'public',
};
const recordVisibilityOf = ({ read, write }: RecordReach): RecordVisibility => RECORD_VISIBILITY_OF[`${read} ${write}`]!;

/** Whom an "own company" default reaches: everyone below two companies, else those whose units have a company. */
type OwnCompanyReach = (userId: string) => 'everyone' | 'company' | 'owner';

/** The one question sharing asks per request, for every candidate at once. */
async function ownCompanyReachOf(ql: any, organizationId: string, userIds: readonly string[], nowMs: number | undefined): Promise<OwnCompanyReach> {
  if (userIds.length === 0) return () => 'owner';
  const [one, all] = await Promise.all([
    resolvePostCompanies(ql, { userId: userIds[0]!, organizationId, posts: [{ unit: null }], nowMs }),
    resolveCompanyCoverages(ql, { organizationId, unitIds: [], userIds, nowMs }),
  ]);
  if (one.fewerThanTwoCompanies) return () => 'everyone';
  return (userId) => (all.ofUser(userId).companies.size > 0 ? 'company' : 'owner');
}

interface Shared {
  readonly plan: AccessImpactPlan;
  readonly source: EffectiveObjectPermissionsSchemaSource;
  readonly linesOf: (object: string) => readonly string[];
  /** position_extension: the sets the position stops distributing, with their bodies as the person holds them. */
  readonly removed: ReadonlySet<string>;
  /** position_extension: the added sets' bodies, switched-off ones left out. */
  readonly added: readonly Definition[];
  readonly positionInForce: boolean;
  /** Every cell the changed sets name: the fields {@link compare} folds. */
  readonly touched: Touched;
  /** What the change takes ({@link takenBy}): the cells `remaining` reports. */
  readonly taken: Touched;
  /** One judgement per distinct resolution ({@link grantsSignature}). */
  readonly memo: Map<string, Promise<PersonOutcome>>;
  /** sharing_model, where the value before or after names "own company" and the records name one. Absent: it adds nothing. */
  readonly ownCompany?: OwnCompanyReach;
}

/**
 * What a person's answer is a function of, once resolved: the sets the
 * resolution named, their addresses and origins, the positions, the
 * population. The posts a set is held through are left out: a record depth is
 * read from them, and no answer here reads one. People whose resolutions agree
 * on all of it share one set resolution and one fold (`Shared.memo`) — most
 * holders of a position do. What "own company" reaches for the person comes
 * from their units, not from their resolution, so the key names it beside this.
 */
function grantsSignature(grants: UserAuthzGrants): string {
  return JSON.stringify([
    grants.permissions, grants.permissionSetAddresses?.map((a) => [a.packageId, a.name]) ?? null, grants.permissionOrigins ?? null, grants.positions,
    grants.systemPermissions, grants.tabPermissions ?? null, grants.audience ?? null, grants.principalKind ?? null, grants.posture ?? null,
  ]);
}

async function judgePerson(input: AccessImpactInput, shared: Shared, userId: string): Promise<PersonOutcome> {
  const grants = await resolveUserAuthzGrants(input.ql, userId, { tenantId: input.tenantId, nowMs: input.nowMs, withPermissionOrigins: true });
  const key = `${shared.ownCompany?.(userId) ?? ''}${grantsSignature(grants)}`;
  let judged = shared.memo.get(key);
  if (!judged) {
    judged = judgeResolution(input, shared, userId, grants);
    shared.memo.set(key, judged);
  }
  const outcome = await judged;
  return { ...outcome, userId, person: { ...outcome.person, userId } };
}

async function judgeResolution(input: AccessImpactInput, shared: Shared, userId: string, grants: UserAuthzGrants): Promise<PersonOutcome> {
  const { tenantId, plan } = input;
  const context = { ...contextOfUserGrants(userId, grants), ...(tenantId ? { tenantId } : {}) };
  const held = (await input.resolveSets(context)).filter(isRecord) as Definition[];
  const sources = sourcesOf(grants, held);
  const external = grants.audience === 'external';
  const base = { userId, positions: grants.positions, external, stillShown: [] as Array<{ app: string; sets: string[] }> };
  const nobody: PersonOutcome = { ...base, holder: false, person: { userId, changed: false, lost: emptyDelta(), gained: emptyDelta(), remaining: [] } };

  let after: Definition[];
  let others: Array<{ set: Definition; source: Source }>;
  if (plan.kind === 'position_extension') {
    if (!grants.positions.includes(plan.position.name)) return nobody;
    const via: Source = { kind: 'position', position: plan.position.name };
    after = [];
    others = [];
    for (const set of held) {
      const name = set.name as string;
      const rest = (sources.get(name) ?? []).filter((s) => !(shared.removed.has(name) && sameSource(s, via)));
      if (shared.removed.has(name) && shared.positionInForce && rest.length === 0) continue;
      after.push(set);
      for (const s of rest) others.push({ set, source: s });
    }
    if (shared.positionInForce) {
      for (const set of shared.added) if (!after.some((h) => h.name === set.name)) after.push(set);
    }
  } else if (plan.kind === 'permission_set') {
    const isChanged = (set: Definition) => set.name === plan.name
      && (typeof set._packageId !== 'string' || plan.packageId === null || set._packageId === plan.packageId);
    if (!held.some(isChanged)) return nobody;
    after = held.map((set) => (isChanged(set) ? { ...plan.after } as Definition : set));
    others = held.filter((s) => !isChanged(s)).flatMap((set) => (sources.get(set.name as string) ?? []).map((source) => ({ set, source })));
  } else {
    // sharing_model: a holder reads the object; the sets do not change, the baseline does.
    const folded = fold(held, shared.source);
    if (folded.objects[plan.object]?.allowRead !== true) return nobody;
    const bypass = held.filter((s) => holdsSuperuserBypass(s, plan.object, 'view'));
    // Reading and changing are compared apart: a change can take one and give the other.
    const reachOf = (value: string): RecordReach => {
      const side = (reach: DefaultVisibilityReach): DefaultVisibilityReach => {
        if (reach !== 1) return reach;
        const own = shared.ownCompany?.(userId);
        return own === 'everyone' ? 2 : own === 'company' ? 1 : 0;
      };
      const { read, write } = defaultVisibilityReach(value);
      return { read: side(read), write: side(write) };
    };
    const from = reachOf(plan.from);
    const to = reachOf(plan.to);
    // Only a narrower baseline takes something; a widening or no change leaves the bypass nothing to keep.
    const takesRead = to.read < from.read;
    const takesWrite = to.write < from.write;
    // Where only write on rows the person does not own is taken, only a Modify All holder keeps it:
    // View All never gives write. Read, either bypass keeps.
    const keepers = takesRead ? bypass : takesWrite ? held.filter((s) => holdsSuperuserBypass(s, plan.object, 'modify')) : [];
    const kept = takesRead ? (['viewAllRecords', 'modifyAllRecords'] as const) : (['modifyAllRecords'] as const);
    const remaining = keepers.flatMap((set) => (sources.get(set.name as string) ?? []).map((source) => ({
      permissionSet: set.name as string,
      source,
      objects: [{ object: plan.object, cells: kept.filter((c) => folded.objects[plan.object]?.[c] === true) as string[] }],
      fields: [], apps: [], systemPermissions: [],
    })));
    const lost = emptyDelta();
    const gained = emptyDelta();
    // An external member meets the owner-only floor whatever the default. Otherwise the person meets
    // the baseline raised by their bypass: Modify All reads and writes every row (public), View All
    // reads every row but never writes one. A View All holder therefore still loses or gains write,
    // and a Modify All holder never changes.
    // A record baseline reaches only as far as the object's own verbs: without `allowEdit` (asked
    // through the door's fold) no baseline writes anything.
    // The sets do not change here, so the object's edit is the same before and after.
    if (!external) {
      const modifyAll = held.some((s) => holdsSuperuserBypass(s, plan.object, 'modify'));
      const entry = (folded.objects[plan.object] ?? folded.objects['*']) as EffectiveObjectPermission | undefined;
      const edits = objectPermissionGrants(entry, 'allowEdit');
      const meets = ({ read, write }: RecordReach): RecordReach => ({
        read: modifyAll || bypass.length > 0 ? 2 : read,
        write: !edits ? 0 : modifyAll ? 2 : write,
      });
      const before = meets(from);
      const after = meets(to);
      const met = { object: plan.object, from: recordVisibilityOf(before), to: recordVisibilityOf(after) };
      if (after.read < before.read || after.write < before.write) lost.records.push(met);
      if (after.read > before.read || after.write > before.write) gained.records.push({ ...met });
    }
    const changed = !deltaIsEmpty(lost) || !deltaIsEmpty(gained);
    return { ...base, holder: true, person: { userId, changed, lost, gained, remaining: changed ? [] : remaining } };
  }

  const before = fold(held, shared.source);
  const folded = fold(after, shared.source);
  const { lost, gained } = compare(before, folded, shared.touched, shared.linesOf);
  // The row-level rules on the objects the person reads before and after: which start, stop or change.
  const reads = (from: Folded) => (object: string) =>
    objectPermissionGrants((from.objects[object] ?? from.objects['*']) as EffectiveObjectPermission | undefined, 'allowRead');
  const rules = compareRecordRules({
    before: held, after, positions: grants.positions,
    objects: Object.keys(folded.objects),
    schemaOf: (object) => shared.source.schemaOf?.(object),
    readsBefore: reads(before), readsAfter: reads(folded),
  });
  const fewer = mergeRecordRuleChanges(rules.limited, rules.reduced);
  const more = mergeRecordRuleChanges(rules.lifted, rules.widened);
  if (fewer.length) lost.recordRules = fewer;
  if (more.length) gained.recordRules = more;
  // A gained field cell names the held sets whose own entry closes it, which the change outvotes.
  for (const f of gained.fields) {
    const closing = after.filter((s) => isRecord(s.fields) && isRecord((s.fields as AnyRecord)[f.field])
      && ((s.fields as AnyRecord)[f.field] as AnyRecord).readable === false && !(plan.kind === 'permission_set' && s.name === plan.name));
    if (closing.length) f.overriding = closing.map((s) => s.name as string);
  }
  const remaining: AccessImpactPersonParsed['remaining'] = [];
  for (const { set, source } of others) {
    const grant = remainingGrant(set, shared.taken, folded);
    if (grantsSomething(grant)) remaining.push({ permissionSet: set.name as string, source, ...grant });
  }
  // [S28] An app the changed source hides that another held set still shows.
  const stillShown: Array<{ app: string; sets: string[] }> = [];
  if (plan.kind === 'permission_set' && isRecord(plan.after.tabPermissions)) {
    for (const [app, value] of Object.entries(plan.after.tabPermissions)) {
      if (value !== 'hidden' || (before.tabs[app] !== 'visible' && before.tabs[app] !== 'default_on')) continue;
      const showing = after.filter((s) => s.name !== plan.name && isRecord(s.tabPermissions)
        && ['visible', 'default_on'].includes(String((s.tabPermissions as AnyRecord)[app])));
      if (showing.length) stillShown.push({ app, sets: showing.map((s) => s.name as string) });
    }
  }
  const changed = !deltaIsEmpty(lost) || !deltaIsEmpty(gained);
  return { ...base, stillShown, recordRules: rules, holder: true, person: { userId, changed, lost, gained, remaining } };
}

async function mapConcurrent<T, R>(items: readonly T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(width, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(lanes);
  return out;
}

// ───────────────────────────────────────────────────────────────────────────
// The answer
// ───────────────────────────────────────────────────────────────────────────

const hasRowLevelRules = (set: Readonly<Definition> | undefined): boolean =>
  Array.isArray(set?.rowLevelSecurity) && (set!.rowLevelSecurity as unknown[]).length > 0;

/**
 * [ADR-0168, epic phase 2] Who the proposed change takes something from or
 * gives something to (module doc). Reads only; a read that fails throws.
 */
export async function computeAccessImpact(input: AccessImpactInput): Promise<AccessImpactAnswerParsed> {
  const { ql, plan, tenantId } = input;
  const catalog: SecurityCatalogReader | undefined = securityCatalogReaderOf(ql);
  if (!catalog) throw new Error('No security catalog is bound to this data engine, so the impact of a change cannot be read.');
  const ceiling = input.ceiling ?? ACCESS_IMPACT_HOLDER_CEILING;
  const registry = ql?.registry;
  const source: EffectiveObjectPermissionsSchemaSource = {
    allSchemas: () => (typeof registry?.getAllObjects === 'function' ? registry.getAllObjects() : []),
    schemaOf: (name) => (typeof registry?.getObject === 'function' ? registry.getObject(name) : undefined),
  };
  const notices: AccessImpactAnswerParsed['notices'] = [];

  // ── the set-level difference, once ──────────────────────────────────────
  let removed = new Set<string>();
  let added: Definition[] = [];
  let positionInForce = true;
  let changedSets: Definition[] = [];
  let taken: Touched = touchedBy([]);
  let change: AccessImpactAnswerParsed['change'];
  if (plan.kind === 'position_extension') {
    const beforeNames = new Set(plan.before.sets.map((s) => s.name));
    const afterNames = new Set(plan.after.sets.map((s) => s.name));
    removed = new Set([...beforeNames].filter((n) => !afterNames.has(n)));
    const addedSets: PositionGrantedSet[] = plan.after.sets.filter((s) => !beforeNames.has(s.name));
    const disabled = await readDisabledCatalogNames(ql, [plan.position.name], addedSets.map((s) => s.name));
    positionInForce = !disabled.positions.has(plan.position.name);
    for (const s of addedSets) {
      const entry = await catalog.resolve('permission', s.name, s.scope);
      if (!entry) {
        notices.push({ code: 'added_set_not_found', params: { permissionSet: s.name, ...(s.package ? { package: s.package } : {}) } });
        continue;
      }
      if (permissionSetSwitchedOff(disabled, catalogEntryAddress(entry).packageId, entry.name)) continue;
      added.push({ ...entry.definition, name: entry.name });
    }
    for (const s of plan.before.sets.filter((x) => removed.has(x.name))) {
      const entry = await catalog.resolve('permission', s.name, s.scope);
      if (entry) changedSets.push({ ...entry.definition, name: entry.name });
    }
    // The position takes the removed sets whole; an added set takes nothing.
    taken = touchedBy(changedSets);
    changedSets.push(...added);
    change = {
      kind: 'position_extension',
      target: plan.position.name,
      ...(plan.package ? { package: plan.package } : {}),
      permissionSetsRemoved: [...removed],
      permissionSetsAdded: addedSets.map((s) => s.name),
    };
  } else if (plan.kind === 'permission_set') {
    changedSets = [plan.before as Definition, plan.after as Definition];
    // The request carries the set whole; the change is what the edit takes.
    taken = takenBy(plan.before, plan.after);
    change = { kind: 'permission_set', target: plan.name, ...(plan.package ? { package: plan.package } : {}) };
  } else {
    change = { kind: 'sharing_model', target: plan.object, ...(plan.package ? { package: plan.package } : {}) };
  }

  // ── the people ──────────────────────────────────────────────────────────
  if (!tenantId) {
    return {
      change, total: 0, counts: { holders: 0, unchanged: 0, unchangedStillAllowed: 0, changedStillAllowed: 0 }, people: [],
      limit: input.limit, offset: input.offset, truncated: false, holdersComplete: false, notices,
      rowLevelRules: { permissionSets: rowLevelNames(changedSets) },
    };
  }
  // A set the member baseline gives reaches every member.
  const baselineNames = new Set(input.baselinePermissionSets ?? []);
  const candidates = await readCandidates(ql, catalog, tenantId, plan, (name) => baselineNames.has(name), ceiling);
  const ownCompany = plan.kind === 'sharing_model' && [plan.from, plan.to].some(isCompanySharingModel)
    && recordsNameACompany(source.schemaOf?.(plan.object))
    ? await ownCompanyReachOf(ql, tenantId, candidates.userIds, input.nowMs)
    : undefined;
  const shared: Shared = {
    plan, source, linesOf: linesReader(source), removed, added, positionInForce, touched: touchedBy(changedSets), taken, memo: new Map(),
    ...(ownCompany ? { ownCompany } : {}),
  };
  const outcomes = (await mapConcurrent(candidates.userIds, RESOLVE_CONCURRENCY, (id) => judgePerson(input, shared, id)))
    .filter((o) => o.holder);

  // ── names, order, page ──────────────────────────────────────────────────
  const users = new Map<string, AnyRecord>();
  for (let i = 0; i < outcomes.length; i += ACCESS_IMPACT_READ_PAGE_ROWS) {
    const ids = outcomes.slice(i, i + ACCESS_IMPACT_READ_PAGE_ROWS).map((o) => o.userId);
    const rows = await ql.find('sys_user', { where: { id: { $in: ids } }, fields: ['id', 'name', 'email'], limit: ids.length, context: SYSTEM });
    for (const row of (Array.isArray(rows) ? rows : Array.isArray(rows?.value) ? rows.value : []) as AnyRecord[]) {
      if (typeof row.id === 'string') users.set(row.id, row);
    }
  }
  const label = (id: string) => String(users.get(id)?.name ?? users.get(id)?.email ?? id).toLocaleLowerCase();
  outcomes.sort((a, b) => Number(b.person.changed) - Number(a.person.changed) || label(a.userId).localeCompare(label(b.userId)) || a.userId.localeCompare(b.userId));
  const page = outcomes.slice(input.offset, input.offset + input.limit).map((o) => {
    const row = users.get(o.userId);
    return {
      ...o.person,
      ...(typeof row?.name === 'string' && row.name !== '' ? { name: row.name } : {}),
      ...(typeof row?.email === 'string' && row.email !== '' ? { email: row.email } : {}),
    } as AccessImpactPersonParsed;
  });
  const total = outcomes.filter((o) => o.person.changed).length;
  // Holders who keep what is taken through another source, split by outcome: an
  // unchanged keeper is one the change does nothing to; a changed keeper loses only part.
  const keepers = outcomes.filter((o) => o.person.remaining.length > 0);
  const changedStillAllowed = keepers.filter((o) => o.person.changed).length;

  // ── linkage notices ─────────────────────────────────────────────────────
  await linkageNotices(ql, catalog, plan, outcomes, shared, tenantId, input.nowMs, notices);

  return {
    change,
    total,
    counts: {
      holders: outcomes.length,
      unchanged: outcomes.length - total,
      unchangedStillAllowed: keepers.length - changedStillAllowed,
      changedStillAllowed,
    },
    people: page,
    limit: input.limit,
    offset: input.offset,
    truncated: input.offset + page.length < outcomes.length || !candidates.complete,
    holdersComplete: candidates.complete,
    notices,
    rowLevelRules: { permissionSets: rowLevelNames(changedSets) },
  };
}

function rowLevelNames(sets: readonly Definition[]): string[] {
  return [...new Set(sets.filter(hasRowLevelRules).map((s) => String(s.name)))].sort();
}

async function linkageNotices(
  ql: any,
  catalog: SecurityCatalogReader,
  plan: AccessImpactPlan,
  outcomes: readonly PersonOutcome[],
  shared: Shared,
  tenantId: string,
  nowMs: number | undefined,
  notices: AccessImpactAnswerParsed['notices'],
): Promise<void> {
  // [S26] A declared sharing rule shares an object to a position some of whose members lose read of it.
  let rules: readonly unknown[] = [];
  try { rules = ql?.registry?.listItems?.('sharing_rule') ?? []; } catch { rules = []; }
  for (const rule of rules) {
    if (!isRecord(rule) || !isRecord(rule.sharedWith) || rule.sharedWith.type !== 'position') continue;
    const position = String(rule.sharedWith.value ?? '');
    const object = String(rule.object ?? '');
    const people = outcomes.filter((o) => o.positions.includes(position)
      && o.person.lost.objects.some((e) => e.object === object && e.cells.includes('allowRead'))).length;
    if (people > 0) notices.push({ code: 'sharing_rule_without_read', params: { rule: String(rule.name ?? ''), object, position, people } });
  }
  // A row-level rule newly limits, or stops limiting, an object people read, or one of several goes away.
  const ruled = (pick: (r: RecordRuleComparison) => RecordRuleComparison['limited']) =>
    recordRuleNoticeParams(outcomes.map((o) => (o.recordRules ? pick(o.recordRules) : [])));
  for (const params of ruled((r) => r.limited)) notices.push({ code: 'record_rule_limits_records', params });
  for (const params of ruled((r) => r.lifted)) notices.push({ code: 'record_rule_lifted', params });
  for (const params of ruled((r) => r.reduced)) notices.push({ code: 'record_rules_changed', params });
  // [S28] An app the change hides, still shown by another set.
  const shown = new Map<string, { sets: Set<string>; people: number }>();
  for (const o of outcomes) {
    for (const s of o.stillShown) {
      const acc = shown.get(s.app) ?? { sets: new Set<string>(), people: 0 };
      for (const n of s.sets) acc.sets.add(n);
      acc.people += 1;
      shown.set(s.app, acc);
    }
  }
  for (const [app, acc] of shown) notices.push({ code: 'app_still_shown', params: { app, permissionSets: [...acc.sets].sort(), people: acc.people } });
  // [S37, S39] Who else holds the changed set: a delegated administrator's list, external members' positions.
  const addresses: Array<{ packageId: string | null; name: string }> = [];
  if (plan.kind === 'permission_set') addresses.push({ packageId: plan.packageId, name: plan.name });
  if (plan.kind === 'position_extension') {
    for (const set of shared.added) {
      const entry = await catalog.resolve('permission', String(set.name));
      if (entry) addresses.push(catalogEntryAddress(entry));
    }
    const external = outcomes.filter((o) => o.external).length;
    if (external > 0) notices.push({ code: 'external_member_holders', params: { position: plan.position.name, people: external } });
  }
  for (const address of addresses) {
    const holders = await describePermissionSetHolders(ql, address, { tenantId, ...(nowMs !== undefined ? { nowMs } : {}) });
    if (holders.delegatedAdmins.assignable) {
      notices.push({ code: 'delegated_admin_assignable', params: { permissionSet: address.name, scopes: holders.delegatedAdmins.scopes } });
    }
    if (plan.kind === 'permission_set' && holders.externalMembers?.held) {
      notices.push({ code: 'external_member_holders', params: { permissionSet: address.name, positions: holders.externalMembers.positions } });
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Explain provenance (read-only output; it decides nothing)
// ───────────────────────────────────────────────────────────────────────────

/** What explain reads to say an answer comes from the organization's adjustment. */
export interface ExplainAdjustmentProvenance {
  /** Per held set name, its cells with their source (`describePermissionSetAdjustment`); absent: the app's own. */
  readonly cells: ReadonlyMap<string, readonly PermissionSetCellSummary[]>;
  /** A held set a held position distributes only because the organization added it, with that position. */
  readonly addedBy: ReadonlyMap<string, string>;
  /** The sets an adjustment took off a held position. */
  readonly removed: ReadonlyArray<{ readonly position: string; readonly permissionSet: string }>;
  /**
   * [ADR-0168 D4.7] Per held set served closed because its adjustment cannot
   * be read: the pair whose row it is, and the fields the closed set keeps
   * closed, keyed `<object>.<field>`.
   */
  readonly unreadable: ReadonlyMap<string, { readonly packageId: string; readonly fields: readonly string[] }>;
}

/**
 * The provenance of a principal's sets, read from the composed catalog the
 * enforcement reads (risk R1): each held set's per-cell source, and each held
 * position's customer-composed list. `addresses` are the resolver's
 * (`permissionSetAddresses`), read by holder; a name with no address is read
 * by name.
 */
export async function readExplainAdjustmentProvenance(
  catalog: SecurityCatalogReader,
  positions: readonly string[],
  setNames: readonly string[],
  addresses: ReadonlyArray<{ packageId: string | null; name: string }> = [],
): Promise<ExplainAdjustmentProvenance> {
  const cells = new Map<string, readonly PermissionSetCellSummary[]>();
  const unreadable = new Map<string, { packageId: string; fields: readonly string[] }>();
  for (const name of new Set(setNames)) {
    const address = addresses.find((a) => a.name === name);
    const entry = address && address.packageId !== null
      ? await catalog.resolve('permission', name, { packageId: address.packageId, holderOnly: true })
      : await catalog.resolve('permission', name);
    const summary = describePermissionSetAdjustment(entry);
    if (summary.status === 'adjusted') cells.set(name, summary.cells);
    if (entry?.adjustment?.status === 'unreadable') {
      const { fields } = entry.definition;
      unreadable.set(name, { packageId: entry.adjustment.packageId, fields: isRecord(fields) ? Object.keys(fields) : [] });
    }
  }
  const addedBy = new Map<string, string>();
  const removed: Array<{ position: string; permissionSet: string }> = [];
  for (const position of positions) {
    const entry = await catalog.resolve('position', position);
    if (!entry) continue;
    const granted = await positionGrantedSets(catalog, entry);
    if (granted.adjustment !== 'adjusted') continue;
    for (const s of granted.sets) if (s.origin === 'added' && !addedBy.has(s.name)) addedBy.set(s.name, position);
    for (const name of granted.removed) removed.push({ position, permissionSet: name });
  }
  return { cells, addedBy, removed, unreadable };
}

/** The object-permission cell an explained operation is decided by. */
const OPERATION_CELL: Record<string, string> = {
  read: 'allowRead', find: 'allowRead', create: 'allowCreate', insert: 'allowCreate',
  update: 'allowEdit', delete: 'allowDelete', export: 'allowExport', transfer: 'allowTransfer',
};

/**
 * The adjustment behind `set`'s answer for `operation` on `object`: the
 * organization's value of the deciding cell (`cell_adjusted`, with the app's
 * value), an entry the organization added (`row_added`), or a set a held
 * position distributes only because the organization added it. `undefined`:
 * the app's own answer.
 */
export function objectCellAdjustment(
  provenance: ExplainAdjustmentProvenance,
  set: string,
  object: string,
  operation: string,
): ExplainAdjustment | undefined {
  const cell = OPERATION_CELL[operation];
  const summary = cell ? provenance.cells.get(set)?.find((c) => c.kind === 'object' && c.target === object && c.cell === cell) : undefined;
  if (summary && summary.source === 'adjusted') return { kind: 'cell_adjusted', permissionSet: set, cell: cell!, appValue: summary.appValue };
  if (summary && summary.source === 'added') return { kind: 'row_added', permissionSet: set, cell: cell! };
  const position = provenance.addedBy.get(set);
  if (position !== undefined) return { kind: 'set_added_to_position', permissionSet: set, position };
  return undefined;
}

/**
 * The held sets whose deciding cell the organization turned off where the app
 * grants it: what decides a denial that the app's own set would have granted.
 */
export function deniedByAdjustment(
  provenance: ExplainAdjustmentProvenance,
  sets: readonly string[],
  object: string,
  operation: string,
): Array<{ set: string; adjustment: ExplainAdjustment }> {
  const cell = OPERATION_CELL[operation];
  if (!cell) return [];
  const out: Array<{ set: string; adjustment: ExplainAdjustment }> = [];
  for (const set of sets) {
    const summary = provenance.cells.get(set)?.find((c) => c.kind === 'object' && c.target === object && c.cell === cell);
    if (summary?.source === 'adjusted' && summary.appValue === true && summary.value !== true) {
      out.push({ set, adjustment: { kind: 'cell_adjusted', permissionSet: set, cell, appValue: summary.appValue } });
    }
  }
  return out;
}

/** A field entry of a held set the organization adjusted or added, for the `fls` layer's field verdict. */
export function fieldAdjustment(
  provenance: ExplainAdjustmentProvenance,
  sets: readonly string[],
  object: string,
  field: string,
): ExplainAdjustment | undefined {
  const target = `${object}.${field}`;
  for (const set of sets) {
    for (const c of provenance.cells.get(set) ?? []) {
      if (c.kind !== 'field' || c.target !== target || c.source === 'app') continue;
      return c.source === 'adjusted'
        ? { kind: 'cell_adjusted', permissionSet: set, cell: c.cell!, appValue: c.appValue }
        : { kind: 'row_added', permissionSet: set, cell: c.cell! };
    }
  }
  return undefined;
}

/**
 * [ADR-0168 D4.7] The held sets served closed because their adjustment cannot
 * be read, each with the fields of `object` it keeps closed, for the `fls`
 * layer to name as the cause. A set that closes no field of `object` is left out.
 */
export function fieldsClosedByUnreadableAdjustment(
  provenance: ExplainAdjustmentProvenance,
  sets: readonly string[],
  object: string,
): Array<{ set: string; packageId: string; fields: string[] }> {
  const prefix = `${object}.`;
  return sets.flatMap((set) => {
    const held = provenance.unreadable.get(set);
    const fields = (held?.fields ?? []).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    return held && fields.length > 0 ? [{ set, packageId: held.packageId, fields }] : [];
  });
}

/** The default visibilities an object declares. */
type DeclaredSharingModel = CustomSharingModel | 'controlled_by_parent';
const isDeclaredSharingModel = (v: unknown): v is DeclaredSharingModel =>
  v === 'controlled_by_parent' || isCustomSharingModel(v);

/**
 * [ADR-0168 D3.1] Whether an installed app's object's default visibility is
 * the organization's adjustment, and the app's value — read from the
 * registry members the object default visibility door reads: the owner's
 * declaration and the pair's `object_extension` contribution.
 */
export function objectDefaultVisibilityProvenance(
  registry: any,
  object: string,
): { adjusted: true; appDefault: DeclaredSharingModel } | undefined {
  try {
    const owner = registry?.getObjectOwner?.(object);
    if (typeof owner?.packageId !== 'string' || owner.packageId === '') return undefined;
    const pairs = pairsOf(owner.packageId, installedManifestsOf(registry));
    const contributors: Array<{ packageId: string; ownership: string; definition?: unknown }> = registry.getObjectContributors?.(object) ?? [];
    const written = pairs.some((pair) => contributors.some((c) => c.ownership === 'extend' && c.packageId === pair
      && isRecord(c.definition) && c.definition.sharingModel !== undefined && c.definition.sharingModel !== null));
    if (!written) return undefined;
    const declared = isRecord(owner.definition) ? owner.definition.sharingModel : undefined;
    return { adjusted: true, appDefault: isDeclaredSharingModel(declared) ? declared : 'private' };
  } catch {
    return undefined;
  }
}
