/**
 * [#42596] The held permission sets whose row-level security narrows an
 * explained read: the `rls` layer's contributors.
 *
 * The `rls` layer's verdict alone cannot say that a set's row rule narrows
 * the read. Its composed filter also carries the tenant wall (Layer 0), so it
 * reads `narrows` on every organization-scoped object. A reader that wants to
 * say "only the rows the X set's row rule admits" needs the set itself, which
 * this module names.
 *
 * The question is answered from the SAME collection the read door compiles
 * Layer 1 from (`collectRLSPolicies`, handed in as {@link RowRuleCollector}):
 * a set contributes when one of its own authored policies is in that
 * collection. A policy the collection supplies from elsewhere (an object's
 * declared `defaultRowScope`) names no set, so it adds no contributor here;
 * the layer's `detail` already names that source.
 *
 * Whether that collection is asked for at all is the door's decision too: for a
 * holder of View All the door skips it on some objects and keeps it on the
 * rest, and the engine asks `rowRulesSkippedForSuperuser`
 * (`superuser-row-rule-skip.ts`), the function the door asks (#44927).
 *
 * Read class only (`read`, `export`). A write's Layer 1 is not the collection
 * as collected: the platform floor can be dropped for the object's write
 * model and an empty write class derives its scope from the read narrowing,
 * so naming sets from the raw write collection could name a set that does not
 * narrow the write. A write question keeps an empty contributor list.
 */
import type { PermissionSet, RowLevelSecurityPolicy } from '@objectstack/spec/security';

/** The plugin's `collectRLSPolicies` for one explained principal: the policies Layer 1 compiles from. */
export type RowRuleCollector = (
  sets: PermissionSet[],
  object: string,
  engineOperation: string,
  context: any,
) => readonly RowLevelSecurityPolicy[];

/** The explained operations whose row story is the read collection itself. */
export function rowRuleSetsApply(operation: string): boolean {
  return operation === 'read' || operation === 'export';
}

/**
 * The names of the sets, in held order and each once, that authored a policy
 * the collection holds. Matched by identity: the collection pushes each
 * set's own policy objects, so a policy two sets spell alike is credited only
 * to the set whose object was collected.
 */
export function rowRuleSetNames(sets: readonly PermissionSet[], collected: readonly RowLevelSecurityPolicy[]): string[] {
  if (collected.length === 0) return [];
  const held = new Set<RowLevelSecurityPolicy>(collected);
  const names: string[] = [];
  for (const set of sets) {
    if (names.includes(set.name)) continue;
    if ((set.rowLevelSecurity ?? []).some((policy) => held.has(policy))) names.push(set.name);
  }
  return names;
}
