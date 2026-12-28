// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the pure reading of what the server serves, so every rule
 * the pages draw by is pinned without a render (objectstack#41276, phase 1).
 *
 * What is the server's and only placed here:
 *  - who holds a position and which sets it grants — `GET /meta/position?
 *    include=grants` (`_holderCount`, `_grantedPermissionSets`), counted per
 *    person with expired rows left out by the resolver's own reader
 *    (`countPositionHolders`), and resolved where authorization enforces them.
 *    ⛔ No union of sets is computed here (ruling 6416233738 Q1, ADR-0131 D4).
 *  - which package holds a position (`_packageId`) and whether this caller may
 *    write that package (`GET /api/v1/packages`, `writable`).
 *  - the everyone anchor's app suggestions and their state
 *    (`GET /security/suggested-bindings`).
 *
 * What is decided here is presentation only: the source a row shows, the
 * order, the search, and the words of each permission set's one-line summary.
 */

import {
  BUILTIN_IDENTITY_NAMES,
  BUILTIN_IDENTITY_PLATFORM_ADMIN,
  EVERYONE_POSITION,
  GUEST_POSITION,
} from '@objectstack/spec/identity';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/browser-safe';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';

/**
 * ADR-0146 D3 as amended 2026-12-09 (ruling records 7541385016, 7549422592):
 * the deployment's one organization customization package, shown as
 * 「组织定制」, where Setup's create of a position lands without the ask. The
 * id is the spec's constant, re-exported here for this view's siblings.
 */
export { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID };

/** The prefix of the platform's own packages. */
const PLATFORM_PACKAGE_PREFIX = 'com.objectstack.';

/** Where a position (or a permission set) comes from, as a row shows it. */
export type PositionSource =
  | { kind: 'builtin' }
  | { kind: 'own' }
  | { kind: 'platform' }
  | { kind: 'app'; app: string };

/** One package as the server lists it, by what this page reads. */
export interface PackageFacts {
  id: string;
  name: string;
  writable: boolean;
}

/** One position as `GET /meta/position?include=grants` serves it. */
export interface ServedPosition {
  name: string;
  label?: string;
  description?: string;
  permissionSets?: unknown;
  delegatable?: boolean;
  _packageId?: string | null;
  _holderCount?: number | null;
  _grantedPermissionSets?: unknown;
  [key: string]: unknown;
}

/** One permission set as `GET /meta/permission` serves it. */
export interface ServedPermissionSet {
  name: string;
  label?: string;
  description?: string;
  objects?: Record<string, Record<string, unknown>>;
  systemPermissions?: unknown;
  _packageId?: string | null;
  [key: string]: unknown;
}

export function isAudienceAnchor(name: string): boolean {
  return name === EVERYONE_POSITION || name === GUEST_POSITION;
}

export function isEveryone(name: string): boolean {
  return name === EVERYONE_POSITION;
}

export function isGuest(name: string): boolean {
  return name === GUEST_POSITION;
}

/**
 * Whether the position is the platform administrator: held through derived
 * standing (the deployment's administrator list or an unscoped full-access
 * grant, ADR-0095 D3), never by assignment to a member of the organization.
 */
export function isPlatformAdmin(name: string): boolean {
  return name === BUILTIN_IDENTITY_PLATFORM_ADMIN;
}

/** The ADR-0068 D2 built-in identity names, read from the spec constant that declares them. */
const BUILTIN_IDENTITIES: ReadonlySet<string> = new Set<string>(BUILTIN_IDENTITY_NAMES);

/**
 * Whether the position is a built-in identity (ADR-0068 D2): the platform
 * administrator or one of the organization identities (owner, administrator,
 * member, external member). Each is a projection of its own source — the
 * unscoped full-access grant, or the person's role in the organization
 * (`sys_member.role`) — so the server refuses every assignment row that names
 * one (`sys_user_position`'s `reserved_identity_position` rule).
 *
 * The names are the spec's closed enumeration, matched exactly: ⛔ never a
 * retyped copy, and ⛔ never a pattern (`org_` would take in every position an
 * administrator happens to name that way).
 */
export function isBuiltinIdentityPosition(name: string): boolean {
  return BUILTIN_IDENTITIES.has(name);
}

/**
 * Whether the organization assigns its members to the position: every position
 * but the two audience anchors (every signed-in member holds one, visitors who
 * are not signed in the other) and the built-in identities (the platform
 * administrator, held through derived standing, and the organization
 * identities, held through the member's role; {@link isBuiltinIdentityPosition}).
 * Only these have a Members tab, and only these are offered when a member is
 * moved to another position.
 */
export function isAssignedPosition(name: string): boolean {
  return !isAudienceAnchor(name) && !isBuiltinIdentityPosition(name);
}

/**
 * Why a position served with no people count has none (`PositionGrantSummary.holderCount`
 * of `@objectstack/spec/contracts` is `null` for each):
 *  - `guest`: the anonymous principal holds it, so nobody holds it by name;
 *  - `platform`: it is held through derived standing ({@link isPlatformAdmin}),
 *    so the organization's assignments never count it;
 *  - `unknown`: anything else, the caller may not read the holders, no
 *    organization is active, or the read came back truncated.
 */
export type PeopleCountReason = 'guest' | 'platform' | 'unknown';

/** The reason a `null` people count is drawn with, by the position's kind. */
export function peopleCountReasonOf(name: string): PeopleCountReason {
  if (isGuest(name)) return 'guest';
  if (isPlatformAdmin(name)) return 'platform';
  return 'unknown';
}

function packageIdOf(item: { _packageId?: string | null }): string | null {
  return typeof item._packageId === 'string' && item._packageId !== '' ? item._packageId : null;
}

/**
 * The source of a catalog item (position or permission set):
 *  - the two audience anchors are built-in (positions only);
 *  - the platform's own packages are the platform's;
 *  - an item of the organization customization package, of no package (an
 *    environment item) or of a package the server lists `writable` for this
 *    caller is the organization's own;
 *  - anything else came with an app, named by its package's name.
 *
 * `packages` is `null` while the package list is unknown (refused or not yet
 * read): an item in a package is then read as an app's, never as writable.
 */
export function sourceOf(
  item: { name: string; _packageId?: string | null },
  packages: ReadonlyMap<string, PackageFacts> | null,
  opts: { position: boolean },
): PositionSource {
  if (opts.position && isAudienceAnchor(item.name)) return { kind: 'builtin' };
  const pkg = packageIdOf(item);
  if (pkg === null || pkg === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID) return { kind: 'own' };
  if (pkg.startsWith(PLATFORM_PACKAGE_PREFIX)) return { kind: 'platform' };
  const facts = packages?.get(pkg);
  if (facts?.writable) return { kind: 'own' };
  return { kind: 'app', app: facts?.name || pkg };
}

/** Whether the page offers writes on a position of this source (the server decides each write). */
export function isEditableSource(source: PositionSource): boolean {
  return source.kind === 'own';
}

/**
 * [ADR-0168 D3.2, objectstack#41800] Whether the page offers to ADJUST a
 * position in place: add sets to it, remove the app's own sets from it, add a
 * single permission, restore the app's default. Only an installed app's
 * position, and only for a caller who may author metadata. A built-in anchor
 * (everyone, guest) and a platform position are neither editable nor
 * adjustable; an own position is edited, never adjusted. A separate question
 * from {@link isEditableSource}: an adjustment writes a `position_extension`
 * row of the app's pair, ⛔ never the app's `position` item.
 */
export function isAdjustableSource(source: PositionSource, canAuthor: boolean): boolean {
  return canAuthor && source.kind === 'app';
}

/** The served holder count, or `null` when no count is a fact for this caller (never 0). */
export function holderCountOf(position: ServedPosition): number | null {
  const n = position._holderCount;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** The sets the server says the position grants, in served order; `null` when it served none. */
export function grantedSetsOf(position: ServedPosition): string[] | null {
  const value = position._grantedPermissionSets;
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const v of value) {
    const name = v && typeof v === 'object' ? (v as { name?: unknown }).name : undefined;
    if (typeof name === 'string' && name !== '' && !out.includes(name)) out.push(name);
  }
  return out;
}

/** The sets the position's definition names, in order. */
export function declaredSetsOf(position: { permissionSets?: unknown }): string[] {
  const value = position.permissionSets;
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) if (typeof v === 'string' && v !== '' && !out.includes(v)) out.push(v);
  return out;
}

