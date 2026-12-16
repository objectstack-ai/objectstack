// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] The agent chain on the approval's own writes to the record.
 *
 * An approval step is part of the flow run that opened it, so the writes the
 * approvals service makes on the business record for that step — the status
 * mirror at the opening, at the verdict, at a recall, a send-back or an
 * abandonment, and the restore of a reject or a recall — carry the run's
 * agent chain, as the run's own writes do. Dropped, the chain's count would
 * restart at every approval step: an agent whose write started the flow
 * would start again off the step's `pending`, and a script deciding with a
 * person's API key would relay agents without end through the verdict.
 *
 *  - **Kept with the request.** The approval node hands the run's chain on
 *    the context it opens the request with (`ExecutionContext.agentChain`);
 *    {@link stampRequestAgentChain} keeps it on the request's node snapshot
 *    (`node_config_json`, the precedent of `__round` and `__runRoot`), so a
 *    decision taken after a restart writes with the chain the run had.
 *  - **Ended by a person's decision.** A decision ends it exactly where the
 *    engine ends it for the segment the decision resumes: the same test,
 *    `decisionEndsAgentChain` (`@objectstack/core`), asked of the same
 *    members the service hands the engine ({@link decisionEndsRequestChain}).
 *    The decision that ends it marks the request
 *    ({@link AGENT_CHAIN_ENDED_KEY}), so a later write for the same request
 *    (the outcome a door held back, written once the approval is judged)
 *    carries none either.
 *  - **Ended by a person's send-back.** A person who sends a draft back may
 *    start the agent that wrote it: a send-back made in a signed-in session
 *    or through an action link ends the chain by the same test
 *    ({@link sendBackChainEnd}), on the `returned` mirror and in the revise
 *    segment, whose resume names the sender's credential as
 *    `ResumeSignal.chainEndedBy` and no decider, so the segment keeps the
 *    run's identity. It marks the request as a decision does. Past the
 *    revision limit the same send-back is a reject, and reads as one.
 *  - **Kept everywhere else.** A recall, a key-admitted or unmarked
 *    send-back, a resubmission, an SLA auto-decision, the dead-run sweep and
 *    an abandonment end nothing, so the engine keeps the chain on the run,
 *    and these writes keep it too.
 *
 * The value is carried as stored, never validated here: a value that is not
 * a chain still reaches the agent record trigger, which fails closed on it
 * rather than restart the count.
 *
 * Kept out of `approval-service.ts` (a new concern beside a file far past the
 * size where new concerns get their own module).
 */

import { decisionEndsAgentChain } from '@objectstack/core';
import type { DeciderCredential } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { actingUserId } from './actors.js';
import { decisionDelegationOf } from './decision-delegation.js';
import { deciderCredentialOf } from './decider-credential.js';

/** The node-snapshot key the run's agent chain is kept under. */
export const AGENT_CHAIN_KEY = '__agentChain';
/** The node-snapshot key a decision that ended the chain leaves. */
export const AGENT_CHAIN_ENDED_KEY = '__agentChainEnded';

/**
 * Keep the chain `context` carries (the run's, as the approval node hands it)
 * on the request's node snapshot. A context with no chain keeps nothing, and
 * neither key is ever taken from the node's own config.
 */
export function stampRequestAgentChain(snapshot: Record<string, unknown>, context: ExecutionContext | undefined): void {
  delete snapshot[AGENT_CHAIN_KEY];
  delete snapshot[AGENT_CHAIN_ENDED_KEY];
  const chain = (context as { agentChain?: unknown } | undefined)?.agentChain;
  if (chain !== undefined) snapshot[AGENT_CHAIN_KEY] = chain;
}

function snapshotOf(request: unknown): Record<string, unknown> | undefined {
  const raw = (request as { node_config_json?: unknown } | null | undefined)?.node_config_json;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The agent chain the approval's writes for `request` carry: the run's, as
 * the request kept it, or `undefined` when the run had none or a decision on
 * this request ended it.
 */
export function requestAgentChain(request: unknown): unknown {
  const snapshot = snapshotOf(request);
  if (!snapshot || snapshot[AGENT_CHAIN_ENDED_KEY] === true) return undefined;
  return snapshot[AGENT_CHAIN_KEY];
}

/**
 * Does the decision `context` makes end the run's agent chain? Asked of the
 * members the service hands the engine beside it (`resumedBy`, the
 * delegation, `deciderCredential`), through the engine's own test.
 */
export function decisionEndsRequestChain(context: ExecutionContext | undefined): boolean {
  const decider = actingUserId(context);
  if (!decider) return false;
  return decisionEndsAgentChain({
    resumedBy: decider,
    ...(decisionDelegationOf(context) ?? {}),
    deciderCredential: deciderCredentialOf(context),
  });
}

/**
 * The credential to name as `ResumeSignal.chainEndedBy` on a send-back's
 * resume: the sender's, when the send-back `context` makes ends the chain by
 * {@link decisionEndsRequestChain} (a signed-in session or an action link, a
 * person, no delegation), else `undefined` and the chain is kept.
 */
export function sendBackChainEnd(context: ExecutionContext | undefined): DeciderCredential | undefined {
  return decisionEndsRequestChain(context) ? deciderCredentialOf(context) : undefined;
}

/** `context` carrying `chain`: a copy, or `context` itself when there is no chain to carry. */
export function withAgentChain(context: ExecutionContext, chain: unknown): ExecutionContext {
  if (chain === undefined) return context;
  return { ...context, agentChain: chain } as ExecutionContext;
}
