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
 * The same members ride a submitter's continuation (`recall`, `resubmit`)
 * an agent asks for ({@link continuationDelegationOf}), and an approver's
 * send-back an agent asks for is refused ({@link refuseDelegatedSendBack}).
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

/**
 * [ADR-0090 D10] The delegation a flow-moving request (a decision, a recall, a
 * resubmit, a send-back) arrives through, failing closed on one that cannot be
 * read. A context that carries a delegation link (`onBehalfOf` present, or an
 * agent principal whose context holds the `onBehalfOf` key at all) but names no
 * person in it is still a delegated request: reading it as in person would move
 * the run on the requester's whole reach. It is refused
 * ({@link delegatedContinuationRefusal}) before anything is written.
 * `undefined` for a request made in person.
 */
export function requestDelegationOf(
  context: ExecutionContext | undefined,
  what: string,
): ApprovalDecisionDelegation | undefined {
  const delegation = decisionDelegationOf(context);
  if (delegation) return delegation;
  if (carriesDelegationLink(context)) throw delegatedContinuationRefusal(what);
  return undefined;
}

/** Whether `context` carries a delegation link, readable or not. */
function carriesDelegationLink(context: ExecutionContext | undefined): boolean {
  if (!context || typeof context !== 'object') return false;
  const caller = context as { onBehalfOf?: unknown; principalKind?: unknown };
  if (caller.onBehalfOf !== undefined && caller.onBehalfOf !== null) return true;
  return caller.principalKind === 'agent' && Object.prototype.hasOwnProperty.call(caller, 'onBehalfOf');
}

/**
 * [ADR-0090 D10] The `ResumeSignal` members a submitter's continuation (a
 * `recall` of a pending request, a `resubmit`) carries when an OAuth-delegated
 * agent asked for it: the person it acts for as `resumedBy`, beside the
 * delegation it acted through. A continuation a delegated agent asks for runs
 * as that delegation, so the nodes it moves the run to run on the agent's
 * ceiling and the person's grants together, as the decision doors' do. `{}`
 * when the requester acts for themselves: an in-person continuation keeps the
 * identity the run paused with, unchanged.
 *
 * Fails closed: a delegation whose requester names no user, or that names no
 * person it acts for ({@link requestDelegationOf}), cannot be bound to anyone,
 * so it is refused (`delegatedContinuationRefusal`), never let through on the
 * run's stored identity.
 */
export function continuationDelegationOf(
  context: ExecutionContext | undefined,
  what: string,
): ({ resumedBy: string } & ApprovalDecisionDelegation) | Record<string, never> {
  const delegation = requestDelegationOf(context, what);
  if (!delegation) return {};
  const requester = (context as { userId?: unknown } | undefined)?.userId;
  if (typeof requester !== 'string' || requester === '') throw delegatedContinuationRefusal(what);
  return { resumedBy: requester, ...delegation };
}

/**
 * [ADR-0090 D10] What a record delete that voided a pending `map` item carries
 * to the batch it wakes: the deleter's delegation, read off the delete's own
 * execution context, as a recall's is ({@link continuationDelegationOf}). An
 * OAuth-delegated agent's delete wakes the batch bounded as that delegation;
 * an in-person, system or context-less delete carries `{}` and wakes it on
 * the identity it paused with, unchanged.
 *
 * Never throws (the delete has already landed): a delegation that cannot be
 * bound to anyone answers `{ unbindable: true }`, and the batch is left
 * parked rather than woken on its trigger person's whole reach.
 */
export type DeletionWake = ReturnType<typeof continuationDelegationOf> | { unbindable: true };

export function deletionDelegationOf(context: ExecutionContext | undefined): DeletionWake {
  try {
    return continuationDelegationOf(context, 'delete the record an approval request is about');
  } catch {
    return { unbindable: true };
  }
}

/**
 * [ADR-0090 D10] The refusal of a continuation a delegated agent asks for
 * where the segment it starts cannot run as that delegation: an approver's
 * send-back, whose run continues as its submitter, and a delegated request
 * that names no user. The engine's `PERMISSION_DENIED` / 403 envelope, so the
 * approvals door answers it at its own status; thrown before anything is
 * written, so the request stays as it was for the person.
 */
export function delegatedContinuationRefusal(what: string): Error & { code: 'PERMISSION_DENIED'; status: 403; statusCode: 403 } {
  const err = new Error(
    `An agent acting for a user cannot ${what}: the steps it would start run as someone other than that user. `
    + 'Ask the user to do it themselves.',
  ) as Error & { code: 'PERMISSION_DENIED'; status: 403; statusCode: 403 };
  err.name = 'PermissionDeniedError';
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.statusCode = 403;
  return err;
}

/**
 * [ADR-0090 D10] Refuse an approver's send-back an OAuth-delegated agent asks
 * for. The segment a send-back starts (the revise window, or past the revision
 * budget the rejection's steps) runs as the run's submitter, never as the
 * approver the agent acts for, so it cannot be bounded as that delegation: the
 * door refuses it instead, and one whose delegation cannot be read the same
 * way. A send-back the approver makes herself, an AI
 * service account's and a system context's are not judged here.
 */
export function refuseDelegatedSendBack(context: ExecutionContext | undefined): void {
  const what = 'send an approval request back for revision';
  if (requestDelegationOf(context, what)) throw delegatedContinuationRefusal(what);
}
