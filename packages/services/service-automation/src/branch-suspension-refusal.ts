// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { FLOW_PAUSE_CAPABLE_NODE_TYPES } from '@objectstack/spec/automation';
import type { FlowEdgeParsed, FlowNodeParsed, FlowParsed } from '@objectstack/spec/automation';
import type { DagTraversalHost } from './dag-traversal.js';
import type { NodeExecutor } from './engine-node-contract.js';
import { isSuspendSignal, type FlowSuspendSignal } from './engine-signals.js';
import { markGuardRefusal } from './guard-refusal.js';
import { cancelParkedChild } from './parked-child-cancel.js';
import { suspendingNode, type FlowCallKey } from './subflow-notice-guard.js';

/**
 * The "a branch's durable pause would drop another branch" refusal (#38876),
 * the run-time door of the limit #3267 ruled 禁: a durable pause where the run
 * cannot park.
 *
 * ## The limit this makes loud
 *
 * A run parks at ONE place, and a resumed run continues from the node that
 * parked, never back at the node whose out-edges led there. `traverseNext`
 * takes a node's out-edges in a fixed order within one traversal: its
 * conditioned edges one after another, then its `isDefault` edges when no
 * condition held, then its unconditional edges together (`Promise.all`). Two
 * shapes therefore lose work when a branch pauses:
 *
 *  - **concurrent** — two or more of the unconditional branches pause. Only
 *    one suspension can be kept; the other branch's continuation was dropped
 *    without a word. Measured on the real engine and approval service (a
 *    fan-out to an `approval` and a `subflow` whose child parks on its own
 *    approval): both requests opened, each decision resumed a run, and the
 *    work after the `subflow` never ran — or, decided child-first, the child's
 *    completion consumed the parent's approval pause, the run completed, and
 *    the parent's own request was left `pending` with a decision that answers
 *    `RESUME_TARGET_LOST`.
 *  - **sequential** — an earlier branch pauses while the same traversal still
 *    has an edge to take after it (a later conditioned edge whose condition
 *    holds, a later `isDefault` edge, an unconditional sibling). Measured: an
 *    earlier true conditioned edge into a `subflow` whose child parks, beside a
 *    later true conditioned edge to a synchronous step: the child's request
 *    opened and decided, the run completed, and the later sibling never ran.
 *
 * The flow parse refuses both shapes for the node types that ALWAYS pause
 * (`flow-concurrent-pause.ts` in `packages/spec`). It cannot see a `subflow`
 * or `map`: whether those pause is decided by the child flow record their
 * `config.flowName` names — a DIFFERENT record, not in hand at parse — and the
 * region rule's ruling D (decision batch #153 item 1) keeps them unjudged by
 * type for exactly that reason. Nor can it see a plugin-registered pausing
 * type (ADR-0018). Those shapes are met HERE, at the traversal, the first time
 * a branch actually pauses where the run cannot park.
 *
 * ## What the refusal does
 *
 * It FAILS the run, loud and named, where the engine used to keep one pause
 * and drop the rest — the region refusal's answer to the same limit
 * (`region-suspension-refusal.ts`), and for the same reason: "prefer failing to
 * falling back". Each child run a refused `subflow` / `map` node parked is
 * cancelled first (`parked-child-cancel.ts`, the one copy the region refusal
 * calls too), so no run is left parked under a caller that failed.
 *
 * ⛔ It does not make the engine resume the dropped continuation, nor
 * serialise concurrent branches: that would change what a fan-out means.
 *
 * A traversal that pauses on ONE branch with nothing left to take after it is
 * untouched: the synchronous siblings have completed (concurrent), or the
 * pausing branch is the last one taken (sequential), and the run parks and
 * resumes exactly as before. The later edges are judged as they stand at the
 * pause, with the variables the earlier branch wrote: an edge whose condition
 * does not hold then is not one the run loses; an edge whose condition fails
 * to evaluate is counted as taken, because the run could not have gone past it
 * either way.
 *
 * Inside a region body a pause is refused by the region rule whatever the
 * branch shape, so `runRegion` re-raises this refusal as the region one: the
 * region is the author's fault there, and the containers know that type.
 *
 * ## Recognisable, un-routable, named
 *
 * As the region refusal: recognised by a registered symbol (never
 * `instanceof`, which answers `false` across the ESM and CJS builds), branded
 * a #3863 guard refusal so a `fault` edge cannot route it, and carrying the
 * node whose out-edges diverged, the nodes that suspended and the sub-flows
 * they called as structured FIELDS beside the sentence.
 *
 * ⛔ It carries no `error.code` of its own: the failed run keeps the
 * `EXECUTION_ERROR` code every thrown failure carries, and the closed
 * ADR-0112 ledger in `packages/spec` is not widened for it — the region
 * refusal's choice, for its reason.
 */