/**
 * The sets a row lists: what the server says the position grants, or, from a
 * server that serves no grants, what its definition names.
 */
export function listedSetsOf(position: ServedPosition): string[] {
  return grantedSetsOf(position) ?? declaredSetsOf(position);
}

const SOURCE_ORDER: Record<PositionSource['kind'], number> = { builtin: 0, app: 1, own: 2, platform: 3 };

/** The list's order: everyone, guest, then app, own and platform positions, each in served order. */
export function orderPositions<T extends ServedPosition>(
  positions: readonly T[],
  sourceOfPosition: (p: T) => PositionSource,
): T[] {
  const anchorRank = (p: T) => (isEveryone(p.name) ? 0 : isGuest(p.name) ? 1 : 2);
  return positions
    .map((p, i) => ({ p, i, s: SOURCE_ORDER[sourceOfPosition(p).kind], a: anchorRank(p) }))
    .sort((x, y) => x.s - y.s || x.a - y.a || x.i - y.i)
    .map((x) => x.p);
}

/**
 * The search: a position matches when its label, name, its source's app name
 * or the label or name of a set it uses contains the query, case ignored.
 */
export function matchesSearch(
  position: ServedPosition,
  query: string,
  ctx: { source: PositionSource; setLabel: (name: string) => string },
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay: string[] = [position.name, String(position.label ?? '')];
  if (ctx.source.kind === 'app') hay.push(ctx.source.app);
  for (const set of listedSetsOf(position)) hay.push(set, ctx.setLabel(set));
  return hay.some((h) => h.toLowerCase().includes(q));
}

