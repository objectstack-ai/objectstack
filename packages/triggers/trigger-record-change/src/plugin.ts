// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { AGENT_RUN_DISPATCHER_SERVICE, type IAgentRunDispatcher } from '@objectstack/spec/contracts';
import { RecordChangeTrigger } from './record-change-trigger.js';
import type { FlowTrigger, RecordChangeDataEngine } from './record-change-trigger.js';
import { AgentRecordTrigger, type AgentConditionEvaluator, type AgentTriggerDataEngine } from './agent-record-trigger.js';

/**
 * The slice of the automation engine this plugin needs: register a trigger on
 * its `FlowTrigger` extension point. Declared structurally so the plugin does
 * not take a build dependency on `@objectstack/service-automation`.
 */
interface AutomationTriggerRegistry {
    registerTrigger(trigger: FlowTrigger): void;
    unregisterTrigger?(type: string): void;
}

/**
 * The slice of the metadata protocol the agent trigger reads: the execution
 * view of the published agent bodies, and the signal every metadata write
 * raises. Declared structurally, as the automation plugin declares it.
 */
interface AgentMetadataProtocol {
    getMetaItemsForExecution?(request: { type: string }): Promise<unknown>;
    onMetadataMutation?(listener: (evt: { type?: unknown; name?: unknown; state?: unknown }) => void): () => void;
}

/**
 * RecordChangeTriggerPlugin
 *
 * Makes record-change-triggered flows actually fire. The automation engine
 * ships the `FlowTrigger` wiring (it parses each flow's start node into a
 * binding and calls `trigger.start(...)`), but the *concrete* record-change
 * trigger — the one that subscribes to ObjectQL lifecycle hooks — lives here as
 * a plugin. This mirrors the connector split (engine baseline + connector-rest
 * plugin) and reuses plugin-audit's `kernel:ready` → `getService('objectql')`
 * pattern to reach the data engine's hook surface.
 *
 * With this plugin installed, a flow whose start node declares
 * `config: { objectName, triggerType: 'record-after-update', condition }`
 * auto-launches on the matching mutation — no manual `engine.execute()`.
 */
export class RecordChangeTriggerPlugin implements Plugin {
    name = 'com.objectstack.trigger.record-change';
    type = 'standard' as const;
    version = '7.3.0';
    dependencies = ['com.objectstack.engine.objectql'];

    async init(ctx: PluginContext): Promise<void> {
        ctx.logger.info('Record-change trigger plugin initialized');
    }

    /** [ADR-0165] The agent record trigger, built at `kernel:ready` only where a dispatcher is registered. */
    private agentTrigger?: AgentRecordTrigger;
    /** Unsubscribes the agent trigger from the protocol's mutation signal. */
    private unsubscribeAgentMutations?: () => void;
    /** The metadata protocol the agent trigger reads, resolved at `kernel:ready`. */
    private agentProtocol: AgentMetadataProtocol | null = null;
    /** Agent re-syncs run one at a time, in order. */
    private agentSyncQueue: Promise<void> = Promise.resolve();

    async start(ctx: PluginContext): Promise<void> {
        // [ADR-0165] A dev recompile or a package publish re-reads the
        // published agents, as it re-binds flows. A no-op where no agent
        // trigger was installed.
        ctx.hook('metadata:reloaded', async () => {
            if (this.agentTrigger) await this.queueAgentSync(ctx, this.agentProtocol);
        });
        // ObjectQL engine + the automation service are only resolvable once the
        // kernel is ready (kernel:ready fires after AutomationServicePlugin.start()
        // has pulled flows into the engine, so binding order is correct).
        ctx.hook('kernel:ready', async () => {
            // [ADR-0165 D3] The agent record trigger stands on its own: it needs
            // a dispatcher and the data engine, and asks the automation engine
            // only to evaluate a condition.
            await this.installAgentTrigger(ctx);
            const automation = this.resolveService<AutomationTriggerRegistry>(ctx, 'automation');
            if (!automation || typeof automation.registerTrigger !== 'function') {
                ctx.logger.warn(
                    'RecordChangeTriggerPlugin: automation service not available — record-change trigger NOT installed',
                );
                return;
            }

            const engine = this.resolveDataEngine(ctx);
            if (!engine || typeof engine.registerHook !== 'function') {
                ctx.logger.warn(
                    'RecordChangeTriggerPlugin: ObjectQL engine not available — record-change trigger NOT installed',
                );
                return;
            }

            const trigger = new RecordChangeTrigger(engine, ctx.logger);
            automation.registerTrigger(trigger);
            ctx.logger.info('RecordChangeTriggerPlugin: record-change trigger registered');
        });
    }

    async destroy(): Promise<void> {
        this.unsubscribeAgentMutations?.();
        this.unsubscribeAgentMutations = undefined;
        this.agentTrigger?.stopAll();
        this.agentTrigger = undefined;
        this.agentProtocol = null;
    }

