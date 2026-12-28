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
 * Rule: an agent never moves another person's run. A decision or a recall an
 * agent asks for on a request inside a nested run (a `subflow` child or a
 * `map` item) any of whose parents belongs to another person than the one
 * the agent acts for is refused ({@link refuseDelegatedMoveOfAnotherPersonsRun});
 * a delete an agent makes wakes such a parent as its own person on an empty
 * ceiling ({@link deletionWakeForRunOwner}).
 *
 * Read only off the session-resolved context, never off a caller's input.
 */

import { carryAdmittedSession } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalResumeSurface } from './options.js';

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
 * person in it is still a delegated request, never read as made in person: it
 * is refused ({@link delegatedContinuationRefusal}) before anything is written.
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
 * the identity it paused with, unchanged. The session that admitted the
 * deleter goes with either.
 *
 * Never throws (the delete has already landed): a delegation that cannot be
 * bound to anyone answers `{ unbindable: true }`, and the batch is left
 * parked: a batch a delegated delete wakes is woken only bounded as that
 * delegation.
 */
export type DeletionWake =
  | ReturnType<typeof continuationDelegationOf>
  | ({ resumedBy: string; impersonatedBy?: string } & ApprovalDecisionDelegation)
  | { unbindable: true };

export function deletionDelegationOf(context: ExecutionContext | undefined): DeletionWake {
  try {
    return carryAdmittedSession(context, continuationDelegationOf(context, 'delete the record an approval request is about'));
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
 * for. The segment a send-back starts never runs as that delegation: the
 * revise window runs as the run's submitter, and past the revision budget the
 * rejection's steps run as the sender only when a person sent it back in a
 * signed-in session or through an action link (ADR-0165 D6). A delegated
 * agent's send-back is neither, so its rejection's steps would run as the
 * submitter, as a key-admitted, AI service account's or unmarked send-back's
 * do. It cannot be bounded as the delegation, so the door refuses it instead,
 * and one whose delegation cannot be read the same way. A send-back the
 * approver makes herself, an AI service account's and a system context's are
 * not judged here.
 */
export function refuseDelegatedSendBack(context: ExecutionContext | undefined): void {
  const what = 'send an approval request back for revision';
  if (requestDelegationOf(context, what)) throw delegatedContinuationRefusal(what);
}

/** The request row members that say which run an act moves. */
type RunOfRequest = { flow_run_id?: unknown; root_run_id?: unknown };

/** What the engine answers for one parked run ({@link ApprovalResumeSurface.suspensionOf}). */
type ParkedRun = NonNullable<Awaited<ReturnType<NonNullable<ApprovalResumeSurface['suspensionOf']>>>>;

/**
 * How many parents up a nested run's chain the decide and recall doors read
 * before they stop: the engine's own bound on a suspension chain walk, far
 * above any real nesting. A chain the walk cannot finish within it, or one
 * that loops back on itself, is refused.
 */
export const MAX_PARENT_CHAIN_HOPS = 32;

/**
 * The parked runs above the nested run `runId`, nearest first, as the engine
 * reads them (`suspensionOf`, one keyed read per run): each a run that ends
 * of the one below it wakes. At most `limit` parents are read; `complete` is
 * false when the walk stopped on that bound, on a parent it had already
 * read, or on a named parent that is not parked, before reaching a run that
 * wakes no parent. `'unknown'` when the engine cannot be asked. Rejects when
 * the store cannot be read.
 */
async function parentChainOf(
  automation: ApprovalResumeSurface | undefined,
  runId: string,
  limit: number,
): Promise<{ parents: ParkedRun[]; complete: boolean } | 'unknown'> {
  if (typeof automation?.suspensionOf !== 'function') return 'unknown';
  const parents: ParkedRun[] = [];
  const seen = new Set<string>([runId]);
  let run = await automation.suspensionOf(runId);
  while (run) {
    const parentRunId = run.parentRunId;
    if (typeof parentRunId !== 'string' || parentRunId === '') return { parents, complete: true };
    if (seen.has(parentRunId) || parents.length >= limit) return { parents, complete: false };
    seen.add(parentRunId);
    run = await automation.suspensionOf(parentRunId);
    // A named parent that is not parked (still starting, stranded, ended or
    // cancelled) cannot be read to its person: the walk does not finish.
    if (!run) return { parents, complete: false };
    parents.push(run);
  }
  return { parents, complete: true };
}

/** The person a parked run belongs to, or `undefined` when it names none. */
function personOf(run: ParkedRun): string | undefined {
  return typeof run.person === 'string' && run.person !== '' ? run.person : undefined;
}

/**
 * Rule: an agent never moves another person's run. Refuse a decision or a
 * recall (`what`) an OAuth-delegated agent asks for on request `row` when
 * the request's run is a nested run (a `subflow` child or a `map` item) and
 * any run above it in its parent chain belongs to another person than the
 * one the agent acts for: ending the child wakes its parent, and each parent
 * that ends wakes the one above it. The whole chain is read, up to
 * {@link MAX_PARENT_CHAIN_HOPS} parents; a chain the walk cannot finish
 * (past that bound, looping back on a run already read, or naming a parent
 * that is not parked) is refused. A person's own identity is their delegator, else their user, so
 * the person's own agent on a chain they started themselves passes. A
 * parent that names no person is not judged. The send-back's 403 envelope
 * ({@link delegatedContinuationRefusal}), thrown before anything is written.
 * A request made in person, and one whose run is no nested run, is not
 * judged here. Without the engine's read, a request whose row names a root
 * run other than its own run is refused.
 */
export async function refuseDelegatedMoveOfAnotherPersonsRun(
  context: ExecutionContext | undefined,
  row: RunOfRequest,
  automation: ApprovalResumeSurface | undefined,
  what: string,
): Promise<void> {
  const delegation = requestDelegationOf(context, what);
  const runId = row?.flow_run_id == null ? '' : String(row.flow_run_id);
  if (!delegation || !runId) return;
  const refusal = delegatedContinuationRefusal(`${what} in a run that belongs to another person`);
  const chain = await parentChainOf(automation, runId, MAX_PARENT_CHAIN_HOPS);
  if (chain === 'unknown') {
    const root = row?.root_run_id == null ? '' : String(row.root_run_id);
    if (root !== '' && root !== runId) throw refusal;
    return;
  }
  if (!chain.complete) throw refusal;
  const person = delegation.onBehalfOf.userId;
  if (chain.parents.some((parent) => { const owner = personOf(parent); return owner !== undefined && owner !== person; })) {
    throw refusal;
  }
}

/**
 * What a record delete an OAuth-delegated agent made wakes the batch above
 * the voided item (`itemRunId`) as ({@link deletionDelegationOf}). The delete
 * has already landed, so it cannot be refused: when the batch belongs to
 * another person than the one the agent acts for, the batch continues as
 * its own person on an empty ceiling, never as the agent. A batch that runs
 * as its person's delegation keeps its own agent client, as the engine's
 * wake of such a parent does, and the batch's own impersonation stamp, as
 * that wake does too. Read before the item is cancelled, while its
 * suspension still names its parent. Only the batch is read here: each run
 * above it is judged by the engine when the batch ends. A wake made in
 * person, or for the batch's own person, is returned unchanged; one whose
 * batch's person cannot be read leaves the batch parked
 * (`{ unbindable: true }`). Never throws.
 */
export async function deletionWakeForRunOwner(
  wake: DeletionWake,
  automation: ApprovalResumeSurface | undefined,
  itemRunId: string,
): Promise<DeletionWake> {
  if (!('onBehalfOf' in wake)) return wake;
  let chain: Awaited<ReturnType<typeof parentChainOf>>;
  try {
    chain = await parentChainOf(automation, itemRunId, 1);
  } catch {
    return { unbindable: true };
  }
  if (chain === 'unknown') return { unbindable: true };
  const batch = chain.parents[0];
  if (!batch) return wake;
  const owner = personOf(batch);
  if (owner === undefined || owner === wake.onBehalfOf.userId) return wake;
  const clientId = typeof batch.clientId === 'string' && batch.clientId !== '' ? batch.clientId : undefined;
  const impersonatedBy = typeof batch.impersonatedBy === 'string' && batch.impersonatedBy !== '' ? batch.impersonatedBy : undefined;
  return {
    resumedBy: owner, onBehalfOf: { userId: owner },
    ...(clientId ? { performedBy: { clientId } } : {}),
    permissions: [],
    ...(impersonatedBy ? { impersonatedBy } : {}),
  };
}