/** One node that suspended on a refused branch. */
export interface SuspendedBranchNode {
    /** The node that asked to suspend. */
    readonly nodeId: string;
    /**
     * The child flow a `subflow` / `map` node calls (`config.flowName`).
     * Absent for a node that pauses on its own (a plugin-registered pausing
     * type): recorded honestly as absent rather than filled with invented text.
     */
    readonly subFlowName?: string;
}

/** An out-edge the traversal would still have taken after the branch that suspended. */
export interface UntakenBranchEdge {
    readonly id?: string;
    readonly target: string;
}

export interface BranchSuspensionRefusalFacts {
    /** `concurrent`: two or more unconditional branches suspended; `sequential`: a branch suspended before a later edge. */
    readonly shape: 'concurrent' | 'sequential';
    /** The node whose out-edges led to the branches. */
    readonly forkNodeId: string;
    /** The edge the suspending branch was entered by (`sequential` only). */
    readonly suspendedEdge?: UntakenBranchEdge;
    /** The nodes that suspended, in the order their suspensions arrived. */
    readonly suspended: readonly SuspendedBranchNode[];
    /** The edges left untaken after the suspending branch (`sequential` only; empty otherwise). */
    readonly untakenEdges: readonly UntakenBranchEdge[];
}

const BRANCH_SUSPENSION_REFUSAL: unique symbol = Symbol.for(
    'objectstack.automation.branchSuspensionRefusal',
) as never;

/** The refusal itself — an `Error`, so every reader of a failed run keeps working with no arm of its own. */
export class FlowBranchSuspensionRefusalError extends Error implements BranchSuspensionRefusalFacts {
    readonly shape: 'concurrent' | 'sequential';
    readonly forkNodeId: string;
    readonly suspendedEdge?: UntakenBranchEdge;
    readonly suspended: readonly SuspendedBranchNode[];
    readonly untakenEdges: readonly UntakenBranchEdge[];

    constructor(facts: BranchSuspensionRefusalFacts) {
        super(describeBranchSuspensionRefusal(facts));
        this.name = 'FlowBranchSuspensionRefusalError';
        this.shape = facts.shape;
        this.forkNodeId = facts.forkNodeId;
        if (facts.suspendedEdge !== undefined) this.suspendedEdge = facts.suspendedEdge;
        this.suspended = facts.suspended;
        this.untakenEdges = facts.untakenEdges;
        Object.defineProperty(this, BRANCH_SUSPENSION_REFUSAL, {
            value: true,
            enumerable: false,
            configurable: false,
            writable: false,
        });
        markGuardRefusal(this);
    }
}

const nodeNamed = (n: SuspendedBranchNode): string =>
    n.subFlowName !== undefined ? `'${n.nodeId}' (sub-flow '${n.subFlowName}')` : `'${n.nodeId}'`;

const edgeNamed = (forkNodeId: string, e: UntakenBranchEdge): string =>
    e.id !== undefined ? `'${e.id}' ('${forkNodeId}' → '${e.target}')` : `'${forkNodeId}' → '${e.target}'`;

/**
 * The sentence, built in one place so the names can never disagree with the
 * fields beside them: the limit, why the run is failed rather than parked, and
 * the moves that fix the flow — the prescriptions the parse-time rules give for
 * the shapes a parse can see, plus the child flow, which only this door names.
 */
