// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] The agent chain's two rules that more than one package
 * applies: how a value read off an envelope is told to be a chain, and how a
 * run starts or continues one.
 *
 * The chain (`ExecutionContext.agentChain`, `AgentChainSchema` in
 * `@objectstack/spec/kernel`) is provenance a write carries: the agent runs
 * that led to it. An agent run stamps it on every write it makes; hooks and
 * flows copy it unchanged; the agent record trigger reads it for the bounds it
 * asks (`@objectstack/trigger-record-change`). This module holds no state and
 * reads no store.
 *
 * ## Reading (`readAgentChain`)
 *
 * Three answers, kept apart on purpose: no chain (`none`), a chain, and a
 * value that is there and is not a chain (`malformed`). The envelope is
 * server-constructed, so a malformed value is a producer's defect; a reader
 * that took it for "no chain" would restart the count, which is the one way
 * past the cap, so every reader fails closed on it instead.
 *
 * ## Starting and continuing (`continueAgentChain`)
 *
 * A run that a trigger started from a write carrying a chain continues it:
 * the same `rootRunId`, `length` one more, and the run's own `runId` and
 * `agentId`. Any other run starts one: `rootRunId` is its own id and `length`
 * is 1. Either way `runId` and `agentId` are the run's own, the values its
 * `performedBy` names (ADR-0165 D6, point 2).
 *
 * ## Ending (`decisionEndsAgentChain`)
 *
 * Ruled (ADR-0165 D6, "A person's decision ends the chain"; ruling records
 * 7636830308 and 7640870663): a person's decision on a paused step ends the
 * chain, and nothing else does. The automation engine asks it of the signal
 * that resumes the step; the approvals service asks it of the same decision
 * for its own writes on the record, so the two never disagree. A person who
 * sends a draft back for revision may start the agent that wrote it, so a
 * send-back that names no decider ends the chain on the same credentials
 * (`ResumeSignal.chainEndedBy`), without moving the run's identity.
 */

import type { DeciderCredential } from '@objectstack/spec/contracts';
import type { AgentChain } from '@objectstack/spec/kernel';

/** What {@link readAgentChain} found. */
export type AgentChainReading =
  | { readonly kind: 'none' }
  | { readonly kind: 'chain'; readonly chain: AgentChain }
  | { readonly kind: 'malformed' };

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Read a chain off a value an envelope carries (`ExecutionContext.agentChain`,
 * `HookContext.provenance.agentChain`, a run context's `agentChain`): `none`
 * for `undefined` only, `chain` with a copy holding exactly the four members
 * for a well-formed one, `malformed` for anything else (`null`, a missing or
 * blank id, a `length` that is not a whole number of at least 1). A chain that
 * is there and unreadable is never read as no chain: that would start the
 * count again, which is what the bounds exist to stop.
 */
export function readAgentChain(value: unknown): AgentChainReading {
  if (value === undefined) return { kind: 'none' };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { kind: 'malformed' };
  const v = value as Record<string, unknown>;
  const { rootRunId, runId, agentId, length } = v;
  if (!nonBlank(rootRunId) || !nonBlank(runId) || !nonBlank(agentId)) return { kind: 'malformed' };
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 1) return { kind: 'malformed' };
  return { kind: 'chain', chain: { rootRunId, runId, agentId, length } };
}

/** The run a chain is started or continued for: the values its `performedBy` names. */
export interface AgentChainRun {
  /** The id of the run record the host opened (`performedBy.runId`). */
  readonly runId: string;
  /** The agent definition's name (`performedBy.agentId`). */
  readonly agentId: string;
}

/**
 * The chain a run stamps on its writes: `previous` continued (the chain the
 * write that triggered the run carried), or a new chain when there is none.
 * Throws a `TypeError` for a blank run id or agent id, and for a `previous`
 * that is there and is not a chain: a run never starts a fresh chain in place
 * of one it could not read.
 */
export function continueAgentChain(previous: unknown, run: AgentChainRun): AgentChain {
  if (!nonBlank(run?.runId) || !nonBlank(run?.agentId)) {
    throw new TypeError('continueAgentChain: `runId` and `agentId` must be non-blank strings.');
  }
  const reading = readAgentChain(previous);
  if (reading.kind === 'malformed') {
    throw new TypeError(
      'continueAgentChain: the chain to continue is not an agent chain (rootRunId, runId and agentId non-blank, '
        + 'length a whole number of at least 1); a run does not start a new chain in place of one it cannot read.',
    );
  }
  if (reading.kind === 'none') return { rootRunId: run.runId, runId: run.runId, agentId: run.agentId, length: 1 };
  return { rootRunId: reading.chain.rootRunId, runId: run.runId, agentId: run.agentId, length: reading.chain.length + 1 };
}

/** The members of a decision's resume signal that say whose decision it was (`ResumeSignal`). */
export interface AgentChainDecision {
  /** The decider (`ResumeSignal.resumedBy`). */
  readonly resumedBy?: unknown;
  /** The person an OAuth-delegated agent decided for (`ResumeSignal.onBehalfOf`). */
  readonly onBehalfOf?: unknown;
  /** The credential that admitted the decider (`ResumeSignal.deciderCredential`). */
  readonly deciderCredential?: unknown;
  /**
   * The credential that admitted a person whose act ends the chain without
   * naming a decider, a send-back (`ResumeSignal.chainEndedBy`). Read only
   * when {@link resumedBy} names no one.
   */
  readonly chainEndedBy?: unknown;
}

/** The credentials that admit a person's decision, which ends the run's chain. */
const PERSON_CREDENTIALS: ReadonlySet<unknown> = new Set<DeciderCredential>(['session', 'action_link']);

/**
 * Does the decision `decided` end the agent chain of the run it decides?
 * `true` only for a decision that names a decider, whose credential the
 * owning service named as a signed-in session or an action link, and that no
 * OAuth-delegated agent made. An API key, an unnamed credential, a delegated
 * decision and a decision that names no decider (an SLA auto-decision, a
 * timer, a continuation) all keep it, unless it names no decider and
 * `chainEndedBy` names a signed-in session or an action link: a person's
 * send-back, which ends it and moves nothing else.
 */
export function decisionEndsAgentChain(decided: AgentChainDecision | undefined): boolean {
  if (!decided) return false;
  if (decided.onBehalfOf !== undefined && decided.onBehalfOf !== null) return false;
  if (decided.resumedBy === undefined) return PERSON_CREDENTIALS.has(decided.chainEndedBy);
  if (typeof decided.resumedBy !== 'string' || decided.resumedBy === '') return false;
  return PERSON_CREDENTIALS.has(decided.deciderCredential);
}
