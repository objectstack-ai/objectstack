// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Regression: `os dev` recompiles dist/objectstack.json on a src edit, and
// MetadataPlugin reloads it into the metadata service + fires 'metadata:reloaded'.
// The automation engine, however, pulled its flow definitions + trigger bindings
// ONCE at boot — so without re-syncing, an edited SCHEDULE-triggered flow keeps
// firing its OLD definition (old runAs / schedule / logic) until a full restart.
//
// This proves the fix end-to-end on the automation side: the 'metadata:reloaded'
// hook re-registers every current flow (re-binding its trigger — for a scheduled
// flow that is the job cancel + reschedule the ScheduleTrigger performs) and
// tears down flows that vanished from the artifact. The re-sync reads the
// protocol's flattened flow view (`getMetaItems({type:'flow'})`) — the SAME
// source #2560's cold-boot bind uses — so the fake here is a `protocol` service,
// not a `metadata` one (`metadata.list('flow')` returns 0 in a real server; the
// same hook also fires on a Studio publish). A recording trigger stands in for
// the concrete ScheduleTrigger (whose idempotent job re-bind is covered by
// trigger-schedule's schedule-runas-e2e test) so this stays dependency-light.

import { describe, it, expect } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import type { FlowTrigger, FlowTriggerBinding } from './engine.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** A schedule-triggered flow that touches data, parameterized by runAs + interval. */
function scheduledFlow(name: string, runAs: 'system' | 'user', intervalMs: number) {
    return {
        name,
        label: name,
        type: 'schedule',
        runAs,
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'interval', intervalMs } } },
            { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'thing', fields: { a: 1 } } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'mk' },
            { id: 'e2', source: 'mk', target: 'end' },
        ],
    };
}

/**
 * A FlowTrigger of type 'schedule' that records start/stop and, like the real
 * ScheduleTrigger, keeps exactly one binding per flow (re-bind drops the prior).
 * `fire()` invokes the engine callback the way a cron tick would.
 */
function recordingScheduleTrigger() {
    const bound = new Map<string, { schedule: any; cb: (ctx: AutomationContext) => Promise<void> }>();
    const events: Array<{ op: 'start' | 'stop'; flow: string }> = [];
    const trigger: FlowTrigger = {
        type: 'schedule',
        start(binding: FlowTriggerBinding, cb: (ctx: AutomationContext) => Promise<void>) {
            const schedule = binding.schedule ?? (binding.config as any)?.schedule;
            bound.set(binding.flowName, { schedule, cb });
            events.push({ op: 'start', flow: binding.flowName });
        },
        stop(flowName: string) {
            if (bound.delete(flowName)) events.push({ op: 'stop', flow: flowName });
        },
    };
    return {
        trigger,
        has: (n: string) => bound.has(n),
        intervalOf: (n: string) => bound.get(n)?.schedule?.intervalMs,
        fire: async (n: string) => {
            await bound.get(n)?.cb({ event: 'schedule', params: { flowName: n } } as AutomationContext);
        },
        events,
    };
}

/** Stub `create_record` executor that captures the runAs it is handed. */
function captureRunAs(engine: AutomationEngine): Array<string | undefined> {
    const seen: Array<string | undefined> = [];
    engine.registerNodeExecutor({
        type: 'create_record',
        async execute(_node: unknown, _vars: unknown, context: AutomationContext) {
            seen.push(context.runAs);
            return { success: true, output: {} };
        },
    } as never);
    return seen;
}

/**
 * A mutable fake `protocol` service exposing just the flattened
 * `getMetaItems({type:'flow'})` view the re-sync reads (returned as the
 * `{ items: [...] }` envelope the real protocol serves).
 */
function fakeProtocolService(initial: unknown[]) {
    let flows = initial;
    return {
        service: {
            // [#20552] The engine reads the protocol's EXECUTION face.
            async getMetaItemsForExecution(q: { type: string }) {
                return { items: q.type === 'flow' ? flows : [] };
            },
        },
        setFlows: (next: unknown[]) => { flows = next; },
    };
}

async function bootKernel(proto: { service: unknown }) {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    const harness = {
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: [] as string[],
        async init(ctx: any) {
            ctx.registerService('protocol', proto.service);
        },
        async start() {},
    };
    kernel.use(harness as never);
    kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    return kernel;
}

const reload = (kernel: LiteKernel) => (kernel as any).context.trigger('metadata:reloaded', {});