/** The other positions that list a set, by label, for a set card's "also used by" line. */
export function otherPositionsUsing(
  setName: string,
  current: string,
  positions: readonly ServedPosition[],
): string[] {
  return positions
    .filter((p) => p.name !== current && !isAudienceAnchor(p.name) && listedSetsOf(p).includes(setName))
    .map((p) => String(p.label || p.name));
}

/** The everyone anchor's suggestions, by what the page does with each. */
export interface EveryoneSuggestions {
  /** Waiting for a decision. */
  pending: SuggestedBinding[];
  /** Declined, or an acceptance revoked: may be reconsidered. */
  declined: SuggestedBinding[];
  /** Accepted by a deployment decision, by set name: may be revoked. */
  accepted: Map<string, SuggestedBinding>;
  /** Accepted too, but `everyone` does not give the set now (objectstack#45238): may be revoked. */
  notInForce: SuggestedBinding[];
}

/**
 * The everyone anchor's rows of the suggestion record. A `confirmed` row
 * counts as an acceptance only with `deployment_decision` — the same reading
 * the server branches on (a `confirmed` row without it is one the deployment's
 * baseline names, which it refuses to dismiss). An acceptance the server says is not in
 * force is kept apart, whether or not the position's definition still names its set.
 */
export function everyoneSuggestions(rows: readonly SuggestedBinding[]): EveryoneSuggestions {
  const out: EveryoneSuggestions = { pending: [], declined: [], accepted: new Map(), notInForce: [] };
  for (const row of rows) {
    if (row.anchor !== 'everyone') continue;
    if (row.status === 'pending') out.pending.push(row);
    else if (row.status === 'dismissed') out.declined.push(row);
    else if (row.status === 'confirmed' && row.deployment_decision === true) {
      if (row.in_force === false) out.notInForce.push(row);
      else out.accepted.set(row.permission_set_name, row);
    }
  }
  return out;
}

