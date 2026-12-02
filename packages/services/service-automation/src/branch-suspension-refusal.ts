import type { FlowEdgeParsed, FlowNodeParsed, FlowParsed } from '@objectstack/spec/automation';
import type { DagTraversalHost } from './dag-traversal.js';
import type { AutomationEngine, SuspendedRun } from './engine.js';
import { waitOfPausedRun } from './engine-resume.js';
import { buildRunTrigger } from './engine-run-trigger.js';
import { isSuspendSignal, type FlowSuspendSignal } from './engine-signals.js';
import { markGuardRefusal } from './guard-refusal.js';
import { cancelParkedChild } from './parked-child-cancel.js';
import { isRegionSuspensionRefusal } from './region-suspension-refusal.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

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
 * type (ADR-0018). Those shapes are met HERE, on the suspensions that actually
 * happen — whatever node raised them, a child flow's plugin-registered pausing
 * type included.
 *
 * ## What the refusal does, and WHEN
 *
 * It FAILS the run, loud and named, where the engine used to keep one pause
 * and drop the rest — the region refusal's answer to the same limit
 * (`region-suspension-refusal.ts`), and for the same reason: "prefer failing to
 * falling back". Each child run a refused `subflow` / `map` node parked is
 * cancelled (`parked-child-cancel.ts`, the one copy the region refusal calls
 * too), so no run is left parked under a caller that failed.
 *
 * ⛔ It never delays a pause and never waits on a branch. A fan-out answers at
 * its first rejection, as `Promise.all` did: when that is a suspension the run
 * parks and its continuation is stored exactly as before — the same moment,
 * the same step log ending at the node it parked on. The branches still
 * running are watched from there ({@link watchLateBranches}, armed by the
 * three places that store a pause): when one of them later suspends too, or
 * ends in this refusal or a region refusal, the PARKED run is failed after the
 * fact — its suspension claimed as a resume claims it, a `failed` record
 * written from its pause, its ancestors failed as a failed child fails them,
 * and every child run the suspensions parked cancelled. A run a decision has
 * already moved on is not touched; that is said at `error`, and the late
 * child is cancelled. A sibling that never settles keeps nothing waiting: the
 * run stays parked, as on base. A rejection collected before the node answers
 * decides at once: two suspensions, or a suspension beside one of these
 * refusals, fail the run before anything is stored. When the first rejection
 * is a failure the run fails as before, and a branch that suspends after it
 * has its child run cancelled, since nothing will resume it.
 *
 * Not changed: a sibling that FAILS (with anything but these refusals) after
 * another branch parked is dropped, as it always was — `Promise.all`'s
 * arrival-order outcome; this refusal does not widen to it.
 *
 * A traversal that pauses on ONE branch with nothing left to take after it is
 * untouched: the synchronous siblings settle as before (concurrent), or the
 * pausing branch is the last one taken (sequential), and the run parks and
 * resumes exactly as before. The later edges of a sequential traversal are
 * judged as they stand at the pause, with the variables the earlier branch
 * wrote: an edge whose condition does not hold then is not one the run loses;
 * an edge whose condition fails to evaluate is counted as taken, because the
 * run could not have gone past it either way.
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
 * ⛔ It carries no `error.code` of its own, and the closed ADR-0112 ledger in
 * `packages/spec` is not widened for it — the region refusal's choice, for its
 * reason. Unlike the region refusal it logs no failure step: it is thrown from
 * the traversal, not from a node's executor, so the failed run carries it as
 * its `error`, and its step log ends where the branches stopped (a run failed
 * after it parked keeps the log it parked with).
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
            + 'the work after it would never run. The run is FAILED, even where it had already parked on the first '
            + 'of them, and every child run a `subflow` / `map` node of these branches parked is cancelled. Chain the '
            + 'pausing steps one '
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
        // The run fails here, so a fan-out this suspension answered for has
        // nothing left to park on: what its other branches park is cancelled.
        drainLateBranches(host, signal, reason);
    }
    return refusal;
}