    /**
     * [ADR-0165 D2 line 1, D3] Bind the published, active agents' triggers —
     * only where a host registered an agent-run dispatcher. With none (the
     * open edition) nothing is bound, and that is said once, here. Read at
     * `kernel:ready`, once every plugin has started: a dispatcher registered
     * after that is not seen until the next boot.
     */
    private async installAgentTrigger(ctx: PluginContext): Promise<void> {
        const dispatcher = this.resolveService<IAgentRunDispatcher>(ctx, AGENT_RUN_DISPATCHER_SERVICE);
        if (!dispatcher || typeof dispatcher.dispatch !== 'function') {
            ctx.logger.info(
                `RecordChangeTriggerPlugin: no agent-run dispatcher is registered ('${AGENT_RUN_DISPATCHER_SERVICE}') — `
                    + 'agent triggers are not bound and no agent runs in the background on this server',
            );
            return;
        }
        const engine = this.resolveDataEngine(ctx) as Partial<AgentTriggerDataEngine> | null;
        if (!engine || typeof engine.registerHook !== 'function' || typeof engine.runAfterOpenUnitsCommit !== 'function') {
            ctx.logger.warn(
                'RecordChangeTriggerPlugin: the data engine cannot hand a save over after its commit — agent triggers are NOT bound. '
                    + 'Compose the ObjectQL engine, which offers runAfterOpenUnitsCommit.',
            );
            return;
        }
        const dataEngine = engine as AgentTriggerDataEngine;
        const roots = new RecordChangeTrigger(dataEngine, ctx.logger);
        this.agentTrigger = new AgentRecordTrigger(dataEngine, dispatcher, ctx.logger, {
            evaluator: () => this.resolveService<AgentConditionEvaluator>(ctx, 'automation') ?? undefined,
            conditionRoots: (object, hookCtx, subject) => roots.conditionRoots(object, hookCtx, subject),
        });

        const protocol = this.resolveService<AgentMetadataProtocol>(ctx, 'protocol');
        this.agentProtocol = protocol;
        await this.queueAgentSync(ctx, protocol);
        // Destroyed while the first read was in flight: subscribe to nothing.
        if (!this.agentTrigger) return;
        if (protocol && typeof protocol.onMetadataMutation === 'function') {
            this.unsubscribeAgentMutations = protocol.onMetadataMutation((evt) => {
                // A draft save leaves the published body as it was.
                if (!evt || evt.type !== 'agent' || evt.state === 'draft') return;
                void this.queueAgentSync(ctx, protocol);
            });
        }
    }

    /**
     * Re-read the published agents and make the bound triggers follow them, on
     * the agent sync queue. A failed or unavailable read leaves the bound set as
     * it was: "could not read" is never "no agents".
     */
    private queueAgentSync(ctx: PluginContext, protocol: AgentMetadataProtocol | null): Promise<void> {
        const run = this.agentSyncQueue.then(async () => {
            const trigger = this.agentTrigger;
            if (!trigger) return;
            if (!protocol || typeof protocol.getMetaItemsForExecution !== 'function') {
                ctx.logger.warn(
                    'RecordChangeTriggerPlugin: the metadata protocol offers no getMetaItemsForExecution — no agent trigger is bound',
                );
                return;
            }
            let raw: unknown;
            try {
                raw = await protocol.getMetaItemsForExecution({ type: 'agent' });
            } catch (err) {
                ctx.logger.warn(
                    `RecordChangeTriggerPlugin: reading the published agents failed — agent triggers left as they were: ${(err as Error)?.message ?? String(err)}`,
                );
                return;
            }
            // The plugin may have been destroyed while the read was in flight:
            // a sync that lands after `destroy()` would bind hooks nobody
            // unbinds.
            if (this.agentTrigger !== trigger) return;
            const list = Array.isArray(raw) ? raw : (((raw as { items?: unknown[] } | null)?.items) ?? []);
            trigger.sync(list.map((entry) => (entry && typeof entry === 'object' && 'item' in entry ? (entry as { item: unknown }).item : entry)));
        });
        this.agentSyncQueue = run.catch(() => undefined);
        return run;
    }

    private resolveService<T>(ctx: PluginContext, name: string): T | null {
        try {
            return ctx.getService<T>(name) ?? null;
        } catch {
            return null;
        }
    }

    private resolveDataEngine(ctx: PluginContext): RecordChangeDataEngine | null {
        // Primary alias 'objectql', fallback 'data' (some kernels register the
        // engine under both) — same lookup plugin-audit uses.
        return (
            this.resolveService<RecordChangeDataEngine>(ctx, 'objectql') ??
            this.resolveService<RecordChangeDataEngine>(ctx, 'data')
        );
    }
}
