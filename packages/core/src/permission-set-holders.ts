// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D2/D9, #31698] Two package holders of one PERMISSION SET name.
 *
 * A permission set is identified by `(package, name)` (ADR-0150 D2), so two
 * packages may each hold a set of one name once their namespaces give the two
 * sets two addresses — the namespace narrowing of the one-holder rule (D9).
 * This module is the ONE predicate that judges such a pair. Both doors that
 * admit a set's name ask it, and nothing else spells it:
 *
 *  - the install gate (`@objectstack/objectql` registry: the package door and
 *    the item seam of the security-catalog name rule);
 *  - the metadata save door (`@objectstack/metadata-protocol`,
 *    `permissionSetNameCollisionRefusal`: a save, publish or restore).
 *
 * Stricter than the sibling `namespacedHoldersMeet` (`@objectstack/spec`),
 * which the other narrowed types read, in two ways (the card's Q2 = A and the
 * epic's stance on the platform's names):
 *
 *  1. a holder in a SHAREABLE platform namespace (`base`, `system`, `sys`)
 *     meets every holder: the platform's sets are what grants and anchors name
 *     by bare spelling across the deployment, so none gets a second holder;
 *  2. a name the platform requests by spelling ({@link isPlatformRequestedBareName},
 *     `guest_portal`) keeps one holder, whatever the namespaces;
 *  3. [ADR-0150 D3, maintainer ruling 2026-12-11] a name some reader resolves
 *     with NO caller keeps one holder, whatever the namespaces: a set every
 *     member receives by default (`isDefault`, bound to or suggested for the
 *     `everyone` / `guest` anchors) and a name a grant naming no package
 *     carries, as D3 already keeps a name the platform requests by spelling.
 *     Each door reads those uses ({@link CallerlessPermissionSetUse}) and
 *     hands the answer in as `callerless`.
 *
 * Otherwise as the sibling: a package with no namespace has no address of its
 * own, and two packages of one namespace (its co-owners) share one.
 */

import { isPlatformRequestedBareName } from './package-scoped-resolution.js';
import type { SecurityCatalogType } from './security/security-catalog.js';

/**
 * The namespaces any number of packages may share by design (ADR-0048 Phase 1
 * — the registry's `isShareableNamespace`: the FQN-exempt reserved namespaces
 * plus the kernel's `sys`). Spelt here because `@objectstack/core` may not
 * import the registry; `protocol-permission-set-name-registry-reading.test.ts` holds the
 * two equal.
 */
export const PERMISSION_SET_SHARED_NAMESPACES: ReadonlySet<string> = Object.freeze(new Set(['base', 'system', 'sys'])) as ReadonlySet<string>;

/**
 * Do an incoming package and a package already holding the permission-set
 * `name` MEET — so that the incoming one is refused as a second holder?
 *
 * They do NOT meet (both may hold the name, each its own set) only when both
 * declare a namespace, neither namespace is shareable, the two differ, and the
 * name is not one the platform requests by spelling, and `callerless` is not
 * set (the door found a use that resolves the name with no caller,
 * {@link CallerlessPermissionSetUse}). Judges package holders
 * alone: the environment's own set and a built-in name are refused by each
 * door as before, whatever this answers.
 */
export function permissionSetHoldersMeet(
  incomingNamespace: string | undefined,
  holderNamespace: string | undefined,
  name: string,
  callerless: boolean = false,
): boolean {
  if (callerless) return true;
  if (isPlatformRequestedBareName('permission', name)) return true;
  if (!incomingNamespace || !holderNamespace) return true;
  if (PERMISSION_SET_SHARED_NAMESPACES.has(incomingNamespace) || PERMISSION_SET_SHARED_NAMESPACES.has(holderNamespace)) return true;
  return incomingNamespace === holderNamespace;
}

/**
 * [#46475, ADR-0150 D3] Whose a stored row of NO PACKAGE is: THE one rule, for
 * the registry's reading of a name (what a grant reads) and for the metadata
 * save door ({@link packagelessRowStandsAgainst}).
 *
 * It is the environment's own item (`null`), unless a package SHIPS the name
 * in code: then it customizes that package's item, and the item of none
 * (`undefined`) when several ship it.
 *
 * A package that has only STORED a row of the name is no part of the question.
 * The save door used to count those rows, and took the row of no package for
 * the one package's that had stored a set beside it, so the save of a third
 * package landed or was refused by a row that had nothing to do with it, a
 * disabled package's included.
 *
 * @param shippedBy - The packages that ship the name in code.
 */