/**
 * `names` less the sets a not-in-force acceptance already has a card for. The
 * definition may still name such a set: switching an app off takes it from
 * everyone at once, and the definition follows at the next derivation. A set
 * another acceptance gives, or one the server lists as granted, stays.
 */
export function withoutNotInForce(
  names: readonly string[],
  suggestions: EveryoneSuggestions,
  granted: readonly string[] | null,
): string[] {
  const withheld = new Set(suggestions.notInForce.map((row) => row.permission_set_name));
  return names.filter((name) => !withheld.has(name) || suggestions.accepted.has(name) || granted?.includes(name) === true);
}

/**
 * A position name generated from its label: ASCII words lower-cased and joined
 * by `_`, under `position_`; a label with no ASCII word gets a short random
 * suffix. Always `^[a-z][a-z0-9_]*$`.
 */
export function generatedPositionName(label: string, random: () => number = Math.random): string {
  const words = label
    .normalize('NFKD')
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  const stem = words && words.length > 0 ? words.join('_').slice(0, 40) : Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  return `position_${stem}`;
}

/** The create address below the positions list (`position/new`), the convention every metadata type's create follows. */
export const NEW_POSITION_SEGMENT = 'new';

/**
 * The machine-name rule a position's `name` follows here: the platform's, less
 * {@link NEW_POSITION_SEGMENT}, which a created position would never get a
 * page at (its address is the create form's).
 */
export function isValidPositionName(name: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(name) && name !== NEW_POSITION_SEGMENT;
}

/** The keys a served item carries that are decorations, not its definition. */
export function definitionOf<T extends Record<string, unknown>>(item: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) if (!key.startsWith('_')) out[key] = value;
  return out;
}

/** The capabilities a set's object rows carry, as the summary names them. */
export type SummaryOp = 'read' | 'create' | 'edit' | 'delete' | 'deleteOwn' | 'export';

const OP_FLAGS: Array<[SummaryOp, string]> = [
  ['read', 'allowRead'],
  ['create', 'allowCreate'],
  ['edit', 'allowEdit'],
  ['delete', 'allowDelete'],
  ['deleteOwn', 'allowDeleteOwn'],
  ['export', 'allowExport'],
];

/**
 * A set's object grants grouped by the capabilities granted, in the set's own
 * object order: `[{ objects: ['crm_account', 'crm_contact'], ops: ['read', …] }]`.
 * An object granting none of these is left out. ONE set's grants, never a
 * merge of several.
 */
export function objectGrantGroups(set: ServedPermissionSet): Array<{ objects: string[]; ops: SummaryOp[] }> {
  const groups: Array<{ objects: string[]; ops: SummaryOp[] }> = [];
  const objects = set.objects && typeof set.objects === 'object' ? set.objects : {};
  for (const [object, perm] of Object.entries(objects)) {
    if (!perm || typeof perm !== 'object') continue;
    const ops = OP_FLAGS.filter(([, flag]) => (perm as Record<string, unknown>)[flag] === true)
      .map(([op]) => op)
      // Delete already covers the person's own records.
      .filter((op, _i, all) => op !== 'deleteOwn' || !all.includes('delete'));
    if (ops.length === 0) continue;
    const key = ops.join(',');
    const group = groups.find((g) => g.ops.join(',') === key);
    if (group) group.objects.push(object);
    else groups.push({ objects: [object], ops });
  }
  return groups;
}

/** How many system functions a set grants. */
export function systemPermissionCount(set: ServedPermissionSet): number {
  return Array.isArray(set.systemPermissions) ? set.systemPermissions.filter((s) => typeof s === 'string').length : 0;
}

// ─── Phase 2: an app's position adjusted in place (objectstack#41800) ───────

/**
 * [ADR-0168 D3.2] The customer's difference on an app's position as the
 * position list serves it (`_adjustment`, `PositionAdjustmentSummary` of
 * `@objectstack/spec/contracts`): the server reads the pair's
 * `position_extension` row beside the app's own list, so every list the page
 * draws comes from here, ⛔ never from a row composed in the browser (R1).
 */
