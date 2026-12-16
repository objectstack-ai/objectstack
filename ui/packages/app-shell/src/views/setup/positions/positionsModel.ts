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

import { EVERYONE_POSITION, GUEST_POSITION } from '@objectstack/spec/identity';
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
}

/**
 * The everyone anchor's rows of the suggestion record. A `confirmed` row
 * counts as an acceptance only with `deployment_decision` — the same reading
 * the server branches on (a `confirmed` row without it is one the deployment's
 * baseline names, which it refuses to dismiss).
 */
export function everyoneSuggestions(rows: readonly SuggestedBinding[]): EveryoneSuggestions {
  const out: EveryoneSuggestions = { pending: [], declined: [], accepted: new Map() };
  for (const row of rows) {
    if (row.anchor !== 'everyone') continue;
    if (row.status === 'pending') out.pending.push(row);
    else if (row.status === 'dismissed') out.declined.push(row);
    else if (row.status === 'confirmed' && row.deployment_decision === true) out.accepted.set(row.permission_set_name, row);
  }
  return out;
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
export type SummaryOp = 'read' | 'create' | 'edit' | 'delete';

const OP_FLAGS: Array<[SummaryOp, string]> = [
  ['read', 'allowRead'],
  ['create', 'allowCreate'],
  ['edit', 'allowEdit'],
  ['delete', 'allowDelete'],
];

/**
 * A set's object grants grouped by the capabilities granted, in the set's own
 * object order: `[{ objects: ['crm_account', 'crm_contact'], ops: ['read', …] }]`.
 * An object granting none of the four is left out. ONE set's grants, never a
 * merge of several.
 */
export function objectGrantGroups(set: ServedPermissionSet): Array<{ objects: string[]; ops: SummaryOp[] }> {
  const groups: Array<{ objects: string[]; ops: SummaryOp[] }> = [];
  const objects = set.objects && typeof set.objects === 'object' ? set.objects : {};
  for (const [object, perm] of Object.entries(objects)) {
    if (!perm || typeof perm !== 'object') continue;
    const ops = OP_FLAGS.filter(([, flag]) => (perm as Record<string, unknown>)[flag] === true).map(([op]) => op);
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
