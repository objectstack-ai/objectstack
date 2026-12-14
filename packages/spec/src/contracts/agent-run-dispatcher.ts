// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IAgentRunDispatcher — the hand-over from a save to the host that runs an
 * agent in the background (ADR-0165 D3).
 *
 * Open code declares this interface and calls it; the host implements it and
 * registers it under {@link AGENT_RUN_DISPATCHER_SERVICE}. Not a
 * `CoreServiceName` member: a server with no host composes no occupant, and
 * the reader (`@objectstack/trigger-record-change`'s `AgentRecordTrigger`)
 * treats an absent service as "not bound" — no hook is registered for any
 * agent's `trigger`, and the server says so once in its log. That is the open
 * edition's state. The runner, the model calls, the budget, the plan gate and
 * the identity a run takes are all the host's (ADR-0165 D4, D5; the commercial
 * half stays in the host's own records).
 *
 * **What the reader promises the host.**
 *
 *  - It hands over after the unit of work the save ran in commits, and never
 *    for a unit that rolled back, so the record the message names is the
 *    committed one.
 *  - It hands over at most once per agent per committed save, and replays
 *    nothing: a save made while no dispatcher was registered is not handed
 *    over later, and a process that dies between the commit and the hand-over
 *    loses that message.
 *  - It does not wait for the run: {@link IAgentRunDispatcher.dispatch} is a
 *    bounded act, an enqueue, and never a model call. Whatever it answers or
 *    throws, the save has already succeeded; a throw or a rejection is logged.
 *
 * **What the host owes at the start of a run** (ADR-0165 D3), because time has
 * passed since the save: the agent still exists, is active and still has this
 * trigger; the agent is not disabled; its background switch is on; it is bound
 * to an account the in-process entrance admits; the rate allows the run; and
 * the host's own commercial checks pass. Any "no" is a skipped run, recorded
 * with its reason, and a check the host cannot answer refuses (fails closed).
 * The run reads the record itself, as its account: the message carries ids,
 * never the row.
 */

/**
 * The save a message reports: `create` after an insert, `update` after an
 * update. An agent trigger's `on: 'write'` hands over whichever of the two the
 * save was, so the word `write` never appears in a message.
 */
export type AgentRunDispatchEvent = 'create' | 'update';

/**
 * The agent chain the triggering write carried, when it carried one
 * (ADR-0165 D6). Opaque in this release: the chain's envelope key, its members
 * and the code that stamps and carries it are declared by the chain's own
 * change, and nothing in this release produces one, so no message carries
 * `chain` yet. A host passes it back unread to the run it starts.
 */
export type AgentRunChain = Readonly<Record<string, unknown>>;

/** One hand-over: the ids of a committed save that starts an agent's run. */
export interface AgentRunDispatch {
  /** The agent definition's `name`. */
  readonly agent: string;
  /** The object the save wrote: the agent's `writeBack.object`. */
  readonly object: string;
  /** The id of the record the save wrote. */
  readonly recordId: string;
  /** Which save it was. */
  readonly event: AgentRunDispatchEvent;
  /**
   * The organization the save was made in, from the write's own context.
   * Absent where the write named none (a single-organization deployment's
   * system write).
   */
  readonly organizationId?: string;
  /** The agent chain the triggering write carried; absent when it carried none ({@link AgentRunChain}). */
  readonly chain?: AgentRunChain;
}

/**
 * The bound of ADR-0165 D6 the hook judged and that stopped a save which
 * passed every other check: `same_agent` (the nearest run of the chain is this
 * agent's) or `chain_cap` (the chain already holds the cap's number of runs).
 * The third bound, the rate, is the host's to judge at the start of a run, and
 * is never handed over here.
 */
export type AgentRunRefusalBound = 'same_agent' | 'chain_cap';

/**
 * A refusal handed over in place of a dispatch (ADR-0165 D3, D6): the same ids
 * and chain a dispatch would carry, and the bound that stopped it, so the host
 * records a skipped run with that reason. Handed over after the commit, as a
 * dispatch is.
 */
export interface AgentRunRefusal extends AgentRunDispatch {
  readonly bound: AgentRunRefusalBound;
}

/** The host that runs an agent in the background. */
export interface IAgentRunDispatcher {
  /**
   * Accept one hand-over and return: enqueue the run, never run the model
   * here. Called once the save's unit of work has committed.
   */
  dispatch(message: AgentRunDispatch): void | Promise<void>;
  /**
   * Accept one refusal and record it as a skipped run with its bound.
   *
   * Declared for the bounds of ADR-0165 D6. No caller in this release: the
   * chain and the two bounds the hook judges arrive with the chain's own
   * change, which calls this where a bound stops a save.
   */
  refuse(refusal: AgentRunRefusal): void | Promise<void>;
}

/**
 * Service-registry slot for {@link IAgentRunDispatcher}: the one spelling of
 * the name. The host registers its dispatcher under it and
 * `@objectstack/trigger-record-change` asks for it, so the registrar and the
 * reader cannot drift apart.
 */
export const AGENT_RUN_DISPATCHER_SERVICE = 'agent-run-dispatcher';
