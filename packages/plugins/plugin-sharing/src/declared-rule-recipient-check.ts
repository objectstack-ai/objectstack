// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The boot's recipient check for a DECLARED sharing rule: every grant the rule
 * made whose recipient the rule does not reach now is withdrawn.
 *
 * A stored rule is reconciled whole on every boot. A declared rule's records are
 * reconciled once per version (`declared-rule-backfill.ts`), because that reads
 * every record the rule matches. Its recipients are not part of its version, so
 * they are checked on every boot, and only they are: no record of the rule's
 * object is read, and no grant is created.
 *
 * ## Cost
 *
 * One grouped read answers who holds the rule's grants, per organization (its
 * rows are the distinct holders, not the grants). Each organization that has
 * holders then costs one expansion of the rule's recipient there, and a delete
 * per 200 holders to withdraw from. An organization with no grant of the rule
 * costs nothing. A `field` rule's recipients are named on each record and
 * follow that record's own writes, and a `user` rule's recipient is part of
 * its version, so neither is read at all.
 *
 * ## Failures
 *
 * A recipient that could not be expanded withdraws nothing in that
 * organization (the graph services refuse rather than answer "nobody"); every
 * other organization is still checked, and the first error is rethrown.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';

/** Recipients named by one `$in`, for portability across drivers. */
const DELETE_CHUNK = 200;

export interface DeclaredRuleRecipientCheckPort {
  /** Elevated grouped read of `sys_record_share`: the caller supplies the system context. */
  aggregate(query: Record<string, unknown>): Promise<unknown>;
  /** The rule's recipients, expanded inside the projection's organization. */
  expandRecipient(rule: SharingRuleRow): Promise<string[]>;
  /** The `sys_record_share` predicate of the grants one projection owns. */
  grantScope(rule: SharingRuleRow): Record<string, unknown>;
  deploymentWide(rule: SharingRuleRow): boolean;
  /** Elevated set-based delete on `sys_record_share`. */
  deleteGrants(where: Record<string, unknown>): Promise<void>;
  shouldStop?: () => boolean;
}

/**
 * Check one declared rule, given as its projections (one per organization it
 * is served in, or the one deployment-wide projection). Answers how many
 * recipients lost the rule's grants.
 */
export async function withdrawRetiredRecipientsOfDeclaredRule(
  port: DeclaredRuleRecipientCheckPort,
  projections: readonly SharingRuleRow[],
): Promise<number> {
  const first = projections[0];
  if (!first || first.recipient_type === 'field' || first.recipient_type === 'user') return 0;

  const groups = await port.aggregate({
    where: { source: 'rule', source_id: first.id },
    groupBy: ['organization_id', 'recipient_id'],
    aggregations: [{ function: 'count', field: 'recipient_id', alias: 'grants' }],
  });
  /** The holders of the rule's grants, by the organization the grants are stamped with. */
  const holders = new Map<string, Set<string>>();
  const everyHolder = new Set<string>();
  for (const row of Array.isArray(groups) ? groups as Array<Record<string, unknown>> : []) {
    if (row.recipient_id == null || row.recipient_id === '') continue;
    const recipient = String(row.recipient_id);
    const organization = String(row.organization_id ?? '');
    let set = holders.get(organization);
    if (!set) holders.set(organization, (set = new Set()));
    set.add(recipient);
    everyHolder.add(recipient);
  }

  let retired = 0;
  const failures: unknown[] = [];
  for (const projection of projections) {
    if (port.shouldStop?.()) break;
    const held = port.deploymentWide(projection) ? everyHolder : holders.get(String(projection.organization_id));
    if (!held || held.size === 0) continue;
    try {
      const reached = new Set(projection.active ? await port.expandRecipient(projection) : []);
      const stale = [...held].filter((recipient) => !reached.has(recipient));
      for (let i = 0; i < stale.length; i += DELETE_CHUNK) {
        await port.deleteGrants({
          ...port.grantScope(projection),
          recipient_id: { $in: stale.slice(i, i + DELETE_CHUNK) },
        });
      }
      retired += stale.length;
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
  return retired;
}