// [#17396] Time-triggered flows arm only where the deployment runs
// package-authored scheduled work, and the switch is OFF by default in every
// posture. Without this, every trigger-wiring assertion below fails for a
// reason that has nothing to do with wiring.
withScheduledWorkOn();

describe("scheduled flow hot-reload re-bind (metadata:reloaded re-sync)", () => {
    it('re-binds an edited scheduled flow to its NEW definition without a restart', async () => {
        const proto = fakeProtocolService([scheduledFlow('sweep', 'user', 1000)]);
        const kernel = await bootKernel(proto);
        const engine = kernel.getService<AutomationEngine>('automation');
        const seen = captureRunAs(engine);
        const sched = recordingScheduleTrigger();
        engine.registerTrigger(sched.trigger);

        // First reload binds v1 (runAs:user, interval 1000) — like the boot bind.
        await reload(kernel);
        await flush();
        expect(sched.has('sweep'), 'flow bound to the schedule trigger').toBe(true);
        expect(sched.intervalOf('sweep')).toBe(1000);
        await sched.fire('sweep');
        expect(seen[seen.length - 1], 'v1 runs as user').toBe('user');

        // Edit the flow: runAs:system + interval 5000. Recompile → reload.
        sched.events.length = 0;
        proto.setFlows([scheduledFlow('sweep', 'system', 5000)]);
        await reload(kernel);
        await flush();

        // The OLD binding was torn down and a NEW one created (not left stale).
        expect(sched.events).toEqual([
            { op: 'stop', flow: 'sweep' },
            { op: 'start', flow: 'sweep' },
        ]);
        expect(sched.intervalOf('sweep'), 'schedule re-bound to the new interval').toBe(5000);

        // The fired job now runs the NEW definition — the actual footgun fixed.
        await sched.fire('sweep');
        expect(seen[seen.length - 1], 'v2 runs elevated as system after reload').toBe('system');

        await kernel.shutdown();
    });

    it('tears down a scheduled flow that was deleted from the artifact', async () => {
        const proto = fakeProtocolService([scheduledFlow('sweep', 'user', 1000)]);
        const kernel = await bootKernel(proto);
        const engine = kernel.getService<AutomationEngine>('automation');
        const sched = recordingScheduleTrigger();
        engine.registerTrigger(sched.trigger);

        await reload(kernel);
        await flush();
        expect(sched.has('sweep')).toBe(true);

        // Delete the flow file → recompiled artifact no longer carries it.
        proto.setFlows([]);
        await reload(kernel);
        await flush();

        expect(sched.has('sweep'), 'deleted flow unbound — its job stops firing').toBe(false);
        expect(await engine.listFlows()).not.toContain('sweep');

        await kernel.shutdown();
    });
});

