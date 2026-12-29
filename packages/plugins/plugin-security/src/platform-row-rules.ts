// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46586] The objects whose rows the PLATFORM's own rules decide: accounts,
 * sign-ins and the other tables it ships a read rule for.
 *
 * A pending approval step sets aside the row rules of the permission sets a
 * person holds. The platform's own rules on these objects are not such a rule
 * and stay as they are, in every tenancy posture.
 *
 * Told by origin, never by a name prefix: a rule in one of the sets the
 * platform ships ({@link defaultPermissionSets}), or the default row scope of
 * an object whose `managedBy` says that its rows are not modelled by a tenant.
 * An app object that says so keeps its own scope too: it reads less, not more.
 */

import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { objectDefaultRowScopePolicy } from './object-default-row-scope.js';

const READ_CLASSES: ReadonlySet<string> = new Set(['select', 'all']);

/** The objects a shipped set carries a read rule for; the wildcard names no object. */
const RULED_BY_SHIPPED_SETS: ReadonlySet<string> = new Set(
  defaultPermissionSets.flatMap((set) => (set.rowLevelSecurity ?? [])
    .filter((rule) => rule.object !== '*' && READ_CLASSES.has(String(rule.operation)))
    .map((rule) => rule.object)),
);

/** Does a rule of the platform's own decide which rows of `object` a person reads? */
export function platformRulesRowsOf(object: string, schema: unknown): boolean {
  if (RULED_BY_SHIPPED_SETS.has(object)) return true;
  const managedBy = (schema as { managedBy?: unknown } | null | undefined)?.managedBy;
  return typeof managedBy === 'string' && managedBy !== 'platform' && objectDefaultRowScopePolicy(object, schema) !== null;
}
