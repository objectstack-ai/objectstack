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
 *     carries. Such a reader asks the name alone, so a second holder would
 *     leave it refused as ambiguous and the grant would confer nothing. Each
 *     door reads those uses ({@link CallerlessPermissionSetUse}) and hands the
 *     answer in as `callerless`.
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
 *  - `packageless-grants` — stored grants (`sys_user_permission_set`) name the
 *    set with no package column; `rows` are their ids.
 */
export type CallerlessPermissionSetUse =
  | { readonly kind: 'default-set'; readonly packageId: string | null }
  | { readonly kind: 'anchor'; readonly anchor: string }
  | { readonly kind: 'packageless-grants'; readonly rows: readonly string[] };

/** Row ids printed per refusal; the count is always complete. */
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
  const rows = uses.flatMap((u) => (u.kind === 'packageless-grants' ? [...u.rows] : []));
  if (rows.length > 0) {
    const shown = rows.slice(0, GRANT_ROWS_NAMED).join(', ');
    parts.push(`${rows.length} grant${rows.length === 1 ? '' : 's'} naming no package carr${rows.length === 1 ? 'ies' : 'y'} it `
      + `(sys_user_permission_set ${shown}${rows.length > GRANT_ROWS_NAMED ? `, and ${rows.length - GRANT_ROWS_NAMED} more` : ''})`);
  }
  return `The permission set "${name}" is resolved with no package — ${parts.join('; ')} — so it keeps one holder, `
    + 'whatever the namespaces: with two, every such reader is refused as ambiguous and grants nothing.';
}

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The stored grants that name a
 * permission set with no package column, by set name — bound to an engine
 * (and its registry) by the security plugin, which reads the grant store; the
 * registry's install doors and the metadata save door read it through
 * {@link packagelessGrantRowsNaming}. Keyed weakly, so a disposed engine
 * leaves nothing behind.
 */
const packagelessGrantRowsByTarget = new WeakMap<object, Map<string, Set<string>>>();

/** The engine and its registry: every object a reader may hold. */
function grantRowTargets(engine: unknown): object[] {
  if (!engine || typeof engine !== 'object') return [];
  const targets: object[] = [engine];
  const registry = (engine as { registry?: unknown }).registry;
  if (registry && typeof registry === 'object') targets.push(registry);
  return targets;
}

/** The one map {@link bindPackagelessGrantPermissionSets} bound for `engine`, shared by its registry. */
function grantRowsOf(engine: unknown): Map<string, Set<string>> | undefined {
  for (const target of grantRowTargets(engine)) {
    const bound = packagelessGrantRowsByTarget.get(target);
    if (bound) return bound;
  }
  return undefined;
}

/**
 * Bind, whole, the stored grants naming each set with no package (`rowsByName`:
 * set name → grant row ids) to `engine` and its registry. Returns `false` when
 * `engine` is no object.
 */
export function bindPackagelessGrantPermissionSets(engine: unknown, rowsByName: ReadonlyMap<string, Iterable<string>>): boolean {
  const targets = grantRowTargets(engine);
  if (targets.length === 0) return false;
  const rows = new Map<string, Set<string>>();
  for (const [name, ids] of rowsByName) {
    const set = new Set(ids);
    if (name !== '' && set.size > 0) rows.set(name, set);
  }
  for (const target of targets) packagelessGrantRowsByTarget.set(target, rows);
  return true;
}

/**
 * Record one grant row: `name` with no package column notes it under `name`;
 * any other answer (a package column, a blank name, `undefined` for a deleted
 * row) forgets it. A no-op until {@link bindPackagelessGrantPermissionSets}
 * bound the engine.
 */
export function notePackagelessGrantRow(engine: unknown, rowId: string, name: string | undefined): void {
  const rows = grantRowsOf(engine);
  if (!rows || rowId === '') return;
  for (const [held, ids] of rows) {
    if (held !== name && ids.delete(rowId) && ids.size === 0) rows.delete(held);
  }
  if (name === undefined || name === '') return;
  let ids = rows.get(name);
  if (!ids) rows.set(name, ids = new Set());
  ids.add(rowId);
}

/**
 * The ids of the stored grants naming `name` with no package column, sorted,
 * as bound to `target` (an engine or its registry); `[]` when none is, or
 * nothing is bound.
 */
export function packagelessGrantRowsNaming(target: unknown, name: string): string[] {
  const rows = target && typeof target === 'object' ? packagelessGrantRowsByTarget.get(target) : undefined;
  return [...(rows?.get(name) ?? [])].sort();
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