// A `metadata:reloaded` re-reads every flow because SOMETHING was published. A
// flow the re-sync would only register as it stands keeps its registration and
// its armed trigger; every reason to register it again still does.
describe('a re-sync leaves an unchanged flow registered and armed as it is', () => {
    /** {@link recordingScheduleTrigger}, answering whether it holds the flow, as the real one does. */
    function answeringScheduleTrigger() {
        const sched = recordingScheduleTrigger();
        const refused = new Set<string>();
        const trigger: FlowTrigger = {
            ...sched.trigger,
            isArmed: (flowName: string) => sched.has(flowName) && !refused.has(flowName),
        };
        return { ...sched, trigger, refused };
    }

    async function boot(flows: unknown[], trigger: FlowTrigger) {
        const proto = fakeProtocolService(flows);
        const kernel = await bootKernel(proto);
        const engine = kernel.getService<AutomationEngine>('automation');
        captureRunAs(engine);
        engine.registerTrigger(trigger);
        await flush();
        return { proto, kernel, engine };
    }

    /** A flow calling `child` through a subflow node, on a schedule. */
    const caller = (name: string, child: string) => ({
        name,
        label: name,
        type: 'schedule',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'interval', intervalMs: 1000 } } },
            { id: 'call', type: 'subflow', label: 'Call', config: { flowName: child } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'call' },
            { id: 'e2', source: 'call', target: 'end' },
        ],
    });

    it('keeps the held body and its trigger, and re-arms only the flow that changed', async () => {
        const sched = answeringScheduleTrigger();
        const { proto, kernel, engine } = await boot(
            [scheduledFlow('sweep', 'user', 1000), scheduledFlow('digest', 'user', 1000)], sched.trigger);
        const sweep = engine.getHeldFlow('sweep');
        const digest = engine.getHeldFlow('digest');
        expect(sweep).not.toBeNull();

        sched.events.length = 0;
        proto.setFlows([scheduledFlow('sweep', 'user', 1000), scheduledFlow('digest', 'user', 5000)]);
        await reload(kernel);
        await flush();

        expect(sched.events).toEqual([{ op: 'stop', flow: 'digest' }, { op: 'start', flow: 'digest' }]);
        expect(engine.getHeldFlow('sweep'), 'the body armed at boot').toBe(sweep);
        expect(engine.getHeldFlow('digest')).not.toBe(digest);
        expect(sched.intervalOf('digest')).toBe(5000);
        await kernel.shutdown();
    });

    it('sees a definition edited in place, though the held body reads the edit too', async () => {
        const sched = answeringScheduleTrigger();
        const served = scheduledFlow('sweep', 'user', 1000);
        const { kernel, engine } = await boot([served], sched.trigger);

        sched.events.length = 0;
        const fieldsOf = (flow: unknown) => (flow as { nodes: Array<{ config: { fields: { a: number } } }> }).nodes[1].config.fields;
        fieldsOf(served).a = 2;
        expect(fieldsOf(engine.getHeldFlow('sweep')).a, 'control: the held body shares the edited value').toBe(2);
        await reload(kernel);
        await flush();
        expect(sched.events).toEqual([{ op: 'stop', flow: 'sweep' }, { op: 'start', flow: 'sweep' }]);
        await kernel.shutdown();
    });

    it('registers again a body whose package version stamp alone moved', async () => {
        const sched = answeringScheduleTrigger();
        const stamped = (version: string) => ({ ...scheduledFlow('sweep', 'user', 1000), _packageId: 'com.qa.app', _packageVersion: version });
        const { proto, kernel, engine } = await boot([stamped('1.0.0')], sched.trigger);

        proto.setFlows([stamped('1.1.0')]);
        await reload(kernel);
        expect((engine.getHeldFlow('sweep') as { _packageVersion?: string })._packageVersion).toBe('1.1.0');
        await kernel.shutdown();
    });

    it('registers again a body that reads the same and now comes from another source', async () => {
        const { kernel, engine } = await boot([], answeringScheduleTrigger().trigger);
        const body = () => ({ ...scheduledFlow('sweep', 'user', 1000), _packageId: 'com.qa.app' });
        const shipped = { source: 'package', packageId: 'com.qa.app', holder: 'com.qa.app' } as const;
        const held = engine.registerFlow('sweep', body(), shipped, { keepUnchanged: true });
        expect(engine.registerFlow('sweep', body(), { ...shipped }, { keepUnchanged: true }), 'control: the same source').toBe(held);

        const override = { source: 'override', packageId: 'com.qa.app.custom', holder: 'com.qa.app' } as const;
        expect(engine.registerFlow('sweep', body(), override, { keepUnchanged: true })).not.toBe(held);
        await kernel.shutdown();
    });

    it('re-arms an unchanged flow whose trigger says it is no longer armed', async () => {
        const sched = answeringScheduleTrigger();
        const { kernel } = await boot([scheduledFlow('sweep', 'user', 1000)], sched.trigger);

        sched.events.length = 0;
        sched.refused.add('sweep');
        await reload(kernel);
        await flush();
        expect(sched.events).toEqual([{ op: 'stop', flow: 'sweep' }, { op: 'start', flow: 'sweep' }]);
        await kernel.shutdown();
    });

    it('re-arms every time through a trigger that does not answer whether it is armed', async () => {
        const sched = recordingScheduleTrigger();
        const { kernel } = await boot([scheduledFlow('sweep', 'user', 1000)], sched.trigger);

        sched.events.length = 0;
        await reload(kernel);
        await flush();
        expect(sched.events).toEqual([{ op: 'stop', flow: 'sweep' }, { op: 'start', flow: 'sweep' }]);
        await kernel.shutdown();
    });

    it('re-arms an unchanged flow whose trigger throws when asked, and does not call the flow failed', async () => {
        const sched = answeringScheduleTrigger();
        const { kernel, engine } = await boot([scheduledFlow('sweep', 'user', 1000)], sched.trigger);
        const held = engine.getHeldFlow('sweep');
        const warned: Array<{ message: string; meta?: unknown }> = [];
        const logger = (kernel as any).context.logger;
        const warn = logger.warn.bind(logger);
        logger.warn = (message: string, meta?: unknown) => { warned.push({ message, meta }); warn(message, meta); };

        sched.events.length = 0;
        sched.trigger.isArmed = () => { throw new Error('qa: state unreadable'); };
        await reload(kernel);
        await flush();
        expect(sched.events).toEqual([{ op: 'stop', flow: 'sweep' }, { op: 'start', flow: 'sweep' }]);
        expect(sched.has('sweep')).toBe(true);
        expect(engine.getHeldFlow('sweep'), 'the registration is kept').toBe(held);
        expect(warned).toEqual([{
            message: expect.stringContaining("Trigger 'schedule' isArmed('sweep') failed"),
            meta: expect.objectContaining({ error: 'qa: state unreadable' }),
        }]);
        await kernel.shutdown();
    });

    it('asks the arming gate again: scheduled work switched off since disarms an unchanged flow', async () => {
        const sched = answeringScheduleTrigger();
        const { kernel } = await boot([scheduledFlow('sweep', 'user', 1000)], sched.trigger);
        expect(sched.has('sweep')).toBe(true);

        process.env.OS_AUTOMATION_SCHEDULED_WORK_ENABLED = 'false';
        await reload(kernel);
        await flush();
        expect(sched.has('sweep')).toBe(false);
        await kernel.shutdown();
    });

    it('judges an unchanged flow again: a node vocabulary that refuses it now is said, and the held flow stays', async () => {
        const sched = answeringScheduleTrigger();
        const flow = scheduledFlow('sweep', 'user', 1000);
        flow.nodes.splice(1, 1, { id: 'mk', type: 'qa_step', label: 'Step', config: { colour: 'red' } } as never);
        const { kernel, engine } = await boot([flow], sched.trigger);
        const held = engine.getHeldFlow('sweep');
        const warned: string[] = [];
        const logger = (kernel as any).context.logger;
        const warn = logger.warn.bind(logger);
        logger.warn = (message: string, meta?: unknown) => { warned.push(message); warn(message, meta); };

        engine.registerNodeExecutor({
            type: 'qa_step',
            descriptor: {
                type: 'qa_step', name: 'QA step', category: 'action', source: 'plugin', version: '1.0.0',
                configSchema: { type: 'object', properties: { color: { type: 'string' } }, additionalProperties: false },
            },
            async execute() { return { success: true, output: {} }; },
        } as never);
        await reload(kernel);
        await flush();
        expect(warned.some((m) => m.includes('flow re-sync: failed to register flow'))).toBe(true);
        expect(engine.getHeldFlow('sweep')).toBe(held);
        expect(sched.has('sweep')).toBe(true);
        await kernel.shutdown();
    });

    it('still records a refused flow as refused, and registers it once it is fixed', async () => {
        const sched = answeringScheduleTrigger();
        const broken = { ...scheduledFlow('digest', 'user', 1000), nodes: [{ id: 'end', type: 'end', label: 'End' }], edges: [] };
        const { proto, kernel, engine } = await boot([scheduledFlow('sweep', 'user', 1000), broken], sched.trigger);

        await reload(kernel);
        expect(engine.getFlowRegistration('digest')?.state).toBe('refused');
        expect(engine.getHeldFlow('digest')).toBeNull();

        proto.setFlows([scheduledFlow('sweep', 'user', 1000), scheduledFlow('digest', 'user', 1000)]);
        await reload(kernel);
        await flush();
        expect(sched.has('digest')).toBe(true);
        await kernel.shutdown();
    });

    it('disarms an unchanged caller when the packaged subflow it calls is published obsolete, and re-arms it after', async () => {
        const sched = answeringScheduleTrigger();
        const child = (status: 'active' | 'obsolete') => ({
            name: 'child', label: 'child', type: 'autolaunched', status,
            nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });
        const { proto, kernel, engine } = await boot([caller('parent', 'child'), child('active')], sched.trigger);
        engine.setPackagedFlowSource((name) => (name === 'parent' || name === 'child' ? 'com.qa.app' : undefined));
        expect(sched.has('parent')).toBe(true);

        proto.setFlows([caller('parent', 'child'), child('obsolete')]);
        await reload(kernel);
        await flush();
        expect(sched.has('parent'), 'its subflow is off').toBe(false);

        proto.setFlows([caller('parent', 'child'), child('active')]);
        await reload(kernel);
        await flush();
        expect(sched.has('parent')).toBe(true);
        await kernel.shutdown();
    });
});