/** A refusal that fails a run at a pause it cannot carry: this one, or the region one. */
export function isPauseRefusal(err: unknown): boolean {
    return isBranchSuspensionRefusal(err) || isRegionSuspensionRefusal(err);
}

/** The branches of one fan-out still running when its first suspension answered for it. */
interface LateBranches {
    readonly forkNodeId: string;
    readonly flow: FlowParsed;
    /** Every rejection after the first, in arrival order, once every branch has settled. */
    readonly rejections: Promise<readonly unknown[]>;
}

/**
 * The fan-outs a suspension answered for while branches of theirs were still
 * running, innermost first. Keyed by the signal itself, which travels up the
 * traversal unchanged to the place that stores the pause.
 */
const LATE_BRANCHES = new WeakMap<FlowSuspendSignal, LateBranches[]>();

type CancelHost = Pick<DagTraversalHost, 'resolveSuspensionChainForCancel' | 'cancelRun' | 'logger'>;

/**
 * The run failed (or is being failed) where `signal` would have parked it:
 * cancel the child run every suspension still to come from those fan-outs
 * parks, deepest first. Never awaited by the traversal; every failure inside
 * is logged by {@link cancelParkedChild}.
 */
export function drainLateBranches(host: CancelHost, signal: FlowSuspendSignal, reason: string): void {
    for (const late of LATE_BRANCHES.get(signal) ?? []) cancelLateSuspensions(host, late.rejections, late.forkNodeId, reason);
}

function cancelLateSuspensions(
    host: CancelHost,
    rejections: Promise<readonly unknown[]>,
    forkNodeId: string,
    reason: string,
): void {
    void rejections.then(async (late) => {
        for (const err of late) {
            if (!isSuspendSignal(err)) continue;
            await cancelParkedChild(host, err, `on a branch of node '${forkNodeId}' after the run had failed`, reason);
            drainLateBranches(host, err, reason);
        }
    });
}

/**
 * Run a node's unconditional branches together.
 *
 * The node answers at its FIRST rejection, at the moment it arrives, as
 * `Promise.all` did — so a pause is never delayed and nothing waits on a
 * branch that may never settle. What changes is what happens to the rest:
 *
 *  - first a suspension, and nothing else collected yet: it is thrown, the
 *    run parks as before, and the branches still running are recorded on the
 *    signal for {@link watchLateBranches}, which fails the parked run if one
 *    of them later suspends or ends in a pause refusal;
 *  - first a suspension, and before this frame resumed a second suspension or
 *    a pause refusal already arrived: the concurrent refusal (or that
 *    refusal) is thrown at once, nothing is stored, and the children parked
 *    are cancelled;
 *  - first anything else: it is thrown, as before, and a branch that suspends
 *    after it has its child run cancelled, since no run will resume it.
 */
export async function runConcurrentBranches(
    host: CancelHost,
    node: FlowNodeParsed,
    flow: FlowParsed,
    branches: ReadonlyArray<Promise<void>>,
): Promise<void> {
    const rejections: unknown[] = [];
    let remaining = branches.length;
    let wake: () => void = () => {};
    let allSettled: () => void = () => {};
    const settled = new Promise<void>((resolve) => { allSettled = resolve; });
    const changed = (): Promise<void> => new Promise<void>((resolve) => { wake = resolve; });
    const settle = (): void => {
        remaining--;
        if (remaining === 0) allSettled();
        wake();
    };
    for (const run of branches) {
        run.then(settle, (err: unknown) => { rejections.push(err); settle(); });
    }
    if (branches.length === 0) allSettled();
    while (remaining > 0 && rejections.length === 0) await changed();
    if (rejections.length === 0) return;
    const first = rejections[0];
    const collected = rejections.slice(1);
    const rest = settled.then(() => rejections.slice(1 + collected.length));
    const reason = (message: string) => `the run that started it failed at a branch that could not carry the pause: ${message}`;
    if (!isSuspendSignal(first)) {
        // A failure answers for the node, as before; a suspension already
        // collected or still to come beside it parks a child nobody resumes.
        const message = first instanceof Error ? first.message : String(first);
        cancelLateSuspensions(host, settled.then(() => rejections.slice(1)), node.id, reason(message));
        throw first;
    }
    const collectedSignals = collected.filter(isSuspendSignal);
    const collectedRefusal = collected.find(isPauseRefusal);
    if (collectedSignals.length > 0) {
        throw await refuseConcurrent(host, node, flow, [first, ...collectedSignals], rest);
    }
    if (collectedRefusal !== undefined) {
        const message = (collectedRefusal as Error).message;
        await cancelParkedChild(host, first, `on a branch of node '${node.id}'`, reason(message));
        drainLateBranches(host, first, reason(message));
        cancelLateSuspensions(host, rest, node.id, reason(message));
        throw collectedRefusal;
    }
    // Nothing collected but the suspension: the run parks on it now, and the
    // branches still running are judged once they settle.
    const late = LATE_BRANCHES.get(first) ?? [];
    late.push({ forkNodeId: node.id, flow, rejections: settled.then(() => rejections.slice(1)) });
    LATE_BRANCHES.set(first, late);
    throw first;
}

