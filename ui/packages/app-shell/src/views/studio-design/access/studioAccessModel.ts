// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's Access group, as data (objectstack#41283): the pure readings its
 * permission-set pages draw by, pinned without a render.
 *
 * What is the platform's and only asked here:
 *  - which bit keeps a set out of 全体成员 — `anchorGuardOf` over
 *    `@objectstack/spec/security`'s `anchorForbiddenBitOf`, the predicate the
 *    runtime asks before it lets an accepted suggestion grant
 *    (`readAcceptedEveryoneSets`, ADR-0090 D7). The switch is refused on the
 *    same verdict, so a suggestion the editor lets through is one the
 *    runtime would honour once accepted;
 *  - what a suggestion is — `isDefault` on a package's set (ADR-0090 D5): an
 *    install-time suggestion an administrator accepts in Setup, never a
 *    binding made here;
 *  - the delegated-admin scope — the spec's `adminScope` as it is stored.
 *
 * Everything else is presentation: the order, the labels, which of the
 * package's positions name a set.
 */

import type { AnchorForbiddenBit } from '@objectstack/spec/security';
import { anchorGuardOf, isValidSetName, type SetDefinition } from '../../setup/permission-sets/permissionSetsModel.js';
import type { StudioAccessItem } from './useStudioAccessSets.js';

/** An item's display label: its label, else its name. */
export function accessLabelOf(item: Pick<StudioAccessItem, 'name' | 'body' | 'text'>): string {
  const { label } = item.text ?? item.body;
  return typeof label === 'string' && label.trim() ? label : item.name;
}

/** An item's description, trimmed; `''` when it has none. */
export function accessDescriptionOf(item: Pick<StudioAccessItem, 'body' | 'text'>): string {
  const d = (item.text ?? item.body).description;
  return typeof d === 'string' ? d.trim() : '';
}

/** The package's sets in the list's order: by label, then name. */
export function orderAccessItems(items: readonly StudioAccessItem[]): StudioAccessItem[] {
  return [...items].sort((a, b) => accessLabelOf(a).localeCompare(accessLabelOf(b)) || a.name.localeCompare(b.name));
}

/** The default permission sets a position names (`permissionSets`). */
export function positionSetNames(position: { body: Record<string, unknown> }): string[] {
  const raw = position.body.permissionSets;
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s !== '') : [];
}

/** The package's positions that name `set` among their default permission sets, in the list's order. */
export function packagePositionsUsing(set: string, positions: readonly StudioAccessItem[]): StudioAccessItem[] {
  return orderAccessItems(positions.filter((p) => positionSetNames(p).includes(set)));
}

/** Whether the set is suggested for everyone (`isDefault`). */
export function isSuggested(definition: { isDefault?: unknown } | Record<string, unknown>): boolean {
  return (definition as { isDefault?: unknown }).isDefault === true;
}

/** The definition with the suggestion on or off. Off removes the key, the schema's default. */
export function withSuggestion(definition: SetDefinition, on: boolean): SetDefinition {
  const next: SetDefinition = { ...definition };
  if (on) next.isDefault = true;
  else delete next.isDefault;
  return next;
}

/**
 * Why the set may not be suggested for everyone: the bit the `everyone`
 * anchor forbids, or `null` when it may. The runtime's own verdict
 * (module doc); app-declared capabilities are excused as it excuses them.
 */
export function suggestionBlockOf(definition: unknown, declaredCapabilities: readonly string[]): AnchorForbiddenBit | null {
  return anchorGuardOf(definition, ['everyone'], declaredCapabilities)?.bit ?? null;
}

/**
 * The definition after an edit, with the suggestion turned off when the edit
 * gave a suggested set a bit the anchor forbids (the mockup's
 * 「含高权限，已取消建议给全体成员」), and the bit that did it; else the edit as is.
 */