export interface PositionAdjustment {
  status: 'none' | 'adjusted' | 'unreadable';
  /** `true` for `adjusted` and `unreadable`: the position is not the app's declaration. */
  adjusted: boolean;
  /** The sets the customer added, each with the package written on it. */
  addedSets: Array<{ name: string; package?: string }>;
  /** The app's sets the customer removed that the app still declares. */
  removedSets: string[];
  /** The app's own list, as its position declares it. */
  appPermissionSets: string[];
}

const ADJUSTMENT_STATUSES = new Set(['none', 'adjusted', 'unreadable']);

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) if (typeof v === 'string' && v !== '' && !out.includes(v)) out.push(v);
  return out;
}

/** The served adjustment, or `null` when the server serves none (one that predates it). */
export function adjustmentOf(position: ServedPosition): PositionAdjustment | null {
  const raw = position._adjustment;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.status !== 'string' || !ADJUSTMENT_STATUSES.has(r.status)) return null;
  const addedSets: PositionAdjustment['addedSets'] = [];
  for (const entry of Array.isArray(r.addedSets) ? r.addedSets : []) {
    const name = entry && typeof entry === 'object' ? (entry as { name?: unknown }).name : undefined;
    const pkg = entry && typeof entry === 'object' ? (entry as { package?: unknown }).package : undefined;
    if (typeof name !== 'string' || name === '' || addedSets.some((a) => a.name === name)) continue;
    addedSets.push(typeof pkg === 'string' && pkg !== '' ? { name, package: pkg } : { name });
  }
  return {
    status: r.status as PositionAdjustment['status'],
    adjusted: r.adjusted === true || r.status !== 'none',
    addedSets,
    removedSets: stringsOf(r.removedSets),
    appPermissionSets: stringsOf(r.appPermissionSets),
  };
}

/** One set an adjusted position lists: the app's own, or one the organization added. */
export interface AdjustedSetRow {
  name: string;
  origin: 'app' | 'added';
  /** The package an added set is read from, as written on the row; absent: the environment's reference. */
  package?: string;
}

/**
 * The sets an app's position distributes once adjusted, as the server's
 * adjustment lists them: the app's own less the removed, in the app's order,
 * then the added (`PositionExtensionSchema`'s rule, read here only to lay the
 * served lists out — the composition enforced is the server's).
 */
export function adjustedSetRows(adjustment: PositionAdjustment): AdjustedSetRow[] {
  const removed = new Set(adjustment.removedSets);
  const rows: AdjustedSetRow[] = adjustment.appPermissionSets
    .filter((name) => !removed.has(name))
    .map((name) => ({ name, origin: 'app' as const }));
  for (const added of adjustment.addedSets) {
    if (rows.some((r) => r.name === added.name)) continue;
    rows.push({ name: added.name, origin: 'added', ...(added.package ? { package: added.package } : {}) });
  }
  return rows;
}

/** The two columns of 「对照应用默认」: only the sets that differ from the app's default. */
export interface AppDefaultDifference {
  name: string;
  /** Distributed now (with the adjustment). */
  now: boolean;
  /** Distributed by the app's default. */
  appDefault: boolean;
}

export function appDefaultDifferences(adjustment: PositionAdjustment): AppDefaultDifference[] {
  const app = new Set(adjustment.appPermissionSets);
  const out: AppDefaultDifference[] = [];
  for (const name of adjustment.removedSets) if (app.has(name)) out.push({ name, now: false, appDefault: true });
  for (const added of adjustment.addedSets) if (!app.has(added.name)) out.push({ name: added.name, now: true, appDefault: false });
  return out;
}

/**
 * The Sets tab's adjust line (「与 {app} 的默认相比：加了…；去了…」): the
 * same reading as {@link appDefaultDifferences}, split by direction. A set
 * the organization added that the app's default now grants as well is no
 * difference — the server's classifier files that cell as `equal_to_app`
 * (Upgrade Notices offers to clean it up), so the line never says 「加了」
 * for it.
 */