function describeBranchSuspensionRefusal(facts: BranchSuspensionRefusalFacts): string {
    const { forkNodeId } = facts;
    if (facts.shape === 'concurrent') {
        return (
            `durable pause on concurrent branches: node '${forkNodeId}' runs its unconditional out-edges together, `
            + `and more than one of those branches suspended — node ${facts.suspended.map(nodeNamed).join(', node ')}. `
            + 'A run parks at one place only, so the pause on every other branch would be dropped without a word and '
            + 'the work after it would never run. The run is FAILED rather than parked at one of them, and every '
            + 'child run a `subflow` / `map` node of these branches parked is cancelled. Chain the pausing steps one '
            + 'after another on a single branch, or republish the child flow without a node that suspends, so at '
            + 'most one branch of the fan-out pauses.'
        );
    }
    const via = facts.suspendedEdge !== undefined ? `took edge ${edgeNamed(forkNodeId, facts.suspendedEdge)}, and ` : '';
    return (
        `durable pause before a later branch: node '${forkNodeId}' ${via}node `
        + `${facts.suspended.map(nodeNamed).join(', node ')} suspended on that branch while the same traversal `
        + `still had to take ${facts.untakenEdges.map((e) => `edge ${edgeNamed(forkNodeId, e)}`).join(', ')}. A `
        + `resumed run continues from the node that parked, never back at '${forkNodeId}', so those edges would `
        + 'never be taken and nothing would report it. The run is FAILED rather than parked, and the child run a '
        + '`subflow` / `map` node of that branch parked is cancelled. Make the branch that parks the last one '
        + `'${forkNodeId}' takes (declare its edge after its conditioned siblings, with no unconditional sibling `
        + 'beside it), chain the steps onto one branch so the work after the pause runs on resume, or republish '
        + 'the child flow without a node that suspends.'
    );
}

/**
 * True when `err` is this refusal. Duck-typed on a registered symbol, as
 * `isRegionSuspensionRefusal` is, so the ESM and CJS builds agree.
 */
export function isBranchSuspensionRefusal(err: unknown): err is FlowBranchSuspensionRefusalError {
    return (
        !!err
        && typeof err === 'object'
        && (err as Record<PropertyKey, unknown>)[BRANCH_SUSPENSION_REFUSAL] === true
    );
}

/** The suspended node as the refusal names it: its id and, for a `subflow` / `map`, the child flow. */
function suspendedNodeOf(flow: FlowParsed, signal: FlowSuspendSignal): SuspendedBranchNode {
    const node = flow.nodes.find((n) => n.id === signal.nodeId);
    const flowName = (node?.config as { flowName?: unknown } | undefined)?.flowName;
    return {
        nodeId: signal.nodeId,
        ...(typeof flowName === 'string' && flowName ? { subFlowName: flowName } : {}),
    };
}

/** Cancel each child run the refused suspensions parked, then hand the refusal back for the caller to throw. */
async function refuse(
    host: Pick<DagTraversalHost, 'resolveSuspensionChainForCancel' | 'cancelRun' | 'logger'>,
    signals: readonly FlowSuspendSignal[],
    refusal: FlowBranchSuspensionRefusalError,
): Promise<FlowBranchSuspensionRefusalError> {
    const where = `on a branch of node '${refusal.forkNodeId}'`;
    const reason = `the run that started it failed at a branch that could not carry the pause: ${refusal.message}`;
    for (const signal of signals) {
        await cancelParkedChild(host, { nodeId: signal.nodeId, correlation: signal.correlation }, where, reason);
    }
    return refusal;
}

/** What {@link branchMayPause} reads: the engine's flows, the call-key resolver and the executor registry. */
export interface BranchPauseReader {
    readonly flows: ReadonlyMap<string, FlowParsed>;
    readonly flowCallKey: FlowCallKey;
    readonly nodeExecutors: ReadonlyMap<string, NodeExecutor>;
}

/**
 * Whether a branch entered at `entryId` of `flow` may still pause the run: a
 * node reachable from it (along any edge of `flow`) whose executor declares
 * `supportsPause` or whose type always pauses, or a `subflow` / `map` node
 * whose child flow can suspend — read by `suspendingNode`, the reading the
 * arming gate's region and save-notice halves take, so a call whose child
 * never pauses does not count. A container's region body is not walked: a
 * pause there is the region refusal, a failure, never a suspension.
 */
export function branchMayPause(reader: BranchPauseReader, flow: FlowParsed, entryId: string): boolean {
    const seen = new Set<string>();
    const stack = [entryId];
    while (stack.length > 0) {
        const id = stack.pop() as string;
        if (seen.has(id)) continue;
        seen.add(id);
        const node = flow.nodes.find((n) => n.id === id);
        if (!node) continue;
        if (node.type === 'subflow' || node.type === 'map') {
            const child = (node.config as { flowName?: unknown } | undefined)?.flowName;
            if (typeof child === 'string' && child) {
                const caller = typeof flow.name === 'string' ? flow.name : '';
                const key = reader.flowCallKey(caller, child);
                if (suspendingNode(reader.flows, key, undefined, reader.flowCallKey) !== undefined) return true;
            }
        } else if (
            FLOW_PAUSE_CAPABLE_NODE_TYPES.includes(node.type)
            || reader.nodeExecutors.get(node.type)?.descriptor?.supportsPause === true
        ) {
            return true;
        }
        for (const e of flow.edges) if (e.source === id) stack.push(e.target);
    }
    return false;
}