export function afterEdit(
  next: SetDefinition,
  declaredCapabilities: readonly string[],
): { definition: SetDefinition; turnedOff: AnchorForbiddenBit | null } {
  if (!isSuggested(next)) return { definition: next, turnedOff: null };
  const bit = suggestionBlockOf(next, declaredCapabilities);
  return bit ? { definition: withSuggestion(next, false), turnedOff: bit } : { definition: next, turnedOff: null };
}

// ─── Positions ─────────────────────────────────────────────────────────────

/** Whether the position may be delegated (`delegatable`, default `false`). */
export function isDelegatable(definition: Record<string, unknown>): boolean {
  return definition.delegatable === true;
}

/** The position with `delegatable` on, or off (the key removed: the schema's default). */
export function withDelegatable(definition: Record<string, unknown>, on: boolean): Record<string, unknown> {
  const next = { ...definition };
  if (on) next.delegatable = true;
  else delete next.delegatable;
  return next;
}

/** The position with `sets` as its default permission sets, in that order, each once. */
export function withPositionSets(definition: Record<string, unknown>, sets: readonly string[]): Record<string, unknown> {
  return { ...definition, permissionSets: [...new Set(sets)] };
}

/** The position with `label` and `description` (an empty description removes the key). */
export function withPositionText(definition: Record<string, unknown>, label: string, description: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...definition, label };
  if (description) next.description = description;
  else delete next.description;
  return next;
}

// ─── Delegated admin ───────────────────────────────────────────────────────

/** The delegated-admin scope as the editor reads and writes it (the spec's `adminScope`, current keys only). */
export interface AdminScopeDraft {
  businessUnit: string;
  includeSubtree: boolean;
  manageAssignments: boolean;
  assignablePermissionSets: string[];
}

/** The set's delegated-admin scope, or `null` when it has none. Defaults are the schema's. */
export function adminScopeOf(definition: Record<string, unknown>): AdminScopeDraft | null {
  const raw = definition.adminScope;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const scope = raw as Record<string, unknown>;
  return {
    businessUnit: typeof scope.businessUnit === 'string' ? scope.businessUnit : '',
    includeSubtree: scope.includeSubtree !== false,
    manageAssignments: scope.manageAssignments === true,
    assignablePermissionSets: Array.isArray(scope.assignablePermissionSets)
      ? scope.assignablePermissionSets.filter((s): s is string => typeof s === 'string' && s !== '')
      : [],
  };
}

/**
 * The definition with `scope` as its delegated-admin scope, or without one
 * (`null`). Keys the editor does not show are kept as stored, so a scope is
 * never narrowed by being opened here.
 */
export function withAdminScope(definition: SetDefinition, scope: AdminScopeDraft | null): SetDefinition {
  const next: SetDefinition = { ...definition };
  if (!scope) {
    delete next.adminScope;
    return next;
  }
  const prior =
    definition.adminScope && typeof definition.adminScope === 'object' && !Array.isArray(definition.adminScope)
      ? (definition.adminScope as Record<string, unknown>)
      : {};
  next.adminScope = {
    ...prior,
    businessUnit: scope.businessUnit,
    includeSubtree: scope.includeSubtree,
    manageAssignments: scope.manageAssignments,
    assignablePermissionSets: [...scope.assignablePermissionSets],
  };
  return next;
}

// ─── New set ───────────────────────────────────────────────────────────────

/**
 * The system name a new set or position is offered, from its label: the package's
 * namespace and the label's latin words (`repair_warehouse`), else a short
 * random stem. The author may change it before creating.
 */
export function accessSetSystemName(
  label: string,
  namespace: string | null,
  random: () => number = Math.random,
  fallbackPrefix = 'permset_',
): string {
  const words = label
    .normalize('NFKD')
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  const stem =
    words && words.length > 0 ? words.join('_').slice(0, 40) : Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  const prefix = namespace && /^[a-z][a-z0-9_]*$/.test(namespace) ? `${namespace}_` : fallbackPrefix;
  const name = `${prefix}${stem}`;
  return /^[a-z]/.test(name) ? name : `p_${name}`;
}

export { isValidSetName };
