// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { canonicalApproverType } from '@objectstack/spec/automation';

/**
 * The groups an `approval` node's request can show by the text the flow writes
 * (`group`), in the order written: the texts a
 * `flows.<flow>.approvals.<node_id>.groups.<group>` translation is keyed by.
 * One reading, for the walk that asks for the keys and the rule that refuses
 * one naming no group.
 *
 * `fallbackApprovers` count: under `onEmptyApprovers: 'fallback'` the request
 * opens on them, tagged with their groups like the first list.
 *
 * An `expression` approver that expands its results (`resolveAs` a department,
 * position or team) does not count: each result forms a group of its own,
 * keyed `<group>:<result>`, so the written text alone names none.
 */
export function approvalGroupsOf(config: unknown): Set<string> {
  const { approvers, fallbackApprovers } = (config ?? {}) as { approvers?: unknown; fallbackApprovers?: unknown };
  const groups = new Set<string>();
  for (const list of [approvers, fallbackApprovers]) {
    for (const entry of Array.isArray(list) ? list : []) {
      const approver = entry as { type?: unknown; group?: unknown; resolveAs?: unknown } | null;
      const group = approver?.group;
      if (typeof group !== 'string' || group.length === 0) continue;
      const expands = canonicalApproverType(String(approver?.type)) === 'expression'
        && approver?.resolveAs != null && approver.resolveAs !== 'user';
      if (!expands) groups.add(group);
    }
  }
  return groups;
}
