// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38876] The reading behind the arming gate's branch half: does a `subflow`
 * / `map` node whose child flow can suspend sit, on the top-level graph of the
 * armed flow or of any flow its top-level calls reach, on a branch that loses
 * work when it parks?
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
 * [Maintainer ruling 「B 往下查到底（推荐）」, record 7360068553] The reading
 * goes down the call chain: the shape held in the graph of a flow the armed
 * flow calls, at any depth, declines the armed flow too, naming the flow that
 * holds it and the calls that lead there. Measured before this (parent →
 * child holding the shape → grandchild that waits, through `registerFlow` +
 * execute): the parent armed; a concurrent shape answered `paused` and then
 * failed the parent with or without a `fault` edge on its call node (the late
 * failure is not routable); a sequential one failed the parent at once, or
 * routed through that `fault` edge and read as success.
 *
 * A caller is re-judged by {@link AutomationEngine.rejudgeSubflowCallers}
 * whenever a flow its calls reach is registered, so a child or grandchild
 * that registers, or starts to suspend, after the caller armed un-arms it.
 * Not reached here, and met only by the run-time refusal, which fails such a
 * run by name: a run that starts without a trigger (this is the arming gate);
 * the shape held in a flow reached only through region-body calls (a
 * region-body call whose child can suspend is itself declined at arming, by
 * the region half, one level deep); and a pausing node type a plugin registers.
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
    /**
     * [#39237] `sequential` only: the "where only one branch should run" move
     * for the node that branches, as the parse's sequential sentence picks it
     * (`sequentialPauseRefusals`): delete `mode: 'inclusive'` on an inclusive
     * `decision`, mark the otherwise-branch `isDefault: true` on a first-match
     * `decision`, route the branches through a `decision` on any other node.
     */
    readonly onlyOneBranchMove: 'delete_inclusive' | 'mark_default' | 'route_decision';
    /** The `subflow` / `map` node. */
    readonly callNode: { readonly id: string; readonly type: string };
    /** The flow that node calls. */
    readonly child: string;
    /** Where that child can suspend. */
    readonly suspends: SuspendingNode;
    /**
     * The flow whose top-level graph holds the shape: the armed flow itself, or
     * a flow its calls reach (maintainer ruling 「B 往下查到底（推荐）」, record
     * 7360068553).
     */
    readonly holder: string;
    /** The call chain from the armed flow to {@link holder}, both ends included (`[holder]` when they are one flow). */
    readonly through: readonly string[];
}

/** {@link BranchSuspendingCall.onlyOneBranchMove} for node `nodeId` of `flow`. */
function onlyOneBranchMove(flow: FlowParsed, nodeId: string): BranchSuspendingCall['onlyOneBranchMove'] {
    const nodes = (flow as { nodes?: unknown }).nodes;
    const node = (Array.isArray(nodes) ? nodes : []).find((n) => (n as { id?: unknown } | null)?.id === nodeId) as
        | { type?: unknown; config?: { mode?: unknown } }
        | undefined;
    if (node?.type !== 'decision') return 'route_decision';
    return node.config?.mode === 'inclusive' ? 'delete_inclusive' : 'mark_default';
}

/** The trap {@link branchSuspendingCall} reads in ONE flow's own top-level graph, before the holder is known. */
type OwnTrap = Omit<BranchSuspendingCall, 'holder' | 'through'>;

/**
 * The first top-level `subflow` / `map` call of `name` that the fan-out or
 * sequential pause reading refuses in `name`'s OWN top-level graph, judged
 * with "an always-pausing type, or a call whose child can suspend" as the
 * pausing population; `undefined` when none does.
 */
function ownBranchSuspendingCall(
    flows: ReadonlyMap<string, FlowParsed>,
    name: string,
    callKey?: FlowCallKey,
): OwnTrap | undefined {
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
                    onlyOneBranchMove: onlyOneBranchMove(flow, refusal.nodeId),
                    callNode: { id: pause.id, type: pause.type },
                    child: call.child,
                    suspends: call.suspends,
                };
            }
        }
    }
    return undefined;
}

/**
 * The keys of the flows `name`'s top-level `subflow` / `map` nodes call, in
 * declaration order, reachable from its start or not: following a call no run
 * can reach is a deliberate over-approximation, the parse's any-path reading.
 */
function topLevelCallKeys(flows: ReadonlyMap<string, FlowParsed>, name: string, callKey?: FlowCallKey): string[] {
    const nodes = (flows.get(name) as { nodes?: unknown } | undefined)?.nodes;
    const keys: string[] = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
        const n = node as { type?: unknown; config?: { flowName?: unknown } } | null;
        if (!n || (n.type !== 'subflow' && n.type !== 'map') || typeof n.config?.flowName !== 'string') continue;
        keys.push(callKey ? callKey(name, n.config.flowName) : n.config.flowName);
    }
    return keys;
}

