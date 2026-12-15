// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] The agent chain in a flow run.
 *
 * The chain (`AutomationContext.agentChain`) is the agent runs the write that
 * started a run descended from. The record-change trigger copies it into the
 * run's context; from there the engine carries it without reading it:
 *
 *  - through a pause — the run's context is persisted whole;
 *  - into every `subflow` and `map` child — a child's context is its
 *    parent's, spread;
 *  - onto every data operation of the run, under either `runAs`
 *    ({@link runAgentChain}, read by `resolveRunDataContext`), so a write the
 *    run makes reaches the agent record trigger with the chain it descends
 *    from.
 *
 * ## A person's decision ends it
 *
 * Ruled (ADR-0165 D6, "A person's decision ends the chain"; ruling records
 * 7636830308 and 7640870663): after a person decides a paused step, the
 * approved write starts agents again as the first run of a new chain. So the
 * segment a person's decision resumes carries no chain
 * ({@link decisionEndsAgentChain}, asked by `deciderSegmentContext` in
 * `run-resume.ts`), and neither does anything that segment later pauses,
 * persists or starts.
 *
 * Which decisions are a person's is the credential that admitted the
 * decision, which the owning service names beside the decider
 * (`ResumeSignal.deciderCredential`): a signed-in session or an action link
 * ends the chain; an API key keeps it; a decision the service names no
 * credential for keeps it. An OAuth-delegated agent's decision keeps it
 * whatever is named, and so does every resume that names no decider at all —
 * an SLA auto-decision, a timer, a screen's continuation, an engine-built
 * continuation, a child's ending act carried to its parent. A decision inside
 * a `subflow` child reaches its parent as the seam already carries a child's
 * decider: it does not move the parent's identity, so it does not end the
 * parent's chain either; the child's own later writes carry none.
 */

import type { AutomationContext, DeciderCredential, ResumeSignal } from '@objectstack/spec/contracts';

/** The credentials that admit a person's decision, which ends the run's chain. */
const PERSON_CREDENTIALS: ReadonlySet<DeciderCredential> = new Set<DeciderCredential>(['session', 'action_link']);

/**
 * The agent chain a run context carries, as the value to stamp on the run's
 * data operations: a copy of what the context holds, or `undefined` when it
 * holds none. Not validated here — a value that is not a chain is carried as
 * it is, so the agent record trigger, its one reader, fails closed on it
 * instead of a run quietly dropping it and restarting the count.
 */
export function runAgentChain(context: AutomationContext | undefined): AutomationContext['agentChain'] | undefined {
  const chain = context?.agentChain;
  if (chain === undefined) return undefined;
  return chain !== null && typeof chain === 'object' && !Array.isArray(chain) ? { ...chain } : chain;
}

/**
 * Does the decision `decided` — the signal whose decider a resumed segment
 * honours (`decidingSignalOf`) — end the run's agent chain? `true` only for a
 * decision that names a decider, whose credential the owning service named
 * as a signed-in session or an action link, and that no OAuth-delegated agent
 * made.
 */
export function decisionEndsAgentChain(decided: ResumeSignal | undefined): boolean {
  if (!decided) return false;
  if (typeof decided.resumedBy !== 'string' || decided.resumedBy === '') return false;
  if (decided.onBehalfOf !== undefined && decided.onBehalfOf !== null) return false;
  const credential = decided.deciderCredential;
  return typeof credential === 'string' && PERSON_CREDENTIALS.has(credential);
}
