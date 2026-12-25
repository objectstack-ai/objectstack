// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The groups an `approval` node's approvers carry (`approvers[].group`), in
 * the order written: the texts a `flows.<flow>.approvals.<node_id>.groups.<group>`
 * translation is keyed by. One reading, for the walk that asks for the keys and
 * the rule that refuses one naming no group.
 */
export function approvalGroupsOf(config: unknown): Set<string> {
  const approvers = (config as { approvers?: unknown } | null | undefined)?.approvers;
  const groups = new Set<string>();
  for (const approver of Array.isArray(approvers) ? approvers : []) {
    const group = (approver as { group?: unknown } | null)?.group;
    if (typeof group === 'string' && group.length > 0) groups.add(group);
  }
  return groups;
}
