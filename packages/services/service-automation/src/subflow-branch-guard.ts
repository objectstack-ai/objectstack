// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38876] The reading behind the arming gate's branch half: does a `subflow`
 * / `map` node whose child flow can suspend sit, on a flow's top-level graph,
 * on a branch that loses work when it parks?
 *
 * A run parks at ONE place, and a resumed run continues from the node that
 * parked, never back at the node whose out-edges led there. So two shapes
 * lose work when a branch pauses (`branch-suspension-refusal.ts` measures
 * both, and is the run-time door that fails such a run):
 *
 *  - **concurrent**: two branches of one fan-out (a node's unconditional
 *    out-edges, run together) each reach a node that parks the run;
 *  - **sequential**: a conditioned or `isDefault` branch reaches one while the
 *    same traversal still has an edge to take after it.
 *
 * The flow parse refuses both shapes for the node types that ALWAYS park
 * (`flow-concurrent-pause.ts` in `packages/spec`). It cannot see a `subflow` /
 * `map`: whether that node parks is a fact of ANOTHER flow, which may register
 * after the caller (ruling D keeps them unjudged by type). The engine holds
 * the child, so it asks the SAME two readings here with a wider population —
 * those types, or a `subflow` / `map` whose child can suspend
 * ({@link suspendingNode}, the #28840 reading the region half reads too) —
 * and {@link AutomationEngine.activateFlowTrigger} declines to arm a flow the
 * readings refuse because of such a call (maintainer ruling 「38876 选 A」,
 * record 7336647907: one traversal model, no engine copy). A shape the
 * readings refuse with no call on it is the parse's, which never lets it
 * register.
 *
 * A caller is re-judged by {@link AutomationEngine.rejudgeSubflowCallers}
 * whenever a flow its calls reach is registered, so a child that registers, or
 * starts to suspend, after the caller armed un-arms it. Not reached here, and
 * met only by the run-time refusal, which fails such a run by name: a run that
 * starts without a trigger (this is the arming gate); the shape inside a
 * called child's own graph, when the child has no trigger of its own (the
 * reading is the armed flow's top-level graph, one level deep, as the region
 * half's is); and a pausing node type a plugin registers.
 */

import {
    FLOW_PAUSE_CAPABLE_NODE_TYPES,
    concurrentPauseRefusals,
    sequentialPauseRefusals,
} from '@objectstack/spec/automation';
import type { ConcurrentPauseRefusal, FlowParsed, FlowPauseEdgeRef, FlowPauseNodeView } from '@objectstack/spec/automation';
import { describeSuspendingNode, suspendingNode, type FlowCallKey } from './subflow-notice-guard.js';
import type { SuspendingNode } from './subflow-notice-guard.js';

/** A top-level `subflow` / `map` call whose child can suspend, on a branch that loses work when it parks. */
export interface BranchSuspendingCall {
    /**
     * Which shape, as the spec reading names it: two pausing branches of one
     * fan-out, the same over a `decision` without a fallback edge, or a branch
     * that parks before later edges.
     */
    readonly shape: ConcurrentPauseRefusal['shape'];
    /** The node whose out-edges branch. */
    readonly nodeId: string;
    /** Every branch the reading names: the edge it leaves `nodeId` by and the pausing nodes it reaches. */
    readonly branches: ReadonlyArray<{ readonly edge: FlowPauseEdgeRef; readonly pauses: readonly FlowPauseNodeView[] }>;
    /** `sequential` only: the edges never taken once that branch parks. */
    readonly untaken: readonly FlowPauseEdgeRef[];
    /** The `subflow` / `map` node. */
    readonly callNode: { readonly id: string; readonly type: string };
    /** The flow that node calls. */
    readonly child: string;
    /** Where that child can suspend. */
    readonly suspends: SuspendingNode;
}

/**
 * The first top-level `subflow` / `map` call of `name` that the fan-out or
 * sequential pause reading refuses, judged with "an always-pausing type, or a
 * call whose child can suspend" as the pausing population; `undefined` when
 * none does.
 */
export function branchSuspendingCall(
    flows: ReadonlyMap<string, FlowParsed>,
    name: string,
    callKey?: FlowCallKey,
): BranchSuspendingCall | undefined {
    const flow = flows.get(name);
    if (!flow) return undefined;
    const children = new Map<string, { child: string; suspends: SuspendingNode | undefined }>();
    const childOf = (node: FlowPauseNodeView): { child: string; suspends: SuspendingNode | undefined } | undefined => {
        if (node.type !== 'subflow' && node.type !== 'map') return undefined;
        const child = (node.config as { flowName?: unknown } | undefined)?.flowName;
        if (typeof child !== 'string') return undefined;
        let read = children.get(node.id);
        if (!read) {
            const key = callKey ? callKey(name, child) : child;
            read = { child, suspends: suspendingNode(flows, key, undefined, callKey) };
            children.set(node.id, read);
        }
        return read;
    };
    const pauses = (node: FlowPauseNodeView): boolean =>
        FLOW_PAUSE_CAPABLE_NODE_TYPES.includes(node.type) || childOf(node)?.suspends !== undefined;

    for (const refusal of [...concurrentPauseRefusals(flow, pauses), ...sequentialPauseRefusals(flow, pauses)]) {
        for (const branch of refusal.branches) {
            for (const pause of branch.pauses) {
                const call = childOf(pause);
                if (!call?.suspends) continue;
                return {
                    shape: refusal.shape,
                    nodeId: refusal.nodeId,
                    branches: refusal.branches,
                    untaken: refusal.untaken ?? [],
                    callNode: { id: pause.id, type: pause.type },
                    child: call.child,
                    suspends: call.suspends,
                };
            }
        }
    }
    return undefined;
}

const edgeName = (edge: FlowPauseEdgeRef): string =>
    edge.id !== undefined ? `'${edge.id}' ('${edge.source}' → '${edge.target}')` : `'${edge.source}' → '${edge.target}'`;

/**
 * The sentence the warn and the `/_status` reason share: the branching node,
 * the branches, the call and where its child suspends, why the run would fail,
 * and the move that makes the flow armable.
 */
export function describeBranchSuspendingCall(trap: BranchSuspendingCall): string {
    const { shape, nodeId, branches, untaken, callNode, child, suspends } = trap;
    const call =
        `\`${callNode.type}\` node '${callNode.id}' calls child flow '${child}', which can suspend the run at ` +
        describeSuspendingNode(child, suspends);
    const reached = branches
        .map(({ edge, pauses }) => `edge ${edgeName(edge)} reaches ${pauses.map((p) => `'${p.id}'`).join(', ')}`)
        .join('; ');
    if (shape === 'decision_without_fallback') {
        return (
            `its \`decision\` node '${nodeId}' declares conditions but no fallback edge (none labelled 'default' or ` +
            `marked isDefault: true), and its branches reach steps that park the run (${reached}); its ${call}. A ` +
            `run that matches none of the conditions takes every branch together, and a run parks at one place ` +
            `only, so that run would be failed by name the first time that child suspends. Mark one of ` +
            `'${nodeId}''s branch edges isDefault: true (or label it 'default'), so a run that matches no ` +
            `condition takes exactly one branch`
        );
    }
    if (shape === 'concurrent') {
        return (
            `its node '${nodeId}' fans out to branches that run together and that each reach a step that parks the ` +
            `run (${reached}), and its ${call}. A run parks at one place only, so the run would be failed by name the ` +
            `first time that child suspends, after the requests on both branches opened. Chain '${callNode.id}' and ` +
            `the other pausing step one after another on a single branch`
        );
    }
    const [{ edge }] = branches;
    return (
        `its node '${nodeId}' takes edge ${edgeName(edge)} before ${untaken.map(edgeName).join(', ')}, that ` +
        `edge's branch reaches '${callNode.id}', and its ${call}. A resumed run continues from where it parked, ` +
        `never back at '${nodeId}', so the run would be failed by name the first time that child suspends, and ` +
        `the later edges would never be taken. Make that branch the last one '${nodeId}' takes, or chain the work ` +
        `after it onto that branch, or, where only one of the branches should run, route them through a ` +
        `\`decision\`, which takes only the first edge whose condition holds`
    );
}