export function appDefaultDiffSummary(adjustment: PositionAdjustment): { added: string[]; removed: string[] } {
  const rows = appDefaultDifferences(adjustment);
  return {
    added: rows.filter((r) => r.now && !r.appDefault).map((r) => r.name),
    removed: rows.filter((r) => !r.now && r.appDefault).map((r) => r.name),
  };
}

/** A `position_extension` row as this page writes it (`PositionExtensionSchema`). */
export interface PositionExtensionBody {
  extend: string;
  addSets?: Array<{ name: string; package?: string }>;
  removeSets?: string[];
  basedOn?: string;
}

/** One change the page makes to an adjustment. */
export type ExtensionChange =
  /** 「添加权限集」: add a set, with the package it is read from when the page knows it (R6). */
  | { kind: 'add'; name: string; package?: string }
  /** 「移除」 on a set the organization added: drop its entry. */
  | { kind: 'drop-added'; name: string }
  /** 「移除」 on one of the app's own sets: leave it out. */
  | { kind: 'remove-app'; name: string }
  /** 「恢复」 on the grey line of a removed app set: distribute it again. */
  | { kind: 'restore-app'; name: string }
  /** 「恢复应用默认」: the row goes. */
  | { kind: 'restore-all' };

/**
 * The row as authored, read back to the keys the schema declares — the
 * registry stamps `name` (= `extend`) and the `_` decorations on a read, and
 * the strict schema refuses any key it does not declare.
 */
export function extensionBodyOf(item: Record<string, unknown> | null, position: string): PositionExtensionBody | null {
  if (!item) return null;
  const addSets: Array<{ name: string; package?: string }> = [];
  for (const entry of Array.isArray(item.addSets) ? item.addSets : []) {
    const name = entry && typeof entry === 'object' ? (entry as { name?: unknown }).name : undefined;
    const pkg = entry && typeof entry === 'object' ? (entry as { package?: unknown }).package : undefined;
    if (typeof name === 'string' && name !== '') addSets.push(typeof pkg === 'string' && pkg !== '' ? { name, package: pkg } : { name });
  }
  const removeSets = stringsOf(item.removeSets);
  return {
    extend: typeof item.extend === 'string' && item.extend ? item.extend : position,
    ...(addSets.length > 0 ? { addSets } : {}),
    ...(removeSets.length > 0 ? { removeSets } : {}),
    ...(typeof item.basedOn === 'string' && item.basedOn ? { basedOn: item.basedOn } : {}),
  };
}

/**
 * The next `position_extension` row: the row as authored (or none), one
 * change applied. `null` when the change leaves nothing to keep — both lists
 * empty — which the server refuses to store (ADR-0168 D3.2 rule 5): the row is
 * deleted instead, and the position is the app's declaration again.
 * `basedOn` is the app's version at the write (advice only), else the row's.
 */
export function nextExtension(
  current: PositionExtensionBody | null,
  position: string,
  change: ExtensionChange,
  basedOn: string | null,
): PositionExtensionBody | null {
  if (change.kind === 'restore-all') return null;
  let addSets = [...(current?.addSets ?? [])];
  let removeSets = [...(current?.removeSets ?? [])];
  switch (change.kind) {
    case 'add':
      if (!addSets.some((a) => a.name === change.name)) {
        addSets.push(change.package ? { name: change.name, package: change.package } : { name: change.name });
      }
      break;
    case 'drop-added':
      addSets = addSets.filter((a) => a.name !== change.name);
      break;
    case 'remove-app':
      if (!removeSets.includes(change.name)) removeSets.push(change.name);
      break;
    case 'restore-app':
      removeSets = removeSets.filter((n) => n !== change.name);
      break;
  }
  if (addSets.length === 0 && removeSets.length === 0) return null;
  const version = basedOn ?? current?.basedOn ?? null;
  return {
    extend: position,
    ...(addSets.length > 0 ? { addSets } : {}),
    ...(removeSets.length > 0 ? { removeSets } : {}),
    ...(version ? { basedOn: version } : {}),
  };
}

