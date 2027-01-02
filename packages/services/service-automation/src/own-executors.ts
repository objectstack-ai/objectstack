// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether the steps of a flow run on the executors that their types are known
 * by. A plugin may replace the executor of any type, and an executor is handed
 * the variables of the run, so what a step's definition shows it to write
 * (`value-reach.ts`) holds only for the engine's own.
 *
 * The engine's own is the first executor registered under a built-in type, and
 * its descriptor says `builtin`. Both are asked, so an executor of a plugin is
 * never taken for it: one that comes later is not the first, and one that comes
 * before the engine's says `plugin`, which is what a descriptor says by default.
 * The engine's own is then not the first either, and is not trusted.
 *
 * The approval steps come from a plugin of the platform, so there only the
 * first one registered can be meant. Where another plugin registers one before
 * the approvals plugin does, the approvals plugin's is the second and is not
 * trusted; where the other one stays alone, it is the approval step of that
 * host, and is taken to write what an approval step writes.
 *
 * A type without an executor runs nothing.
 */

import { collectFlowGraphs, type FlowParsed } from '@objectstack/spec/automation';
import type { NodeExecutor } from './engine-node-contract.js';

type Executors = ReadonlyMap<string, NodeExecutor>;

/** The known types that a plugin of the platform brings. */
const OF_THE_APPROVALS_PLUGIN: ReadonlySet<string> = new Set(['approval', 'approval_revise', 'approval_reassign']);

/** The first executor of each type, for each engine's table of executors. */
const first = new WeakMap<Executors, Map<string, NodeExecutor>>();

/** Note that `executor` is registered in `executors`. */
export function noteExecutor(executors: Executors, executor: NodeExecutor): void {
    const known = first.get(executors) ?? new Map<string, NodeExecutor>();
    first.set(executors, known);
    if (!known.has(executor.type)) known.set(executor.type, executor);
}

/** Whether each step of `flow`, in its regions too, whose type is in `types` runs on the executor that type is known by. */
export function runsOnOwnExecutors(flow: FlowParsed, executors: Executors, types: ReadonlySet<string>): boolean {
    return collectFlowGraphs(flow).every(({ nodes }) => nodes.every(({ type }) => {
        const executor = types.has(type) ? executors.get(type) : undefined;
        return executor === undefined
            || (first.get(executors)?.get(type) === executor
                && (executor.descriptor?.source === 'builtin' || OF_THE_APPROVALS_PLUGIN.has(type)));
    }));
}
