// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#39282] A flow already published or stored that carries one of the two
// durable-pause shapes (#38875 sequential, #38838 concurrent) ARMS, with a
// finding, and runs; the run-time guard still fails a run that would really
// leave a branch behind. A write door's `registerFlow` (no posture) keeps
// refusing it.
//
// The shape is HotCRM 7.0.1's `quote_generation`: one node, two complementary
// CEL edges, two `screen` nodes. Here the branching node is an `assignment`
// rather than HotCRM's `notify` (a `notify` needs a messaging service to run);
// both rules judge the out-edges, never the branching node's type. The
// concurrent twin puts each condition one hop down its branch, after an
// unconditional fan-out, so complementary conditions still park exactly once.

import { describe, it, expect, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { FLOW_CONCURRENT_PAUSE_RULE_ID, FLOW_SEQUENTIAL_PAUSE_RULE_ID } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { installBuiltinNodes } from './builtin/index.js';

const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });
const step = (id: string) => ({ id, type: 'assignment', label: id, config: {} });
const END = { id: 'done', type: 'end', label: 'Done' };
const VARIABLES = [{ name: 'skippedCount', type: 'number', isInput: true, isOutput: false }];

type Conditions = 'complementary' | 'both_hold';
const conditionsOf = (c: Conditions) => (c === 'complementary'
    ? ['skippedCount == 0', '!(skippedCount == 0)']
    : ['skippedCount >= 0', 'skippedCount >= 0']);

/** #38875: `notify_owner` takes `e6` (to a screen) before `e16` (to another). */
function sequentialShape(conditions: Conditions = 'complementary') {
    const [a, b] = conditionsOf(conditions);
    return {
        name: 'quote_generation', label: 'Generate Quote', type: 'screen', status: 'active', version: 1,
        variables: VARIABLES,
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, step('notify_owner'), screen('result'), screen('result_partial'), END],
        edges: [
            { id: 'e1', source: 'start', target: 'notify_owner' },
            { id: 'e6', source: 'notify_owner', target: 'result', condition: a },
            { id: 'e16', source: 'notify_owner', target: 'result_partial', condition: b },
            { id: 'e7', source: 'result', target: 'done' },
            { id: 'e17', source: 'result_partial', target: 'done' },
        ],
    };
}

/** #38838: `notify_owner` fans out to two branches, each reaching a screen through a condition. */
function concurrentShape(conditions: Conditions = 'complementary') {
    const [a, b] = conditionsOf(conditions);
    return {
        name: 'quote_generation', label: 'Generate Quote', type: 'screen', status: 'active', version: 1,
        variables: VARIABLES,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' }, step('notify_owner'), step('gate_full'), step('gate_partial'),
            screen('result'), screen('result_partial'), END,
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'notify_owner' },
            { id: 'e6', source: 'notify_owner', target: 'gate_full' },
            { id: 'e16', source: 'notify_owner', target: 'gate_partial' },
            { id: 'g1', source: 'gate_full', target: 'result', condition: a },
            { id: 'g2', source: 'gate_partial', target: 'result_partial', condition: b },
            { id: 'e7', source: 'result', target: 'done' },
            { id: 'e17', source: 'result_partial', target: 'done' },
        ],
    };
}

function rig() {
    const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    logger.child = () => logger;
    const engine = new AutomationEngine(logger);
    installBuiltinNodes(engine, { logger, getService: () => undefined } as any);
    const warnLines = (): string[] => logger.warn.mock.calls.map((c: unknown[]) => String(c[0]));
    return { engine, logger, warnLines };
}

const SHAPES = [
    // The last column is what the run-time guard's failure names: the sequential
    // guard names the edge it would leave untaken, the concurrent guard the
    // second branch's parked node.
    ['sequential (#38875)', sequentialShape, FLOW_SEQUENTIAL_PAUSE_RULE_ID, 'edges.1', 'e16'],
    ['concurrent (#38838)', concurrentShape, FLOW_CONCURRENT_PAUSE_RULE_ID, 'edges.2', "node 'result_partial'"],
] as const;

