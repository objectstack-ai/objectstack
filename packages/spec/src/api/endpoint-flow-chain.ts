// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0138 D2b, the call chain: which flows an anonymous flow endpoint's target
 * reaches through `subflow` and `map` steps.
 *
 * The rule: an anonymous endpoint (`authRequired: false`, `type: 'flow'`)
 * cannot reach a system-elevated flow (`runAs: 'system'`), directly or through
 * `subflow` or `map` steps at any depth. A `subflow` or `map` step starts the
 * flow its `config.flowName` names under that flow's OWN `runAs`, not its
 * caller's, so the publish refusal in `endpoint-publish-gate.ts` section (f)
 * judges every flow the target reaches that way, not only the target.
 *
 * This module is the graph half of that judge and nothing else: it indexes a
 * set of flow bodies by name and walks one chain from a start flow. It reads
 * bodies structurally, so a parsed flow and a stored body read as it sits are
 * both accepted. The steps are found at every region depth (a `subflow` inside
 * a `loop` body or a `try_catch` region counts) by the one walker that means
 * "every node in this flow", `collectFlowGraphs`.
 *
 * - **Cycles terminate.** Each flow name is visited once per walk.
 * - **An unresolved step fails closed.** A step naming a flow the index does
 *   not hold is reported as `unresolved`, and the gate refuses it: publish
 *   cannot show what such a chain reaches. That is the publish gate's policy
 *   for an unresolved `config.flowName` already (`flow-subflow-unknown` is an
 *   error at the runtime publish gate).
 * - **Several bodies under one name** (a registry copy and a loader copy of the
 *   same flow) are read as one flow whose steps are the union of theirs and
 *   which is elevated when any of them declares `runAs: 'system'`.
 */

import { collectFlowGraphs } from '../automation/control-flow.zod';
import type { FlowEdgeParsed, FlowNodeParsed } from '../automation/flow.zod';

/** The node types whose `config.flowName` starts another flow (ADR-0037). */
const FLOW_CALLING_NODE_TYPES: ReadonlySet<string> = new Set(['subflow', 'map']);

/** What the chain walk reads of a flow: its `name`, `runAs` and `nodes`. */
export interface FlowChainCandidate {
    readonly name?: unknown;
    readonly runAs?: unknown;
    readonly nodes?: unknown;
    readonly edges?: unknown;
}

/**
 * The flow names a flow's `subflow` and `map` steps call, at every region
 * depth, in first-seen order, each once.
 */
export function flowCalledFlowNames(flow: FlowChainCandidate | null | undefined): string[] {
    if (!flow || typeof flow !== 'object' || !Array.isArray(flow.nodes)) return [];
    const called = new Set<string>();
    const graphs = collectFlowGraphs({
        nodes: flow.nodes as FlowNodeParsed[],
        edges: Array.isArray(flow.edges) ? (flow.edges as FlowEdgeParsed[]) : [],
    });
    for (const graph of graphs) {
        for (const node of graph.nodes) {
            if (!FLOW_CALLING_NODE_TYPES.has(node.type)) continue;
            const config = node.config as { flowName?: unknown } | undefined;
            const name = typeof config?.flowName === 'string' ? config.flowName.trim() : '';
            if (name !== '') called.add(name);
        }
    }
    return [...called];
}

/** A set of flow bodies indexed by name, for {@link walkFlowChain}. */
export interface FlowChainIndex {
    /** Flow name → the indexes of the bodies of that name. */
    readonly indexesByName: ReadonlyMap<string, readonly number[]>;
    /** Flow name → the flows its steps call (the union over its bodies). */
    readonly callsByName: ReadonlyMap<string, readonly string[]>;
    /** Flow name → the indexes of its bodies declaring `runAs: 'system'`. */
    readonly elevatedByName: ReadonlyMap<string, readonly number[]>;
}

/** Index flow bodies by name. A body with no string `name` is not indexed. */
export function indexFlowChain(
    flows: readonly (FlowChainCandidate | null | undefined)[] | undefined,
): FlowChainIndex {
    const indexesByName = new Map<string, number[]>();
    const calls = new Map<string, Set<string>>();
    const elevatedByName = new Map<string, number[]>();
    (flows ?? []).forEach((flow, index) => {
        if (!flow || typeof flow !== 'object') return;
        if (typeof flow.name !== 'string' || flow.name === '') return;
        const name = flow.name;
        const indexes = indexesByName.get(name);
        if (indexes) indexes.push(index);
        else indexesByName.set(name, [index]);
        const set = calls.get(name) ?? new Set<string>();
        for (const called of flowCalledFlowNames(flow)) set.add(called);
        calls.set(name, set);
        if (flow.runAs === 'system') {
            const elevated = elevatedByName.get(name);
            if (elevated) elevated.push(index);
            else elevatedByName.set(name, [index]);
        }
    });
    const callsByName = new Map<string, readonly string[]>();
    for (const [name, set] of calls) callsByName.set(name, [...set]);
    return { indexesByName, callsByName, elevatedByName };
}

/** A system-elevated flow a chain reaches. */
export interface FlowChainElevatedReach {
    /** The elevated flow's name. */
    flow: string;
    /** The indexes of its `runAs: 'system'` bodies in the indexed set. */
    flowIndexes: readonly number[];
    /** The flow names from the start flow to `flow`, both ends included. */
    via: string[];
}

/** A step on a chain that names a flow the index does not hold. */
export interface FlowChainUnresolvedReach {
    /** The flow whose `subflow` or `map` step names the missing flow. */
    caller: string;
    /** The name the step calls. */
    missing: string;
    /** The flow names from the start flow to `caller`, both ends included. */
    via: string[];
}

/**
 * Walk the chain from `start` (breadth first, so each `via` is a shortest
 * chain): every elevated flow it reaches, `start` included, and every step on
 * it that names a flow the index does not hold. Each flow is visited once, so
 * a cycle terminates. A `start` the index does not hold reaches nothing: the
 * caller decides what an unresolved start means.
 */
export function walkFlowChain(
    start: string,
    index: FlowChainIndex,
): { elevated: FlowChainElevatedReach[]; unresolved: FlowChainUnresolvedReach[] } {
    const elevated: FlowChainElevatedReach[] = [];
    const unresolved: FlowChainUnresolvedReach[] = [];
    if (!index.indexesByName.has(start)) return { elevated, unresolved };

    const visited = new Set<string>([start]);
    const queue: string[][] = [[start]];
    for (let head = 0; head < queue.length; head++) {
        const via = queue[head]!;
        const name = via[via.length - 1]!;
        const flowIndexes = index.elevatedByName.get(name);
        if (flowIndexes) elevated.push({ flow: name, flowIndexes, via });
        for (const called of index.callsByName.get(name) ?? []) {
            if (!index.indexesByName.has(called)) {
                unresolved.push({ caller: name, missing: called, via });
                continue;
            }
            if (visited.has(called)) continue;
            visited.add(called);
            queue.push([...via, called]);
        }
    }
    return { elevated, unresolved };
}
