// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-change chain: how many record-change runs a run descends from,
 * and the bound on it.
 *
 * A record-change run starts because a record was written. When that write was
 * itself made on behalf of a record-change run, the two runs are links of one
 * chain. The re-entrancy guard (`RunModule.activeRecordFlows`) stops one flow
 * re-entering for one record; this bound stops every other chain that does not
 * end by itself, whichever flows, records and objects it passes through. A run
 * past the limit is refused before its start condition is evaluated
 * ({@link recordChangeChainRefusal}).
 *
 * ## How the chain is carried
 *
 *  - **Within the process**, by an async scope. The trigger boundary
 *    ({@link startRecordChangeRun}) opens one per dispatched run, so the
 *    writes made while the run executes are inside it, whatever context they
 *    are made under.
 *  - **Across a pause**, on the run's context ({@link stampRecordChangeChain}):
 *    the context is persisted whole, and the resume adopts the chain from it
 *    ({@link adoptRecordChangeChain}). The key is the engine's: stamping
 *    overwrites whatever a caller's context held under it.
 *
 * A `subflow` or `map` child runs inside its parent's scope and adds no link:
 * nesting has its own limit (`builtin/subflow-node.ts`).
 *
 * ## When a chain ends
 *
 * The age of a link is the time from the write that started it to the write
 * that starts the next one, never the age of the whole chain. A link of
 * {@link RECORD_CHANGE_CHAIN_WINDOW_MS} or more is not counted and the count
 * starts again, so a flow that waits a day and then writes the record that
 * starts the next run is a schedule and is never refused. The limit therefore
 * bounds the rate of a chain, not its total: a loop with a wait that long in it
 * goes on.
 *
 * Something long-lived that is first created inside a run (a timer, a listener,
 * a connection) keeps that run's async scope, so what it does later counts
 * towards that run's chain until the hour is over.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** The default of `AutomationEngineOptions.maxRecordChangeChainDepth`. */
export const DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH = 16;

/** How long after its newest link started a chain is still counted: one hour. A constant, not an option. */
export const RECORD_CHANGE_CHAIN_WINDOW_MS = 60 * 60 * 1000;

/** How many of a chain's newest flow names are kept, for the refusal to name. */
const NAMED_FLOWS = 5;

/** The run-context key the chain is persisted under. */
export const RECORD_CHANGE_CHAIN_CONTEXT_KEY = '$recordChangeChain';

/** A run's place in a record-change chain. Plain data: it is persisted. */
export interface RecordChangeChain {
    /** Record-change runs in the chain, this one included. */
    readonly depth: number;
    /** The newest flows of the chain, oldest first, this run's last. */
    readonly flows: readonly string[];
    /** When the newest link started, in epoch milliseconds. */
    readonly at: number;
}

/** One open scope. A holder, so that a resume can adopt the chain it loads. */
interface Scope {
    chain: RecordChangeChain | undefined;
}

const scopes = new AsyncLocalStorage<Scope>();

/** `chain` while its newest link is inside the window, else `undefined`. */
function live(chain: RecordChangeChain | undefined): RecordChangeChain | undefined {
    return chain !== undefined && Date.now() - chain.at < RECORD_CHANGE_CHAIN_WINDOW_MS ? chain : undefined;
}

/** The chain the current code runs in, or `undefined` outside every chain. */
function currentRecordChangeChain(): RecordChangeChain | undefined {
    return live(scopes.getStore()?.chain);
}

/** Start a run of `flowName` that a record-change trigger fired, as the next link of the current chain. */
export function startRecordChangeRun<T>(flowName: string, run: () => T): T {
    return scopes.run({ chain: nextLink(currentRecordChangeChain(), flowName) }, run);
}

/** `chain` with a run of `flowName` that starts now as its newest link. */
function nextLink(chain: RecordChangeChain | undefined, flowName: string): RecordChangeChain {
    return {
        depth: (chain?.depth ?? 0) + 1,
        flows: [...(chain?.flows ?? []), flowName].slice(-NAMED_FLOWS),
        at: Date.now(),
    };
}

/** A run refused for its place in the chain: the reason, and whether its history row is written. */
export interface RecordChangeChainRefusal {
    readonly error: string;
    readonly recorded: boolean;
}

