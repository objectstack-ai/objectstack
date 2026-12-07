// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] The delegation a decision was made through, read off the
 * decision request's own context: a decision a delegated agent makes moves
 * the run to a segment bounded as that delegation.
 *
 * A decision request from an OAuth-delegated agent (`onBehalfOf` naming the
 * person, `performedBy.clientId` naming the agent's client, and the agent's
 * scope ceiling as its `permissions`) decides as the person, so the person is
 * the decider ({@link ApprovalDecisionDelegation} rides beside `resumedBy`).
 * The engine then runs the nodes after the decision on that ceiling and the
 * person's grants together, never on the person's whole reach. A person's own
 * decision, an AI service account's and the SLA sweep's carry none.
 *
 * Read only off the session-resolved context, never off a caller's input.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';

/** The `ResumeSignal` members that name a decider's delegation. */
export interface ApprovalDecisionDelegation {
  onBehalfOf: { userId: string };
  performedBy?: { clientId: string };
  /** The agent's scope ceiling, as the decision request carried it; empty when it carried none. */
  permissions: string[];
}

/** The delegation `context` decides through, or `undefined` when it decides for itself. */
export function decisionDelegationOf(context: ExecutionContext | undefined): ApprovalDecisionDelegation | undefined {
  const caller = context as
    | { onBehalfOf?: { userId?: unknown } | null; performedBy?: { clientId?: unknown } | null; permissions?: unknown }
    | undefined;
  const userId = caller?.onBehalfOf?.userId;
  if (typeof userId !== 'string' || userId === '') return undefined;
  const clientId = caller?.performedBy?.clientId;
  const permissions = Array.isArray(caller?.permissions)
    ? (caller.permissions as unknown[]).filter((p): p is string => typeof p === 'string')
    : [];
  return {
    onBehalfOf: { userId },
    ...(typeof clientId === 'string' && clientId !== '' ? { performedBy: { clientId } } : {}),
    permissions,
  };
}