/** The concurrent refusal over `signals`, each parked child cancelled; suspensions still to come cancel theirs. */
async function refuseConcurrent(
    host: CancelHost,
    node: FlowNodeParsed,
    flow: FlowParsed,
    signals: readonly FlowSuspendSignal[],
    rest: Promise<readonly unknown[]>,
): Promise<FlowBranchSuspensionRefusalError> {
    const refusal = await refuse(host, signals, new FlowBranchSuspensionRefusalError({
        shape: 'concurrent',
        forkNodeId: node.id,
        suspended: signals.map((s) => suspendedNodeOf(flow, s)),
        untakenEdges: [],
    }));
    cancelLateSuspensions(host, rest, node.id, `the run that started it failed at a branch that could not carry the pause: ${refusal.message}`);
    return refusal;
}

/** What {@link watchLateBranches} reads and writes: the claim a resume takes, the failed record, the ancestor walk. */
export interface LateBranchHost extends CancelHost {
    readonly loadSuspendedRunStrict: AutomationEngine['loadSuspendedRunStrict'];
    readonly claimAdvance: AutomationEngine['claimAdvance'];
    readonly evictConsumedSuspension: AutomationEngine['evictConsumedSuspension'];
    readonly forgetSuspendedRun: AutomationEngine['forgetSuspendedRun'];
    readonly recordLog: AutomationEngine['recordLog'];
    readonly failAncestors: AutomationEngine['failAncestors'];
}

/**
 * The body of `AutomationEngine.watchLateBranches`, armed by every place that
 * stores a pause (`execute`, a retry attempt, a resume that parks again) right
 * after it has stored it — so it never delays the pause, and a sibling that
 * never settles leaves the run parked as base did.
 *
 * When a branch that was still running behind `signal` later suspends, or
 * ends in a pause refusal (a branch or region refusal raised inside it), the
 * parked run `runId` cannot carry it, and is failed:
 *
 *  1. the suspension is CLAIMED as a resume claims it; a run a decision has
 *     already moved on (`lost`, or no row) is not touched, and an `error`
 *     says the late branch's work was not carried; an unreadable store says
 *     so at `error` too;
 *  2. a `failed` record is written from the stored pause (its step log ends
 *     at the node it parked on, as a run failed where it waited does), with
 *     the concurrent refusal — or the late refusal — as its error, and the
 *     run's ancestors are failed as a failed child run fails them;
 *  3. every child run the suspensions parked, the stored one's included, is
 *     cancelled.
 *
 * #4632 verdict: the caller was answered `paused` and the run is now
 * `failed`, so the answer it holds is stale: said once at `error`, naming the
 * run and the refusal.
 */