/**
 * The first branch trap of `name`: in its own top-level graph, else in the
 * top-level graph of a flow its top-level calls reach, at any depth, depth
 * first in declaration order (maintainer ruling 「B 往下查到底（推荐）」, record
 * 7360068553, staged to this branch half only). Each flow is read once, keyed
 * through `callKey` as a run dispatches the call, so a cycle of calls ends.
 * `undefined` when no flow on the walk holds the shape. A call inside a region
 * body is not followed here: the region half owns region-nested calls, one
 * level deep (`subflow-region-guard.ts`).
 */
export function branchSuspendingCall(
    flows: ReadonlyMap<string, FlowParsed>,
    name: string,
    callKey?: FlowCallKey,
): BranchSuspendingCall | undefined {
    const seen = new Set<string>();
    const walk = (key: string, through: readonly string[]): BranchSuspendingCall | undefined => {
        if (seen.has(key)) return undefined;
        seen.add(key);
        if (!flows.has(key)) return undefined;
        const own = ownBranchSuspendingCall(flows, key, callKey);
        if (own) return { ...own, holder: key, through };
        for (const next of topLevelCallKeys(flows, key, callKey)) {
            const found = walk(next, [...through, next]);
            if (found) return found;
        }
        return undefined;
    };
    return walk(name, [name]);
}

const edgeName = (edge: FlowPauseEdgeRef): string =>
    edge.id !== undefined ? `'${edge.id}' ('${edge.source}' → '${edge.target}')` : `'${edge.source}' → '${edge.target}'`;

/**
 * The sentence the warn and the `/_status` reason share: the branching node,
 * the branches, the call and where its child suspends, why the run would fail,
 * and the move that makes the flow armable.
 */
export function describeBranchSuspendingCall(trap: BranchSuspendingCall): string {
    const { shape, nodeId, branches, untaken, callNode, child, suspends, holder, through } = trap;
    // Nested: the shape sits in a flow the armed flow calls; the sentence names it and the calls that lead there.
    const its = through.length > 1
        ? `the flow it calls, '${holder}' (reached through ${through.map((f) => `'${f}'`).join(' → ')}): its`
        : 'its';
    const call =
        `\`${callNode.type}\` node '${callNode.id}' calls child flow '${child}', which can suspend the run at ` +
        describeSuspendingNode(child, suspends);
    const reached = branches
        .map(({ edge, pauses }) => `edge ${edgeName(edge)} reaches ${pauses.map((p) => `'${p.id}'`).join(', ')}`)
        .join('; ');
    if (shape === 'decision_without_fallback') {
        return (
            `${its} \`decision\` node '${nodeId}' declares conditions but no fallback edge (none labelled 'default' or ` +
            `marked isDefault: true), and its branches reach steps that park the run (${reached}); its ${call}. A ` +
            `run that matches none of the conditions takes every branch together, and a run parks at one place ` +
            `only, so that run would be failed by name the first time that child suspends. Mark one of ` +
            `'${nodeId}''s branch edges isDefault: true (or label it 'default'), so a run that matches no ` +
            `condition takes exactly one branch`
        );
    }
    if (shape === 'concurrent') {
        return (
            `${its} node '${nodeId}' fans out to branches that run together and that each reach a step that parks the ` +
            `run (${reached}), and its ${call}. A run parks at one place only, so the run would be failed by name the ` +
            `first time that child suspends, after the requests on both branches opened. Chain '${callNode.id}' and ` +
            `the other pausing step one after another on a single branch`
        );
    }
    const [{ edge }] = branches;
    // [#39237] The same three endings as the parse's sequential sentence.
    const onlyOne =
        trap.onlyOneBranchMove === 'delete_inclusive'
            ? `where only one of the branches should run, delete \`mode: 'inclusive'\` on '${nodeId}', so the ` +
              `decision takes only the first edge whose condition holds`
            : trap.onlyOneBranchMove === 'mark_default'
              ? `where a sibling is the otherwise-branch, mark it \`isDefault: true\` instead of leaving it ` +
                `unconditional, and keep one \`isDefault\` edge per node: this \`decision\` already takes only ` +
                `the first edge whose condition holds`
              : `where only one of the branches should run, route them through a \`decision\`, which takes only ` +
                `the first edge whose condition holds`;
    return (
        `${its} node '${nodeId}' takes edge ${edgeName(edge)} before ${untaken.map(edgeName).join(', ')}, that ` +
        `edge's branch reaches '${callNode.id}', and its ${call}. A resumed run continues from where it parked, ` +
        `never back at '${nodeId}', so the run would be failed by name the first time that child suspends, and ` +
        `the later edges would never be taken. Make that branch the last one '${nodeId}' takes, or chain the work ` +
        `after it onto that branch, or, ${onlyOne}`
    );
}