/**
 * Run a node's unconditional branches together, and keep a second suspension
 * from being dropped behind the first.
 *
 * What is thrown is what `Promise.all` threw — the FIRST rejection to arrive,
 * at the moment it arrives — with one exception. When that first rejection is
 * a suspension and a branch still running MAY pause too (`mayPause`, the
 * reading {@link branchMayPause} gives), the node waits for every branch to
 * settle: two or more suspensions are the concurrent refusal, thrown once each
 * parked child run is cancelled; one is the first suspension, re-thrown.
 *
 * So a fan-out whose other branches cannot pause answers exactly when it did
 * (its synchronous siblings still finish after the run has answered `paused`,
 * the timing the run-end readings of the approvals plugin are built on); only a
 * fan-out with a second branch that may pause waits for it — the population
 * that loses a branch when it does.
 */
export async function runConcurrentBranches(
    host: Pick<DagTraversalHost, 'resolveSuspensionChainForCancel' | 'cancelRun' | 'logger'>,
    node: FlowNodeParsed,
    flow: FlowParsed,
    branches: ReadonlyArray<{ readonly entryId: string; readonly run: Promise<void> }>,
    mayPause: (entryId: string) => boolean,
): Promise<void> {
    const done = branches.map(() => false);
    const rejections: unknown[] = [];
    let remaining = branches.length;
    let wake: () => void = () => {};
    const changed = (): Promise<void> => new Promise<void>((resolve) => { wake = resolve; });
    branches.forEach(({ run }, index) => {
        run.then(
            () => { done[index] = true; remaining--; wake(); },
            (err: unknown) => { done[index] = true; rejections.push(err); remaining--; wake(); },
        );
    });
    while (remaining > 0 && rejections.length === 0) await changed();
    if (rejections.length === 0) return;
    const first = rejections[0];
    if (!isSuspendSignal(first)) throw first;
    // Branches that settled before this frame resumed are already in
    // `rejections`; only one still running that may pause is waited for.
    if (branches.some(({ entryId }, index) => !done[index] && mayPause(entryId))) {
        while (remaining > 0) await changed();
    }
    const signals = rejections.filter(isSuspendSignal);
    if (signals.length < 2) throw first;
    throw await refuse(host, signals, new FlowBranchSuspensionRefusalError({
        shape: 'concurrent',
        forkNodeId: node.id,
        suspended: signals.map((s) => suspendedNodeOf(flow, s)),
        untakenEdges: [],
    }));
}

/**
 * Take one branch of a node's sequential out-edges (a conditioned or an
 * `isDefault` edge): run `branch`, and when it suspends while `later` would
 * still be taken by this traversal, throw the sequential refusal instead of
 * the suspension. `later` is asked only after the suspension, so it judges the
 * later edges against the variables the branch wrote; a suspension with
 * nothing left to take is re-thrown untouched.
 */
export async function runSequentialBranch(
    host: Pick<DagTraversalHost, 'resolveSuspensionChainForCancel' | 'cancelRun' | 'logger'>,
    node: FlowNodeParsed,
    flow: FlowParsed,
    edge: FlowEdgeParsed,
    branch: () => Promise<void>,
    later: () => FlowEdgeParsed[],
): Promise<void> {
    try {
        await branch();
    } catch (err) {
        if (!isSuspendSignal(err)) throw err;
        const untaken = later();
        if (untaken.length === 0) throw err;
        throw await refuse(host, [err], new FlowBranchSuspensionRefusalError({
            shape: 'sequential',
            forkNodeId: node.id,
            suspendedEdge: { ...(edge.id ? { id: edge.id } : {}), target: edge.target },
            suspended: [suspendedNodeOf(flow, err)],
            untakenEdges: untaken.map((e) => ({ ...(e.id ? { id: e.id } : {}), target: e.target })),
        }));
    }
}
