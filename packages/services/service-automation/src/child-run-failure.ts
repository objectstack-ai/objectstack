// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A called run, or a `map` item, that paused and FAILS later: how its failure
 * reaches the step that waits for it.
 *
 * A run that fails inside the call answers its caller there, and the caller's
 * step fails like any other: its `fault` edge is followed, or the flow goes on
 * past it (./continue-on-error.ts). A run that paused first ends when its
 * caller is parked, so the engine resumes the caller with the failure and runs
 * the waiting step again, as it does for a finished `map` item. The step reads
 * the failure here and answers it as it would have inside the call, so one rule
 * judges both.
 *
 * A caller whose step takes no failure ({@link takesChildRunFailure}) is not
 * resumed: it fails where it waited, with every run above it
 * (`SubflowBubbleModule#failAncestors`).
 */

import type { FlowNodeParsed, FlowParsed, FlowRunSummary } from '@objectstack/spec/automation';
import type { AutomationContext, ResumeSignal } from '@objectstack/spec/contracts';
import { continuesOnError, decidesTheWay } from './continue-on-error.js';
import { nestedChildRunId } from './engine-run-log.js';
import { engineBuilt, type SuspendedRun } from './engine-resume.js';
import type { CarriedRefusal } from './inner-refusal.js';

/** A nested run that failed after it had paused, as the step that waits for it reads it. */
export interface ChildRunFailure extends CarriedRefusal {
    readonly runId: string;
    readonly error: string;
}

/** The handoff variable. Engine-owned, like `$mapItemDone`: a caller cannot write it. */
function childRunFailedVariable(nodeId: string): string {
    return `${nodeId}.$childRunFailed`;
}

/** The signal that tells the step `nodeId` that the run it waits for failed. */
export function childRunFailedSignal(nodeId: string, failure: ChildRunFailure): ResumeSignal {
    return engineBuilt({ variables: { [childRunFailedVariable(nodeId)]: failure } }, failure.runId);
}

/** The failure `signal` tells the step `nodeId`, if it tells one. */
export function childRunFailureOf(signal: ResumeSignal, nodeId: string): ChildRunFailure | undefined {
    return signal.variables?.[childRunFailedVariable(nodeId)] as ChildRunFailure | undefined;
}

/** Read the failure handed to the step `nodeId`, once: a later entry to the step does not find it. */
export function takeChildRunFailure(variables: Map<string, unknown>, nodeId: string): ChildRunFailure | undefined {
    const key = childRunFailedVariable(nodeId);
    const failure = variables.get(key) as ChildRunFailure | undefined;
    variables.delete(key);
    return failure;
}

/**
 * Does the step `node` of `flow` do anything with the failure of the run it
 * waits for? It does when the author drew a `fault` edge on it, under every
 * strategy, and when the flow goes on after a failed step; not past a `subflow`
 * that picks the way by a label. Only the two built-in steps read the handoff.
 */
export function takesChildRunFailure(flow: FlowParsed, node: FlowNodeParsed): boolean {
    if (node.type !== 'subflow' && node.type !== 'map') return false;
    return (continuesOnError(flow) && (node.type === 'map' || !decidesTheWay(node, flow, false)))
        || flow.edges.some((e) => e.source === node.id && e.type === 'fault' && flow.nodes.some((n) => n.id === e.target));
}

/**
 * Has `caller` gone on past the run `runId`, which it called? It has when a
 * `subflow` or `map` step called that run (`context` is the run's own) and the
 * caller's pause does not wait for it: those two steps park on the run they
 * called, by its id. Any other step may park on a run under a key of its own,
 * so a caller it parked is not read as gone on, as long as the run it called
 * carries no link of those two. A run context begins as a copy of its caller's:
 * a step type of a plugin that starts runs by itself, in a run that a `subflow`
 * or `map` called, has to drop `$parentNodeId` and `$parentMapNode` from it.
 */
export function wentPastRun(caller: Pick<SuspendedRun, 'correlation'>, runId: string, context: AutomationContext | undefined): boolean {
    const link = context as { $parentNodeId?: unknown; $parentMapNode?: unknown } | undefined;
    if (link?.$parentNodeId === undefined && link?.$parentMapNode === undefined) return false;
    return nestedChildRunId(caller.correlation) !== runId;
}

/**
 * The totals a failed run adds to the step that waited for it. What it wrote
 * counts. Its own failures do not: the step's failure is that one, counted once.
 */
export function totalsOfFailedRun(summary: FlowRunSummary | undefined): FlowRunSummary | undefined {
    if (!summary) return undefined;
    const { failed: _failed, ...totals } = summary;
    return totals as FlowRunSummary;
}