/**
 * The sets the position would distribute after `change`, predicted from the
 * served rows — for the save dialog's words only (what is added, what is
 * removed, which delegates lose reach). The write and its effect are the
 * server's.
 */
export function rowsAfter(adjustment: PositionAdjustment, change: ExtensionChange): AdjustedSetRow[] {
  const rows = adjustedSetRows(adjustment);
  switch (change.kind) {
    case 'add':
      return rows.some((r) => r.name === change.name)
        ? rows
        : [...rows, { name: change.name, origin: 'added', ...(change.package ? { package: change.package } : {}) }];
    case 'drop-added':
    case 'remove-app':
      return rows.filter((r) => r.name !== change.name);
    case 'restore-app': {
      const restored = adjustedSetRows({ ...adjustment, removedSets: adjustment.removedSets.filter((n) => n !== change.name) });
      return restored;
    }
    case 'restore-all':
      return adjustment.appPermissionSets.map((name) => ({ name, origin: 'app' as const }));
  }
}

/** What a change adds to and removes from the sets a position distributes, by name. */
export function changeSummary(before: readonly AdjustedSetRow[], after: readonly AdjustedSetRow[]): { added: string[]; removed: string[] } {
  const was = new Set(before.map((r) => r.name));
  const now = new Set(after.map((r) => r.name));
  return {
    added: after.filter((r) => !was.has(r.name)).map((r) => r.name),
    removed: before.filter((r) => !now.has(r.name)).map((r) => r.name),
  };
}

/**
 * [ADR-0168 D4 decision 5] The one supplemental set of a position, created by
 * 「添加权限」: `position_` + the position's name + `_extra`, a customer set
 * only this position uses, labelled 「〈岗位名〉· 补充权限」.
 */
export function supplementalSetName(position: string): string {
  return `position_${position}_extra`;
}

/** A single permission 「添加权限」 grants: one object, the operations, and the record scope. */
export type SingleOp = 'read' | 'create' | 'edit' | 'delete' | 'export';

export const SINGLE_OPS: readonly SingleOp[] = ['read', 'create', 'edit', 'delete', 'export'];

/** The record scopes the spec declares (`ObjectAccessScopeSchema`); `null`: the object's default decides. */
export type RecordScope = 'own' | 'own_and_reports' | 'unit' | 'unit_and_below' | 'company' | 'org';

export const RECORD_SCOPES: readonly RecordScope[] = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'];

export interface SinglePermission {
  object: string;
  ops: SingleOp[];
  scope: RecordScope | null;
}

const SINGLE_FLAG: Record<SingleOp, string> = {
  read: 'allowRead',
  create: 'allowCreate',
  edit: 'allowEdit',
  delete: 'allowDelete',
  export: 'allowExport',
};

/**
 * The supplemental set's `objects` with one single permission added: the
 * operations granted (never one taken away), reading implied by every other
 * operation, and the scope set on reading, and on writing when an edit or a
 * delete is granted. Every other object stays as it is.
 */
export function withSinglePermission(
  objects: Record<string, Record<string, unknown>> | undefined,
  grant: SinglePermission,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = { ...(objects ?? {}) };
  const row: Record<string, unknown> = { ...(out[grant.object] ?? {}) };
  const ops = new Set<SingleOp>(grant.ops);
  if (ops.size > 0) ops.add('read');
  for (const op of ops) row[SINGLE_FLAG[op]] = true;
  if (grant.scope) {
    if (ops.has('read')) row.readScope = grant.scope;
    if (ops.has('edit') || ops.has('delete')) row.writeScope = grant.scope;
  }
  out[grant.object] = row;
  return out;
}

/** The supplemental set's `objects` without one object's grants. */
export function withoutObject(
  objects: Record<string, Record<string, unknown>> | undefined,
  object: string,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = { ...(objects ?? {}) };
  delete out[object];
  return out;
}

