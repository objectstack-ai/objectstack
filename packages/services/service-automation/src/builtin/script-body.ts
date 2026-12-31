// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `script` step that carries its script (`config.body`, #47329): the half of
 * the `script` executor that runs text instead of a registered function.
 *
 * The text runs in the host's sandbox, through the runner that the runtime
 * registers as a kernel service, asked for at each step. What the step means is the same as for a function: it
 * is pure, so it reports no record metrics; it reads the values of `inputs`,
 * and `outputVariable` takes what it returns.
 */

import { collectFlowGraphs, type ScriptConfigParsed } from '@objectstack/spec/automation';
import type { PluginContext } from '@objectstack/core';
import { FLOW_SCRIPT_RUNNER_SERVICE, type AutomationContext, type FlowScriptRunner } from '@objectstack/spec/contracts';

import type { AutomationEngine } from '../engine.js';
import type { NodeExecutionResult } from '../engine-node-contract.js';
import { resolveValueSlotMap } from './value-slot-map.js';

/** The host's runner, or `undefined` on a server that has none. */
function runnerOf(ctx: PluginContext): FlowScriptRunner | undefined {
    try {
        return ctx.getService<FlowScriptRunner>(FLOW_SCRIPT_RUNNER_SERVICE);
    } catch {
        return undefined;
    }
}

/**
 * Is the script this step runs the one an installed app's own code ships?
 *
 * Asked of the text, not only of the flow's name: a run that waited goes on
 * with the version it started with, which may be one written in the
 * environment although the app's own is armed under the name now. A text the
 * armed packaged flow does not hold in this step counts as written in the
 * environment.
 */
function shippedByAnApp(engine: AutomationEngine, context: AutomationContext, nodeId: string, source: string): boolean {
    if (engine.flowCallerPackage(context) === null) return false;
    const armed = engine.getRunFlow(context);
    return armed !== null && collectFlowGraphs(armed).some(({ nodes }) => nodes.some((node) =>
        node.id === nodeId && (node.config as { body?: { source?: unknown } } | undefined)?.body?.source === source));
}

export async function runScriptBody(
    engine: AutomationEngine,
    ctx: PluginContext,
    nodeId: string,
    config: ScriptConfigParsed & { body: NonNullable<ScriptConfigParsed['body']> },
    variables: Map<string, unknown>,
    context: AutomationContext,
): Promise<NodeExecutionResult> {
    const runner = runnerOf(ctx);
    if (!runner) {
        return {
            success: false,
            error: `script node '${nodeId}' carries its script in \`body\`, and this server has no sandbox to run it in.`,
        };
    }
    // The flow an installed app's own code ships keeps its script where the
    // operator switched off the ones that were written in the environment.
    if (!runner.runsAuthoredScripts && !shippedByAnApp(engine, context, nodeId, config.body.source)) {
        return {
            success: false,
            error:
                `script node '${nodeId}' was not run: whoever runs this server switched off the scripts of flows `
                + 'that are not part of an installed app\'s code (OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1).',
        };
    }

    const input = resolveValueSlotMap(engine, config.inputs, variables, 'inputs', context);
    try {
        const result = await runner.run({
            flow: context?.flowName ?? 'flow',
            nodeId,
            body: config.body,
            input,
            ...(context?.userId ? { userId: context.userId } : {}),
            ...(context?.tenantId ? { organizationId: context.tenantId } : {}),
            ...(context?.timezone ? { timezone: context.timezone } : {}),
        });
        const outputVariable = config.outputVariable?.trim();
        if (outputVariable) variables.set(outputVariable, result);
        return { success: true, output: { result } };
    } catch (err) {
        // The sentence the script threw, without the runner's words around it.
        const { innerMessage, message } = err as Error & { innerMessage?: string };
        return { success: false, error: `script of node '${nodeId}' failed: ${innerMessage ?? message}` };
    }
}