export async function watchLateBranches(this: LateBranchHost, runId: string, signal: FlowSuspendSignal): Promise<void> {
    const entries = LATE_BRANCHES.get(signal);
    if (!entries || entries.length === 0) return;
    const settled = await Promise.all(entries.map(async (e) => ({ entry: e, late: await e.rejections })));
    const lateSignals: Array<{ entry: LateBranches; signal: FlowSuspendSignal }> = [];
    let lateRefusal: Error | undefined;
    for (const { entry, late } of settled) {
        for (const err of late) {
            if (isSuspendSignal(err)) lateSignals.push({ entry, signal: err });
            else if (lateRefusal === undefined && isPauseRefusal(err)) lateRefusal = err as Error;
        }
    }
    if (lateSignals.length === 0 && lateRefusal === undefined) return;
    const message = lateSignals.length > 0
        ? new FlowBranchSuspensionRefusalError({
            shape: 'concurrent',
            forkNodeId: lateSignals[0].entry.forkNodeId,
            suspended: [signal, ...lateSignals.map((l) => l.signal)].map((s) => suspendedNodeOf(lateSignals[0].entry.flow, s)),
            untakenEdges: [],
        }).message
        : (lateRefusal as Error).message;
    const reason = `the run that started it failed at a branch that could not carry the pause: ${message}`;
    const failed = await failParkedRun(this, runId, message);
    if (failed) {
        await cancelParkedChild(this, signal, `on a branch of the run '${runId}'`, reason);
    }
    for (const { entry, signal: late } of lateSignals) {
        await cancelParkedChild(this, late, `on a branch of node '${entry.forkNodeId}'`, reason);
        drainLateBranches(this, late, reason);
    }
    this.logger.error(
        failed
            ? `[automation] run '${runId}' was answered 'paused' at node '${signal.nodeId}', and a branch still running beside ` +
                `it then could not carry its own pause, so the run is now FAILED: ${message}`
            : `[automation] run '${runId}' parked at node '${signal.nodeId}', and a branch still running beside it then could ` +
                `not carry its own pause, but the run had already moved on from that pause (a decision resumed it), so ` +
                `nothing was failed and that branch's work is lost; its child run was cancelled: ${message}`,
    );
}

/** Claim the stored pause of `runId` and fail the run where it waited; `false` when there is no pause left to fail. */
async function failParkedRun(host: LateBranchHost, runId: string, error: string): Promise<boolean> {
    let run: SuspendedRun | null;
    try {
        run = await host.loadSuspendedRunStrict(runId);
    } catch (err) {
        // #4632 verdict: DURABILITY, `error`: the run may still read paused
        // over a branch it can never carry.
        host.logger.error(
            `[automation] run '${runId}' had to be failed because a branch beside its pause could not carry its own, ` +
                `but the suspended-run store could not be read, so the run may still read paused. Once the store ` +
                `answers, cancel it with cancelRun('${runId}'). The read failure is in this record's meta.`,
            undefined,
            describeThrownForLog(err),
        );
        return false;
    }
    if (!run) return false;
    const claim = await host.claimAdvance(run);
    if (claim.kind === 'lost') {
        host.evictConsumedSuspension(runId);
        return false;
    }
    if (claim.kind === 'unavailable') {
        host.logger.error(
            `[automation] run '${runId}' had to be failed because a branch beside its pause could not carry its own, ` +
                `but the suspended-run store did not answer the claim, so whether the pause was consumed is unknown ` +
                `and the run may still read paused. Once the store answers, cancel it with cancelRun('${runId}'): ` +
                `${claim.message}`,
        );
        return false;
    }
    await host.forgetSuspendedRun(run, 'failed', claim.kind === 'claimed');
    const durationMs = Date.now() - run.startTime;
    host.recordLog({
        id: run.runId,
        flowName: run.flowName,
        flowVersion: run.flowVersion,
        status: 'failed',
        startedAt: run.startedAt,
        completedAt: new Date().toISOString(),
        durationMs,
        waitMs: waitOfPausedRun(run, durationMs),
        trigger: buildRunTrigger(run.context),
        steps: run.steps,
        error,
    }, run.context);
    await host.failAncestors(run.context, error);
    return true;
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