export function packagelessRowOwner(shippedBy: readonly string[]): string | null | undefined {
  if (shippedBy.length === 0) return null;
  return shippedBy.length === 1 ? shippedBy[0] : undefined;
}

/**
 * [#46475] Does the row of no package stand against a save of the name by the
 * package `writer`, as another holder of it?
 *
 * Not when `writer` has STORED a set of the name already: the save edits that
 * row, in `writer`'s own slot, and brings no new holder. That also covers the
 * row a save naming no package once left beside its package's own (#23165):
 * nothing in the stored row tells it from the environment's own set, and it
 * need not be told. Otherwise it stands, unless it is `writer`'s own
 * customization ({@link packagelessRowOwner}).
 *
 * @param holders.shippedBy - The packages that ship the name in code.
 * @param holders.storedBy - The packages with a stored row of the name.
 */
export function packagelessRowStandsAgainst(
  writer: string,
  holders: { readonly shippedBy: readonly string[]; readonly storedBy: ReadonlySet<string> },
): boolean {
  return !holders.storedBy.has(writer) && packagelessRowOwner(holders.shippedBy) !== writer;
}

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] One reason a permission-set name
 * is resolved with NO caller, so that it keeps one holder whatever the
 * namespaces ({@link permissionSetHoldersMeet}'s `callerless`):
 *
 *  - `default-set` — a holder declares its set of the name `isDefault: true`:
 *    a set every member receives by default, suggested for the `everyone`
 *    anchor. `packageId` is the declaring package; `null` is the declaration
 *    arriving at the door (the incoming package's, or the body a save writes).
 *  - `anchor` — the `everyone` or `guest` audience anchor names the set in its
 *    definition.
 *  - `added-set` — the customer's difference on the app position `position`
 *    (`position_extension`, ADR-0168 D3.2) adds the set with no package, so
 *    the set is read as the environment's reference, a caller with no package
 *    (`positionGrantedSets`, `position-granted-sets.ts`).
 *  - `packageless-grants` — stored grants (`sys_user_permission_set`) name the
 *    set with no package column; `rows` are the ids of a bounded handful of
 *    them, and `more` (present only when above zero) counts the others.
 */
export type CallerlessPermissionSetUse =
  | { readonly kind: 'default-set'; readonly packageId: string | null }
  | { readonly kind: 'anchor'; readonly anchor: string }
  | { readonly kind: 'added-set'; readonly position: string }
  | { readonly kind: 'packageless-grants'; readonly rows: readonly string[]; readonly more?: number };

/**
 * Row ids printed per refusal, and the most ids the binding below keeps per
 * name; the count is always complete.
 */
const GRANT_ROWS_NAMED = 10;

/**
 * The sentence a refusal or the boot report states for the uses of `name`,
 * or `''` when it has none: why the name keeps one holder.
 */
export function describeCallerlessPermissionSetUses(name: string, uses: readonly CallerlessPermissionSetUse[]): string {
  if (uses.length === 0) return '';
  const parts: string[] = [];
  const declarers = uses.filter((u): u is Extract<CallerlessPermissionSetUse, { kind: 'default-set' }> => u.kind === 'default-set');
  if (declarers.length > 0) {
    const named = [...new Set(declarers.map((u) => (u.packageId === null ? 'the incoming declaration' : `package "${u.packageId}"`)))];
    parts.push(`it is a set every member receives by default (isDefault, declared by ${named.join(' and ')})`);
  }
  const anchors = [...new Set(uses.filter((u): u is Extract<CallerlessPermissionSetUse, { kind: 'anchor' }> => u.kind === 'anchor').map((u) => u.anchor))];
  if (anchors.length > 0) parts.push(`the ${anchors.map((a) => `\`${a}\``).join(' and ')} anchor${anchors.length === 1 ? '' : 's'} bind${anchors.length === 1 ? 's' : ''} it`);
  const adjusted = [...new Set(uses.filter((u): u is Extract<CallerlessPermissionSetUse, { kind: 'added-set' }> => u.kind === 'added-set').map((u) => u.position))];
  if (adjusted.length > 0) {
    const one = adjusted.length === 1;
    parts.push(`the adjustment${one ? '' : 's'} of the ${adjusted.map((p) => `\`${p}\``).join(' and ')} position${one ? '' : 's'} add${one ? 's' : ''} it with no package`);
  }
  const grants = uses.filter((u): u is Extract<CallerlessPermissionSetUse, { kind: 'packageless-grants' }> => u.kind === 'packageless-grants');
  const rows = grants.flatMap((u) => [...u.rows]);
  const count = rows.length + grants.reduce((sum, u) => sum + (u.more ?? 0), 0);
  if (count > 0) {
    const listed = rows.slice(0, GRANT_ROWS_NAMED);
    const others = count - listed.length;
    const named = listed.length > 0 ? `sys_user_permission_set ${listed.join(', ')}${others > 0 ? `, and ${others} more` : ''}` : 'sys_user_permission_set';
    parts.push(`${count} grant${count === 1 ? '' : 's'} naming no package carr${count === 1 ? 'ies' : 'y'} it (${named})`);
  }
  return `The permission set "${name}" is read with no package — ${parts.join('; ')} — so it keeps one holder, `
    + 'whatever the namespaces (ADR-0150 D3).';
}

/**
 * The stored grants naming one set with no package column: the ids of at most
 * {@link GRANT_ROWS_NAMED} of them, and how many more there are.
 */
interface PackagelessGrantRows {
  readonly ids: Set<string>;
  unlisted: number;
}

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The stored grants that name a
 * permission set with no package column, by set name — bound to an engine
 * (and its registry) by the security plugin, which reads the grant store; the
 * registry's install doors and the metadata save door read it through
 * {@link packagelessGrantRowCount} and {@link packagelessGrantRowsNaming}.
 * Bounded per name: a handful of ids and a count, never every row. Keyed
 * weakly, so a disposed engine leaves nothing behind.
 */
const packagelessGrantRowsByTarget = new WeakMap<object, Map<string, PackagelessGrantRows>>();

/** The engine and its registry: every object a reader may hold. */
function grantRowTargets(engine: unknown): object[] {
  if (!engine || typeof engine !== 'object') return [];
  const targets: object[] = [engine];
  const registry = (engine as { registry?: unknown }).registry;
  if (registry && typeof registry === 'object') targets.push(registry);
  return targets;
}

/** The one map {@link bindPackagelessGrantPermissionSets} bound for `engine`, shared by its registry. */
function grantRowsOf(engine: unknown): Map<string, PackagelessGrantRows> | undefined {
  for (const target of grantRowTargets(engine)) {
    const bound = packagelessGrantRowsByTarget.get(target);
    if (bound) return bound;
  }
  return undefined;
}

/** Drop `name`'s entry once it lists no id and counts no other row. */
function forgetWhenEmpty(rows: Map<string, PackagelessGrantRows>, name: string): void {
  const entry = rows.get(name);
  if (entry && entry.ids.size === 0 && entry.unlisted <= 0) rows.delete(name);
}

/**
 * Bind, whole, the stored grants naming each set with no package to `engine`
 * and its registry: `rowsByName` maps a set name to some of its grant row ids,
 * and `countsByName`, where it names the set, to how many such grants there
 * are in all (never fewer than the ids). At most {@link GRANT_ROWS_NAMED} ids
 * are kept per name; the rest are counted. Returns `false` when `engine` is no
 * object.
 */
export function bindPackagelessGrantPermissionSets(
  engine: unknown,
  rowsByName: ReadonlyMap<string, Iterable<string>>,
  countsByName?: ReadonlyMap<string, number>,
): boolean {
  const targets = grantRowTargets(engine);
  if (targets.length === 0) return false;
  const rows = new Map<string, PackagelessGrantRows>();
  for (const name of new Set([...rowsByName.keys(), ...(countsByName?.keys() ?? [])])) {
    if (name === '') continue;
    const all = new Set(rowsByName.get(name) ?? []);
    const ids = new Set([...all].slice(0, GRANT_ROWS_NAMED));
    const counted = countsByName?.get(name);
    const total = Math.max(all.size, typeof counted === 'number' && Number.isFinite(counted) ? Math.floor(counted) : 0);
    if (total > 0) rows.set(name, { ids, unlisted: total - ids.size });
  }
  for (const target of targets) packagelessGrantRowsByTarget.set(target, rows);
  return true;
}

/**
 * Record one grant row: `name` with no package column notes it under `name`;
 * any other answer (a package column, a blank name, `undefined` for a deleted
 * row) forgets it. `before`, when the writer knows it, is the set the row
 * named with no package column before this write (`undefined`: none, or a new
 * row) — what forgets a row counted but not listed. A row it cannot place
 * stays counted until the next bind: the binding errs toward keeping a name to
 * one holder. A no-op until {@link bindPackagelessGrantPermissionSets} bound
 * the engine.
 */
export function notePackagelessGrantRow(
  engine: unknown,
  rowId: string,
  name: string | undefined,
  before?: { readonly name: string | undefined },
): void {
  const rows = grantRowsOf(engine);
  if (!rows || rowId === '') return;
  const now = name === '' ? undefined : name;
  let listedUnder: string | undefined;
  for (const [held, entry] of rows) {
    if (entry.ids.has(rowId)) { listedUnder = held; break; }
  }
  if (listedUnder !== undefined) {
    if (listedUnder === now) return;
    rows.get(listedUnder)!.ids.delete(rowId);
    forgetWhenEmpty(rows, listedUnder);
  } else if (before?.name !== undefined && before.name !== '' && rows.has(before.name)) {
    // A row counted but not listed: the write moved it off its set, or kept it there.
    if (before.name === now) return;
    const entry = rows.get(before.name)!;
    if (entry.unlisted > 0) entry.unlisted -= 1;
    forgetWhenEmpty(rows, before.name);
  }
  if (now === undefined) return;
  let entry = rows.get(now);
  if (!entry) rows.set(now, entry = { ids: new Set(), unlisted: 0 });
  if (entry.ids.size < GRANT_ROWS_NAMED) entry.ids.add(rowId);
  else entry.unlisted += 1;
}

/**
 * The ids of the stored grants naming `name` with no package column that the
 * binding lists (at most a handful), sorted, as bound to `target` (an engine
 * or its registry); `[]` when none is, or nothing is bound.
 * {@link packagelessGrantRowCount} counts them all.
 */
export function packagelessGrantRowsNaming(target: unknown, name: string): string[] {
  const rows = target && typeof target === 'object' ? packagelessGrantRowsByTarget.get(target) : undefined;
  return [...(rows?.get(name)?.ids ?? [])].sort();
}

/**
 * How many stored grants name `name` with no package column, as bound to
 * `target` (an engine or its registry): the listed ids and the counted rest.
 * `0` when none does, or nothing is bound.
 */
export function packagelessGrantRowCount(target: unknown, name: string): number {
  const rows = target && typeof target === 'object' ? packagelessGrantRowsByTarget.get(target) : undefined;
  const entry = rows?.get(name);
  return entry ? entry.ids.size + Math.max(0, entry.unlisted) : 0;
}

/** One permission-set name resolved with no caller that two or more packages already hold. */
export interface CallerlessPermissionSetDoubleHolder {
  readonly name: string;
  /** Every package holder, sorted. */
  readonly packageIds: readonly string[];
  /** Why the name keeps one holder. */
  readonly uses: readonly CallerlessPermissionSetUse[];
}

/** What {@link findCallerlessPermissionSetDoubleHolders} reads, by name — the registry's members. */
interface DoubleHolderRegistry {
  packageHeldSecurityCatalogNames(): Array<{ catalogType: SecurityCatalogType; name: string; packageIds: string[] }>;
  callerlessPermissionSetUses(name: string): CallerlessPermissionSetUse[];
}

/**
 * Every permission-set name resolved with no caller that two or more packages
 * already hold — what the boot report names (the deployment admitted them
 * before the rule, or at the cold boot, which judges nothing). Read-only, sorted
 * by name; `[]` for a registry that cannot answer.
 */
export function findCallerlessPermissionSetDoubleHolders(registry: unknown): CallerlessPermissionSetDoubleHolder[] {
  const r = registry as Partial<DoubleHolderRegistry> | null | undefined;
  if (typeof r?.packageHeldSecurityCatalogNames !== 'function' || typeof r.callerlessPermissionSetUses !== 'function') return [];
  const out: CallerlessPermissionSetDoubleHolder[] = [];
  for (const { catalogType, name, packageIds } of r.packageHeldSecurityCatalogNames()) {
    if (catalogType !== 'permission' || packageIds.length < 2) continue;
    const uses = r.callerlessPermissionSetUses(name);
    if (uses.length > 0) out.push({ name, packageIds: [...packageIds].sort(), uses });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