/**
 * The refusal of the run being started, when the current chain is past `limit`;
 * `undefined` when the run may start.
 *
 * The first link past the limit is `recorded`: the author finds it in the
 * flow's run history. That row is a record write made inside the refused link,
 * so a run it starts is a further link, refused as well and not recorded. A
 * refusal therefore never feeds the chain it ends.
 */
export function recordChangeChainRefusal(limit: number): RecordChangeChainRefusal | undefined {
    const chain = currentRecordChangeChain();
    if (!chain || chain.depth <= limit) return undefined;
    return {
        recorded: chain.depth === limit + 1,
        error: limitReached('this run', chain, limit, 'The run was refused before its start condition was evaluated.'),
    };
}

/**
 * Why a write that would start `flowName`, armed on `object`, is refused: the
 * current chain is at `limit`, so the run would be past it. `undefined` when
 * the write may go on.
 *
 * Asked by the trigger ahead of the write ({@link FlowTriggerBinding.refuseWrite}),
 * so nothing is stored that the flow should have run for. The start condition
 * is not evaluated: before the write there is no stored record to judge.
 */
export function recordChangeWriteRefusal(
    flowName: string, object: string | undefined, limit: number,
): string | undefined {
    const chain = currentRecordChangeChain();
    if (!chain || chain.depth < limit) return undefined;
    return limitReached(
        `the run of flow '${flowName}'${object ? ` on object '${object}'` : ''} that this write starts`,
        nextLink(chain, flowName), limit,
        'The write was refused before anything was stored.',
    );
}

/** The one text of the limit: which run is past it, the newest flows of the chain, and the fix. */
function limitReached(run: string, chain: RecordChangeChain, limit: number, outcome: string): string {
    const path = `${chain.depth > chain.flows.length ? '… → ' : ''}${chain.flows.join(' → ')}`;
    return `Record-change chain limit reached: ${run} would be number ${chain.depth} in a chain of runs that each ` +
        `started because the run before it wrote a record, and the limit is ${limit}. The newest flows of the ` +
        `chain are ${path}. ${outcome} If the chain does not end by itself, give one of these flows a start ` +
        `condition that is false once its work is done, so that it does not write again.`;
}

/** Run `resume` in a scope of its own, which starts at the current chain. */
export function resumeInRecordChangeScope<T>(resume: () => T): T {
    return scopes.run({ chain: currentRecordChangeChain() }, resume);
}

/**
 * Take up the chain a resumed run's `context` was stamped with. The deeper of
 * it and the current one is kept, so a run resumed from inside a chain does
 * not shorten that chain.
 */
export function adoptRecordChangeChain(context: object | undefined): void {
    const scope = scopes.getStore();
    if (!scope) return;
    const own = live(readRecordChangeChain(context));
    const current = live(scope.chain);
    scope.chain = own && own.depth > (current?.depth ?? 0) ? own : current;
}

/** Write the current chain onto a run's own context, or clear the key outside every chain. */
export function stampRecordChangeChain(runContext: object): void {
    const stamped = runContext as Record<string, unknown>;
    const chain = currentRecordChangeChain();
    if (chain) stamped[RECORD_CHANGE_CHAIN_CONTEXT_KEY] = chain;
    else delete stamped[RECORD_CHANGE_CHAIN_CONTEXT_KEY];
}

/** The chain on a persisted run context; a value of any other shape is none. */
function readRecordChangeChain(context: object | undefined): RecordChangeChain | undefined {
    const value = (context as Record<string, unknown> | undefined)?.[RECORD_CHANGE_CHAIN_CONTEXT_KEY];
    if (value === null || typeof value !== 'object') return undefined;
    const { depth, flows, at } = value as Partial<RecordChangeChain>;
    if (typeof depth !== 'number' || typeof at !== 'number' || !Array.isArray(flows)) return undefined;
    return { depth, flows, at };
}

/** The limit a host configured, or the default. Refuses a value that is not a whole number of at least 1. */
export function resolveMaxRecordChangeChainDepth(configured: number | undefined): number {
    if (configured === undefined) return DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH;
    if (!Number.isInteger(configured) || configured < 1) {
        throw new Error(`maxRecordChangeChainDepth must be a whole number of at least 1, got ${String(configured)}`);
    }
    return configured;
}