describe.each(SHAPES)('the %s shape, armed at rest', (_label, shape, ruleId, path, guardNames) => {
    it('a write door\'s `registerFlow` (no posture) still refuses it, and registers nothing', () => {
        const { engine } = rig();
        // The engine layer has no HTTP status: what it throws is the parse's own
        // refusal, which the save door maps to 422 INVALID_METADATA (pinned in
        // metadata-protocol's protocol.save-at-rest-pause-39282.test.ts). Pin
        // its shape: the rule's issue, at the anchoring edge, carrying the id.
        let thrown: any;
        try { engine.registerFlow('quote_generation', shape()); } catch (e) { thrown = e; }
        expect(thrown?.name).toBe('ZodError');
        expect(thrown.message).toMatch(/parks the run/);
        expect(thrown.issues).toEqual([expect.objectContaining({
            code: 'custom',
            path: path.split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)),
            params: { atRestToleratedRule: ruleId },
        })]);
        expect(engine.getFlowRegistration('quote_generation')).toEqual({ state: 'unregistered' });
    });

    it('arms at rest, warns once naming the rule, the node and the edge, and serves the finding on its registration', () => {
        const { engine, warnLines } = rig();
        engine.registerFlow('quote_generation', shape(), undefined, { posture: 'at-rest' });
        const registration = engine.getFlowRegistration('quote_generation') as any;
        expect(registration.state).toBe('registered');
        expect(registration.atRestFindings).toHaveLength(1);
        expect(registration.atRestFindings[0]).toMatchObject({ ruleId, path });
        expect(registration.atRestFindings[0].message).toContain('`notify_owner`');
        const warned = warnLines().filter((l) => l.includes('[flow_at_rest_finding]'));
        expect(warned).toHaveLength(1);
        expect(warned[0]).toContain(ruleId);
        expect(warned[0]).toContain('`notify_owner`');
        expect(warned[0]).toContain('`e6`');
    });

    it.each([
        ['the first branch', 0, 'result'],
        ['the second branch', 1, 'result_partial'],
    ])('complementary conditions: a run takes %s, parks at its screen and resumes to the end', async (_dir, skippedCount, parkedAt) => {
        const { engine } = rig();
        engine.registerFlow('quote_generation', shape(), undefined, { posture: 'at-rest' });
        const started: any = await engine.execute('quote_generation', { params: { skippedCount } } as any);
        expect(started.success).toBe(true);
        expect(started.status).toBe('paused');
        expect(started.screen?.nodeId).toBe(parkedAt);
        const resumed: any = await engine.resume(started.runId, { variables: { note: 'ok' } });
        expect(resumed.success).toBe(true);
        expect(resumed.status).toBeUndefined();
        expect(await engine.hasSuspendedRun(started.runId)).toBe(false);
    });

    it('both conditions holding: the run FAILS at run time, naming the branch it would have dropped', async () => {
        const { engine } = rig();
        engine.registerFlow('quote_generation', shape('both_hold'), undefined, { posture: 'at-rest' });
        const result: any = await engine.execute('quote_generation', { params: { skippedCount: 0 } } as any);
        expect(result.success).toBe(false);
        expect(String(result.error)).toContain(guardNames);
    });

    it('a door putting back the body it held (no posture) puts it back as it was armed', async () => {
        const { engine } = rig();
        engine.registerFlow('quote_generation', shape(), undefined, { posture: 'at-rest' });
        const held = await engine.getFlow('quote_generation');
        expect(held).not.toBeNull();
        expect(() => engine.registerFlow('quote_generation', held)).not.toThrow();
        expect((engine.getFlowRegistration('quote_generation') as any).atRestFindings).toHaveLength(1);
    });
});

/** A protocol service serving `flows` on the execution face, the cold-boot bind's source. */
function fakeProtocolService(flows: unknown[]) {
    return {
        async getMetaItemsForExecution(q: { type: string }) {
            return { items: q.type === 'flow' ? flows : [] };
        },
    };
}

async function boot(flows: unknown[]) {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernel.use(new AutomationServicePlugin());
    kernel.use({
        name: 'test.harness', type: 'standard', version: '1.0.0', dependencies: [] as string[],
        async init(ctx: any) { ctx.registerService('protocol', fakeProtocolService(flows)); },
        async start() {},
    } as never);
    await kernel.bootstrap();
    await new Promise<void>((r) => setTimeout(r, 0));
    return kernel.getService<AutomationEngine>('automation');
}

describe.each(SHAPES)('the %s shape as a STORED row: the boot arms it', (_label, shape, ruleId) => {
    it('a stored row the protocol serves is registered at boot, with its finding, and runs', async () => {
        const engine = await boot([shape()]);
        const registration = engine.getFlowRegistration('quote_generation') as any;
        expect(registration.state).toBe('registered');
        expect(registration.atRestFindings?.[0]?.ruleId).toBe(ruleId);
        const started: any = await engine.execute('quote_generation', { params: { skippedCount: 1 } } as any);
        expect(started.status).toBe('paused');
        expect(started.screen?.nodeId).toBe('result_partial');
    });
});
