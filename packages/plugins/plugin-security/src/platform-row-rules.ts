// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46586] The objects whose rows the PLATFORM's own rules decide: accounts,
 * sign-ins, teams, invitations, audit records, a person's own preferences and
 * messages, and the other tables it ships a read rule or a row scope for.
 *
 * A pending approval step sets aside the row rules of the permission sets a
 * person holds. The platform's own rules on these objects are not such a rule
 * and stay as they are, in every tenancy posture.
 *
 * Told by origin: a rule in one of the sets the platform ships
 * ({@link defaultPermissionSets}), or the default row scope of a platform
 * object, by the one spelling of that test (`isPlatformObjectSchema`). The
 * default scope of an app's own object is a row rule like any other, whoever
 * fills the object (`managedBy`).
 */

import { isPlatformObjectSchema } from '@objectstack/spec/data';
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
  return isPlatformObjectSchema(schema) && objectDefaultRowScopePolicy(object, schema) !== null;
}