/** The single permissions a supplemental set holds, one per object, in its order. */
export function singlePermissionsOf(set: ServedPermissionSet | undefined): SinglePermission[] {
  const objects = set?.objects && typeof set.objects === 'object' ? set.objects : {};
  const out: SinglePermission[] = [];
  for (const [object, perm] of Object.entries(objects)) {
    if (!perm || typeof perm !== 'object') continue;
    const ops = SINGLE_OPS.filter((op) => (perm as Record<string, unknown>)[SINGLE_FLAG[op]] === true);
    if (ops.length === 0) continue;
    const scope = (perm as Record<string, unknown>).readScope;
    out.push({ object, ops, scope: typeof scope === 'string' && (RECORD_SCOPES as readonly string[]).includes(scope) ? (scope as RecordScope) : null });
  }
  return out;
}

// ─── Delegated administrators who lose reach (ADR-0168 M3, S37 = A) ─────────

/** A set a position distributes, with the package it is read from when known. */
export interface DistributedSet {
  name: string;
  /** The holder; `undefined` when no single holder is known (judged by name, as the gate judges an unresolved one). */
  package?: string | null;
}

/** A delegate set that staffs a position today and would not after the change. */
export interface DelegateReachLoss {
  /** The delegate set carrying the `adminScope`. */
  delegateSet: string;
  /** The sets the position would distribute that its allowlist does not name. */
  offList: string[];
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * The holder a set name resolves to, read from package `from` (ADR-0150 D3):
 * that package's own set of the name, else the one holder that serves the
 * name; `undefined` when several do and none is `from`'s.
 */
export function holderOf(name: string, from: string | null, sets: readonly ServedPermissionSet[]): string | null | undefined {
  const named = sets.filter((s) => s.name === name);
  if (from !== null && named.some((s) => packageIdOf(s) === from)) return from;
  return named.length === 1 ? packageIdOf(named[0]) : undefined;
}

/** The sets an adjusted position's rows distribute, each with its holder as the catalog reads it. */
export function distributedSetsOf(
  rows: readonly AdjustedSetRow[],
  appPackage: string | null,
  sets: readonly ServedPermissionSet[],
): DistributedSet[] {
  return rows.map((row) => ({
    name: row.name,
    package: row.origin === 'added' && row.package ? row.package : holderOf(row.name, row.origin === 'app' ? appPackage : null, sets),
  }));
}

/**
 * [ADR-0168 M3] The delegated administrators a change takes out of reach. The
 * delegate gate (`assertAssignmentWrite`) lets a delegate place, edit or
 * remove a holder only when EVERY set the position distributes is on the
 * allowlist of the delegate set's `adminScope` (`assignablePermissionSets`,
 * each name read from the delegate set's own package), so a set added off a
 * delegate's list takes the position out of that delegate's reach — fail-closed
 * (S37 = A). Named here: each served delegate set with `manageAssignments`
 * whose allowlist covers the position before the change and not after.
 * The people holding each delegate set are not served to this page; the
 * dialog's typed slot carries them once a read serves them.
 */
export function delegatesLosingReach(
  before: readonly DistributedSet[],
  after: readonly DistributedSet[],
  sets: readonly ServedPermissionSet[],
): DelegateReachLoss[] {
  const out: DelegateReachLoss[] = [];
  for (const carrier of sets) {
    const scope = parseMaybeJson(carrier.adminScope);
    if (!scope || typeof scope !== 'object') continue;
    const s = scope as Record<string, unknown>;
    if (typeof s.businessUnit !== 'string' || s.manageAssignments !== true) continue;
    const allowlist = stringsOf(s.assignablePermissionSets);
    const from = packageIdOf(carrier);
    const allows = (set: DistributedSet): boolean => {
      if (!allowlist.includes(set.name)) return false;
      if (set.package === undefined) return true;
      const allowed = holderOf(set.name, from, sets);
      return allowed === undefined || allowed === set.package;
    };
    if (!before.every(allows)) continue;
    const offList = after.filter((set) => !allows(set)).map((set) => set.name);
    if (offList.length > 0) out.push({ delegateSet: carrier.name, offList });
  }
  return out;
}
