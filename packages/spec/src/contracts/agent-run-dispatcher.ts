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
 * edition's state.
 *
 * **When to register.** The reader resolves the slot once, at `kernel:ready`,
 * after every plugin has started: a host registers its dispatcher during its
 * own `init` or `start`, before `kernel:ready`. A dispatcher registered after
 * that is not seen until the next boot. The reader is the record-change
 * trigger plugin, which boots only where the stack declares the `triggers`
 * capability: without it no agent trigger is bound, whatever is registered
 * here.
 *
 * **Two hand-overs.** A save that starts a run is handed over as a message
 * ({@link IAgentRunDispatcher.dispatch}). A save that would have started one
 * but is stopped by a bound of ADR-0165 D6 the reader asks itself — the same
 * agent ({@link AgentRunRefusalBound} `'same_agent'`) or the chain's cap
 * (`'chain_cap'`) — is handed over as a refusal in place of the message
 * ({@link IAgentRunDispatcher.refuse}), so that the host records it as a
 * skipped run with its reason (ADR-0165 D3, "A refusal is handed over the
 * same way"). The third bound, the rate, is the host's own to judge at the
 * start of a run, and the full list of reasons a run is skipped for, with
 * their spelling, belongs to the run's status, not to this contract.
 *
 * The runner, the model calls, the budget, the plan gate and
 * the identity a run takes are all the host's (ADR-0165 D4, D5; the commercial
 * half stays in the host's own records).
 *
 * **What the reader promises the host.**
 *
 *  - It hands over after the unit of work the save ran in commits, and never
 *    for a unit that rolled back, so the record the message names is the
 *    committed one.
 *  - It hands over at most once per agent per committed save — a message or
 *    a refusal, never both — and replays nothing: a save made while no dispatcher was registered is not handed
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

import type { AgentChain } from '../kernel/execution-context.zod';

/**
 * The save a message reports: `create` after an insert, `update` after an
 * update. An agent trigger's `on: 'write'` hands over whichever of the two the
 * save was, so the word `write` never appears in a message.
 */
export type AgentRunDispatchEvent = 'create' | 'update';

/**
 * The agent chain the triggering write carried, when it carried one
 * (ADR-0165 D6): the write's `ExecutionContext.agentChain`, as its hook saw it
 * (`HookContext.provenance.agentChain`). A host hands it to the run it starts,
 * which continues it — the same `rootRunId`, `length` one more, and the run's
 * own `runId` and `agentId` — and stamps the continued chain on every write
 * the run makes (`resolveAgentAccountRunContext` in `@objectstack/core` does
 * that for a background run's envelope).
 */
export type AgentRunChain = Readonly<AgentChain>;

/**
 * [ADR-0165 D6, bound 2] The cap on a chain's length: a write whose chain
 * already holds this many agent runs starts no agent. Five runs — the first,
 * and four hand-overs. A constant, not a setting (ADR-0165 D6, "the cap and
 * the rate are constants in the first cut").
 */
export const AGENT_CHAIN_MAX_RUNS = 5;

/**
 * Which bound of ADR-0165 D6 stopped a save that would otherwise have started
 * an agent's run:
 *
 *  - `'same_agent'` — bound 1: the write's chain names this agent as the
 *    agent of the run nearest to it (`chain.agentId`). Only the nearest run is
 *    read: agent A, then B, then A again is a hand-over back, and is counted
 *    by the cap instead;
 *  - `'chain_cap'` — bound 2: the write's chain already holds
 *    {@link AGENT_CHAIN_MAX_RUNS} runs.
 *
 * Asked in that order, so a write that meets both is refused by bound 1.
 */
export type AgentRunRefusalBound = 'same_agent' | 'chain_cap';

/**
 * A refusal: the save a bound stopped, handed over in place of a dispatch so
 * that the host records a skipped run with its reason. The same ids a message
 * carries, the chain the triggering write carried (always present: only a
 * chain is bounded), and the bound that refused.
 */
export interface AgentRunRefusal extends AgentRunDispatch {
  /** The agent chain the triggering write carried. */
  readonly chain: AgentRunChain;
  /** The bound that stopped the save. */
  readonly bound: AgentRunRefusalBound;
}

/** One hand-over: the ids of a committed save that starts an agent's run. */
export interface AgentRunDispatch {
  /** The agent definition's `name`. */
  readonly agent: string;
  /**
   * The package holding the agent whose trigger handed this over: the
   * published body's `_packageId`, the address the activation ledger keeps
   * that holder's switch under (ADR-0150 D4). Absent when no package holds
   * the agent.
   *
   * Two packages may hold one agent name, each with its own trigger and its
   * own switch. The host asks the start-of-run "not disabled" check
   * (`agentSwitchedOff(engine, agent, packageId)` in `@objectstack/core`) with
   * it, so another holder's switch never decides this run, and tells two
   * holders' messages for one save apart by `(packageId, agent)`. Absent, the
   * name alone is asked, as before.
   */
  readonly packageId?: string;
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

/** The host that runs an agent in the background. */
export interface IAgentRunDispatcher {
  /**
   * Accept one hand-over and return: enqueue the run, never run the model
   * here. Called once the save's unit of work has committed.
   */
  dispatch(message: AgentRunDispatch): void | Promise<void>;
  /**
   * Accept one refusal and return: record it as a skipped run with its
   * reason, and start nothing. Called once the save's unit of work has
   * committed, in place of {@link dispatch}, under the same promises: never
   * for a unit that rolled back, at most once per agent per committed save,
   * and nothing it answers or throws fails the save.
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
