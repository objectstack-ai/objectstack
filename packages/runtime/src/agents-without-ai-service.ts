// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078 · ADR-0164 D4] A deployment that holds agents and has no AI
 * service to run them says so: once at boot, and once when a package that
 * carries agents is installed.
 *
 * An agent parses, publishes and installs on any deployment, and only the AI
 * service (`@objectstack/service-ai`, ObjectOS Cloud / Enterprise) runs one. On
 * the open edition nothing does, and Studio hides the agent pages there, so
 * without these lines an installed package's agents are valid and silently
 * inert, the shape ADR-0078 says must be loud.
 *
 * Only the deployment that runs the package speaks: neither `os validate` nor a
 * publish knows where a package will be installed. It is a statement at `warn`,
 * never a refusal: a package may ship agents for the editions that run them,
 * and everything else in it keeps working here.
 *
 * An agent switched off (`active: false`) is not named: no deployment runs it,
 * so a missing AI service is not why.
 */

import type { PluginContext } from '@objectstack/core';
import { AGENT_RUN_DISPATCHER_SERVICE } from '@objectstack/spec/contracts';
import { serviceUnavailableMessage } from '@objectstack/spec/system';
import { isServiceServeable } from './service-serveable.js';

/** What the reading asks of its host: a plugin context, or a double of one. */
export type AgentRunHost = Pick<PluginContext, 'getService'> & Partial<Pick<PluginContext, 'getKernel'>>;

/** One agent that will not run, as the warnings name it. */
export interface NamedAgent {
    readonly name: string;
    /** The package that carries it, where the listing says. */
    readonly packageId?: string;
}

/** A kernel service, or `undefined` when nothing answers under the name. */
async function serviceOf(host: AgentRunHost, name: string): Promise<unknown> {
    try {
        const service = host.getService<unknown>(name);
        if (service) return service;
    } catch { /* not registered, or a factory: the async read below tells them apart */ }
    try {
        return await host.getKernel?.()?.getServiceAsync?.<unknown>(name);
    } catch {
        return undefined;
    }
}

/**
 * Whether anything on this deployment runs an agent. Ask once the kernel's
 * `kernel:ready` has settled: a service and its routes are final only then.
 *
 * The two ways an agent starts are read, and either one is enough:
 *
 *  - the AI routes: a serveable `ai` service that published its route table.
 *    Without both, `/api/v1/ai/*` answers `501` (`domains/ai.ts`), which is
 *    the answer Studio hides the agent pages on;
 *  - the background runs: a registered agent-run dispatcher, which a host may
 *    mount with the routes served elsewhere.
 *
 * So an AI service mounted with both off (an Enterprise image with no licence)
 * counts as none: no agent runs there.
 */
export async function deploymentRunsAgents(host: AgentRunHost): Promise<boolean> {
    if (await serviceOf(host, AGENT_RUN_DISPATCHER_SERVICE)) return true;
    if (!isServiceServeable(await serviceOf(host, 'ai'))) return false;
    const kernel = host.getKernel?.() as { __aiRoutes?: unknown } | undefined;
    // A host that hands over no kernel cannot be asked about its routes: the
    // service it holds is then taken at its word, never reported missing.
    return kernel === undefined || kernel.__aiRoutes !== undefined;
}

/** The agents of a listing or a package body that would run where agents run: named, and not switched off. */
export function runnableAgents(entries: readonly unknown[]): NamedAgent[] {
    const agents: NamedAgent[] = [];
    for (const entry of entries) {
        const agent = (entry && typeof entry === 'object' && 'item' in entry ? entry.item : entry) as
            { name?: unknown; active?: unknown; _packageId?: unknown } | null | undefined;
        if (typeof agent?.name !== 'string' || agent.name === '' || agent.active === false) continue;
        agents.push({
            name: agent.name,
            ...(typeof agent._packageId === 'string' && agent._packageId !== '' ? { packageId: agent._packageId } : {}),
        });
    }
    return agents;
}

/**
 * The sentence for `agents` on a deployment with no AI service, or `null` when
 * there is none to name. Every agent is named, however many: an unnamed one is
 * an agent nothing told the operator about.
 */
export function describeAgentsWithoutAiService(agents: readonly NamedAgent[]): string | null {
    const named = [...new Set(agents.map((a) => `'${a.name}'${a.packageId ? ` (${a.packageId})` : ''}`))].sort();
    if (named.length === 0) return null;
    const one = named.length === 1;
    return `this deployment has no AI service, so ${named.length} AI agent${one ? '' : 's'} will not run here: `
        + `${named.join(', ')}. ${one ? 'It stays' : 'They stay'} installed and nothing else is affected, but neither a `
        + `test run nor a record change starts ${one ? 'it' : 'them'}. AI service: ${serviceUnavailableMessage('ai')}.`;
}

/**
 * The boot line. Called once, at `kernel:bootstrapped`: every service is
 * registered and every installed package restored, so both "no AI service" and
 * the list of published agents are final. Never throws. A listing that cannot
 * be read is reported as unread, never as "no agents".
 */
export async function announceAgentsWithoutAiService(
    host: AgentRunHost & { logger?: { warn?: (message: string) => void } },
): Promise<void> {
    if (await deploymentRunsAgents(host)) return;
    const protocol = await serviceOf(host, 'protocol') as
        { getMetaItemsForExecution?(request: { type: string }): Promise<unknown> } | undefined;
    if (typeof protocol?.getMetaItemsForExecution !== 'function') return;
    let listed: unknown;
    try {
        listed = await protocol.getMetaItemsForExecution({ type: 'agent' });
    } catch (err) {
        host.logger?.warn?.(
            '[Dispatcher] this deployment has no AI service, and its published agents could not be read, so the ones that '
            + `will not run are not named: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
    }
    const items = Array.isArray(listed) ? listed : (listed as { items?: unknown } | null | undefined)?.items;
    const statement = describeAgentsWithoutAiService(runnableAgents(Array.isArray(items) ? items : []));
    if (statement) host.logger?.warn?.(`[Dispatcher] ${statement}`);
}
