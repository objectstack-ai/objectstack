// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { AutomationEngine, DEFAULT_MAX_EXECUTION_LOG_SIZE } from './engine.js';
import { AutomationServicePlugin, parseObjectFieldSchema } from './plugin.js';
import { registerScreenNodes } from './builtin/screen-nodes.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import type { NodeExecutor } from './engine.js';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
// The shared ref'd-timer instrument (#10783). A private, test-only workspace
// package rather than a subpath on `@objectstack/core`: a test helper does not
// belong on a runtime package's published npm surface, and a relative import
// into `packages/core/src` would put a foreign file into this package's tsc
// program, where `rootDir` rejects it. That module's header carries the full
// argument and the measurements behind it.
import { recordGuards, stillPinningTheLoop } from '@objectstack/refd-timer-testkit';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';
import { SCHEDULED_WORK_ENV, SCHEDULED_WORK_DISABLED_REASON } from '@objectstack/types';

/**
 * A pausing fixture's `resumeAuthority: 'any'` declaration (#5561).
 *
 * These tests continue their pause through the public `AutomationEngine.resume`
 * door, and since #5561 step two a node type opts into that door rather than
 * inheriting it — one that declares nothing is refused. Nothing in this file is
 * about the resume gate itself (`resume-authority-gate.test.ts` owns it), so each
 * pausing fixture states the posture it relies on, exactly as the four pausing
 * built-ins do.
 */
const openPauser = (type: string) => defineActionDescriptor({
    type, version: '1.0.0', name: type,
    supportsPause: true, resumeAuthority: 'any',
});

// ─── Helper: Create a minimal logger for unit tests ─────────────────

function createTestLogger() {
    return {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
        child: () => createTestLogger(),
    } as any;
}

// ─── AutomationEngine Unit Tests ─────────────────────────────────────

describe('AutomationEngine', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    });

    describe('Execution-log ring buffer (P1-2)', () => {
        // [#38905 item 4] The ring is the run module's private state, so each
        // case reads it through the engine's public run reads and never
        // through a field.
        const trivial = (name: string) => ({
            name,
            label: name,
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });
        const ledgerWithRead = () => ({
            claim: async () => true,
            read: async () => null,
        });

        it('defaults the cap to DEFAULT_MAX_EXECUTION_LOG_SIZE', () => {
            const e = new AutomationEngine(createTestLogger());
            expect(DEFAULT_MAX_EXECUTION_LOG_SIZE).toBeGreaterThan(0);
            // With a ledger that reads and no store cap, the missed-run bound
            // IS the ring's bound — the one public read of it.
            e.setFlowDispatchStore(ledgerWithRead() as never);
            expect(e.missedRunLimit()).toBe(DEFAULT_MAX_EXECUTION_LOG_SIZE);
        });

        it('honours a configured maxLogSize and evicts oldest beyond it', async () => {
            const e = new AutomationEngine(createTestLogger(), undefined, { maxLogSize: 3 });
            e.setFlowDispatchStore(ledgerWithRead() as never);
            expect(e.missedRunLimit()).toBe(3);

            e.registerFlow('f', trivial('f'));
            for (let i = 0; i < 5; i++) expect((await e.execute('f')).success).toBe(true);
            // No store: the ring is the only source, so five runs read back as three.
            expect(await e.listRuns('f', { limit: 100 })).toHaveLength(3);
        });

        it('the oldest entry is the one evicted: its run no longer reads back without a store', async () => {
            const e = new AutomationEngine(createTestLogger(), undefined, { maxLogSize: 2 });
            e.registerFlow('f', trivial('f'));
            const ids: string[] = [];
            for (let i = 0; i < 3; i++) {
                await e.execute('f');
                const runs = await e.listRuns('f', { limit: 100 });
                const fresh = runs.map((r) => r.id).find((id) => !ids.includes(id));
                ids.push(fresh!);
            }
            expect(await e.getRun(ids[0])).toBeNull();
            expect((await e.getRun(ids[1]))?.id).toBe(ids[1]);
            expect((await e.getRun(ids[2]))?.id).toBe(ids[2]);
        });

        it('two engines keep two rings: a run of one is never read back from the other', async () => {
            const a = new AutomationEngine(createTestLogger(), undefined, { maxLogSize: 1 });
            const b = new AutomationEngine(createTestLogger());
            a.registerFlow('f', trivial('f'));
            b.registerFlow('f', trivial('f'));
            await a.execute('f');
            const [aRun] = await a.listRuns('f');
            expect(await b.getRun(aRun.id)).toBeNull();
            expect(await b.listRuns('f')).toEqual([]);
            await b.execute('f');
            await b.execute('f');
            // b's two runs do not evict a's one: each ring has its own bound.
            expect((await a.getRun(aRun.id))?.id).toBe(aRun.id);
            expect(await b.listRuns('f', { limit: 100 })).toHaveLength(2);
        });
    });

    describe('Node Executor Registration', () => {
        it('should register a node executor', () => {
            const executor: NodeExecutor = {
                type: 'test_node',
                async execute() {
                    return { success: true };
                },
            };
            engine.registerNodeExecutor(executor);
            expect(engine.getRegisteredNodeTypes()).toContain('test_node');
        });

        it('should replace an existing executor for the same type', () => {
            engine.registerNodeExecutor({
                type: 'test_node',
                async execute() {
                    return { success: true, output: { version: 1 } };
                },
            });
            engine.registerNodeExecutor({
                type: 'test_node',
                async execute() {
                    return { success: true, output: { version: 2 } };
                },
            });
            expect(engine.getRegisteredNodeTypes().filter(t => t === 'test_node')).toHaveLength(1);
        });

        it('should unregister a node executor', () => {
            engine.registerNodeExecutor({
                type: 'test_node',
                async execute() {
                    return { success: true };
                },
            });
            engine.unregisterNodeExecutor('test_node');
            expect(engine.getRegisteredNodeTypes()).not.toContain('test_node');
        });
    });

    describe('Trigger Registration', () => {
        it('should register and unregister a trigger', () => {
            engine.registerTrigger({
                type: 'schedule',
                start: () => {},
                stop: () => {},
            });
            expect(engine.getRegisteredTriggerTypes()).toContain('schedule');

            engine.unregisterTrigger('schedule');
            expect(engine.getRegisteredTriggerTypes()).not.toContain('schedule');
        });
    });

    describe('Flow Registration', () => {
        it('should register and list flows', async () => {
            engine.registerFlow('test_flow', {
                name: 'test_flow',
                label: 'Test Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            });

            const flows = await engine.listFlows();
            expect(flows).toContain('test_flow');
        });

        it('should unregister a flow', async () => {
            engine.registerFlow('temp_flow', {
                name: 'temp_flow',
                label: 'Temp',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            });
            engine.unregisterFlow('temp_flow');
            const flows = await engine.listFlows();
            expect(flows).not.toContain('temp_flow');
        });

        it('should reject invalid flow definitions', () => {
            expect(() => engine.registerFlow('bad', { invalid: true })).toThrow();
        });
    });

    describe('Flow Execution', () => {
        it('should return error for non-existent flow', async () => {
            const result = await engine.execute('nonexistent');
            expect(result.success).toBe(false);
            expect(result.error).toContain('not found');
        });

        it('should execute a simple start → end flow', async () => {
            engine.registerFlow('simple', {
                name: 'simple',
                label: 'Simple',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            });

            const result = await engine.execute('simple');
            expect(result.success).toBe(true);
            expect(result.durationMs).toBeGreaterThanOrEqual(0);
        });

        it('should execute nodes and collect output', async () => {
            engine.registerNodeExecutor({
                type: 'assignment',
                async execute(_node, variables) {
                    variables.set('result', 42);
                    return { success: true };
                },
            });

            engine.registerFlow('with_assignment', {
                name: 'with_assignment',
                label: 'With Assignment',
                type: 'autolaunched',
                variables: [
                    { name: 'result', type: 'number', isOutput: true },
                ],
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'assign', type: 'assignment', label: 'Assign', config: { result: 42 } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'assign' },
                    { id: 'e2', source: 'assign', target: 'end' },
                ],
            });

            const result = await engine.execute('with_assignment');
            expect(result.success).toBe(true);
            expect(result.output).toEqual({ result: 42 });
        });

        it('should pass input variables from context', async () => {
            let capturedValue: unknown;

            engine.registerNodeExecutor({
                type: 'script',
                async execute(_node, variables) {
                    capturedValue = variables.get('input_val');
                    return { success: true };
                },
            });

            engine.registerFlow('input_test', {
                name: 'input_test',
                label: 'Input Test',
                type: 'autolaunched',
                variables: [
                    { name: 'input_val', type: 'text', isInput: true },
                ],
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'run', type: 'script', label: 'Run', config: { function: 'noop' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'run' },
                    { id: 'e2', source: 'run', target: 'end' },
                ],
            });

            await engine.execute('input_test', { params: { input_val: 'hello' } });
            expect(capturedValue).toBe('hello');
        });

        it('should inject $record from context', async () => {
            let capturedRecord: unknown;

            engine.registerNodeExecutor({
                type: 'script',
                async execute(_node, variables) {
                    capturedRecord = variables.get('$record');
                    return { success: true };
                },
            });

            engine.registerFlow('record_test', {
                name: 'record_test',
                label: 'Record Test',
                type: 'record_change',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'run', type: 'script', label: 'Run', config: { function: 'noop' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'run' },
                    { id: 'e2', source: 'run', target: 'end' },
                ],
            });

            await engine.execute('record_test', {
                record: { id: 'rec-1', name: 'Test' },
                object: 'account',
                event: 'on_create',
            });
            expect(capturedRecord).toEqual({ id: 'rec-1', name: 'Test' });
        });

        it('should fail when node executor is missing', async () => {
            engine.registerFlow('missing_executor', {
                name: 'missing_executor',
                label: 'Missing',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'unknown', type: 'get_record', label: 'Get', config: { objectName: 'task' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'unknown' },
                    { id: 'e2', source: 'unknown', target: 'end' },
                ],
            });

            const result = await engine.execute('missing_executor');
            expect(result.success).toBe(false);
            expect(result.error).toContain('No executor registered');
        });

        it('should refuse to register a flow with no start node — it could never run', async () => {
            // Registration refuses the shape a run can never begin from, so the
            // author learns at the save instead of at the first trigger.
            expect(() => engine.registerFlow('no_start', {
                name: 'no_start',
                label: 'No Start',
                type: 'autolaunched',
                nodes: [
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [],
            })).toThrow(/^Flow 'no_start' rejected: the flow's top-level `nodes` hold no `start` node/);

            // Nothing was armed, so a run of the name finds no flow at all.
            const result = await engine.execute('no_start');
            expect(result.success).toBe(false);
            expect(result.error).toContain('not found');
        });

        it('should handle node execution failure', async () => {
            engine.registerNodeExecutor({
                type: 'script',
                async execute() {
                    return { success: false, error: 'Script timeout' };
                },
            });

            engine.registerFlow('failing_flow', {
                name: 'failing_flow',
                label: 'Failing',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'fail', type: 'script', label: 'Fail', config: { function: 'noop' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'fail' },
                    { id: 'e2', source: 'fail', target: 'end' },
                ],
            });

            const result = await engine.execute('failing_flow');
            expect(result.success).toBe(false);
            expect(result.error).toContain('Script timeout');
        });

        it('should follow conditional edges', async () => {
            const executed: string[] = [];

            engine.registerNodeExecutor({
                type: 'assignment',
                async execute(node) {
                    executed.push(node.id);
                    return { success: true };
                },
            });

            engine.registerFlow('branching', {
                name: 'branching',
                label: 'Branching',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'yes_branch', type: 'assignment', label: 'Yes' },
                    { id: 'no_branch', type: 'assignment', label: 'No' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'yes_branch', condition: 'true' },
                    { id: 'e2', source: 'start', target: 'no_branch', condition: 'false' },
                    { id: 'e3', source: 'yes_branch', target: 'end' },
                    { id: 'e4', source: 'no_branch', target: 'end' },
                ],
            });

            await engine.execute('branching');
            expect(executed).toContain('yes_branch');
            expect(executed).not.toContain('no_branch');
        });

        // ADR-0032 §Decision 1a — a malformed condition (the #1491 `{record.x}`
        // template-brace-in-CEL mistake) is rejected LOUDLY at registration, with
        // the offending location + source + a corrective hint — not silently at
        // run time.
        it('rejects a brace-in-CEL condition at registration — #1491 (Decision 1a)', () => {
            const register = () =>
                engine.registerFlow('bad_condition', {
                    name: 'bad_condition',
                    label: 'Bad Condition',
                    type: 'record_change',
                    nodes: [
                        { id: 'check', type: 'decision', label: 'Check', config: { condition: '{record.rating} >= 4' } },
                        { id: 'start', type: 'start', label: 'Start' },
                        { id: 'end', type: 'end', label: 'End' },
                    ],
                    edges: [
                        { id: 'e1', source: 'start', target: 'check' },
                        { id: 'e2', source: 'check', target: 'end', condition: '{record.rating} >= 4' },
                    ],
                });
            expect(register).toThrow(/\{record\.rating\} >= 4/);
            expect(register).toThrow(/template braces|bare CEL/);
        });

        // ADR-0032 §Decision 1c — defense in depth: if a malformed predicate ever
        // reaches the runtime evaluator (bypassing registration validation), it
        // THROWS an attributed error rather than swallowing to `false`.
        it('evaluateCondition throws (never returns false) on a malformed CEL predicate — Decision 1c', () => {
            const vars = new Map<string, unknown>([['record', { rating: 5 }]]);
            expect(() => engine.evaluateCondition({ dialect: 'cel', source: '{record.rating} >= 4' }, vars))
                .toThrow(/source:|template braces|bare CEL/);
        });

        // ADR-0032 §1c / #1534 — numeric fields that serialize as strings
        // (`Field.rating` → `"5.0"`, `Field.currency` → `"250000.00"`) used to
        // fault under strict CEL (`no such overload: dyn >= int`) and silently
        // dead-end the flow at the decision node. The condition must now compare
        // as a number so the matching edge is taken.
        it('takes a decision edge gated on a string-serialized numeric field — #1534', async () => {
            const vars = new Map<string, unknown>([['record', { rating: '5.0', amount: '250000.00' }]]);
            expect(engine.evaluateCondition({ dialect: 'cel', source: 'record.rating >= 4' }, vars)).toBe(true);
            expect(engine.evaluateCondition({ dialect: 'cel', source: 'record.amount > 100000' }, vars)).toBe(true);
            expect(engine.evaluateCondition({ dialect: 'cel', source: 'record.rating >= 4' },
                new Map([['record', { rating: '2.5' }]]))).toBe(false);
        });

        it('routes through a decision instead of dead-ending when rating is "5.0" — #1534', async () => {
            const executed: string[] = [];
            engine.registerNodeExecutor({
                type: 'decision',
                async execute() { return { success: true }; },
            });
            engine.registerNodeExecutor({
                type: 'assignment',
                async execute(node) {
                    executed.push(node.id);
                    return { success: true };
                },
            });

            engine.registerFlow('hot_lead', {
                name: 'hot_lead',
                label: 'Hot Lead Routing',
                type: 'record_change',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'check', type: 'decision', label: 'Check' },
                    { id: 'hot', type: 'assignment', label: 'Hot' },
                    { id: 'cold', type: 'assignment', label: 'Cold' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'check' },
                    { id: 'e2', source: 'check', target: 'hot', condition: 'record.rating >= 4' },
                    { id: 'e3', source: 'check', target: 'cold', condition: 'record.rating < 4' },
                    { id: 'e4', source: 'hot', target: 'end' },
                    { id: 'e5', source: 'cold', target: 'end' },
                ],
            });

            const result = await engine.execute('hot_lead', { record: { rating: '5.0' }, object: 'crm_lead' });
            expect(result.success).toBe(true);
            expect(executed).toContain('hot');
            expect(executed).not.toContain('cold');
        });
    });

    describe('Durable Suspend / Resume (ADR-0019)', () => {
        // A node that pauses the run on entry, exposing the run id it captured.
        function registerPausingNode(captured: { runId?: unknown }) {
            engine.registerNodeExecutor({
                type: 'pause_node',
                descriptor: openPauser('pause_node'),
                async execute(_node, variables) {
                    captured.runId = variables.get('$runId');
                    return { success: true, suspend: true, correlation: 'req_1' };
                },
            });
        }

        it('should suspend at a pausing node and return { status: "paused", runId }', async () => {
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            engine.registerNodeExecutor({
                type: 'after',
                async execute() { return { success: true }; },
            });

            engine.registerFlow('pause_flow', {
                name: 'pause_flow',
                label: 'Pause Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Pause' },
                    { id: 'after', type: 'after', label: 'After' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'after' },
                    { id: 'e3', source: 'after', target: 'end' },
                ],
            });

            const result = await engine.execute('pause_flow');
            expect(result.success).toBe(true);
            expect(result.status).toBe('paused');
            expect(result.runId).toBeDefined();
            // Run id was injected into the variable context for the node.
            expect(captured.runId).toBe(result.runId);

            // It appears in the suspended-runs listing with its correlation.
            const suspended = engine.listSuspendedRuns();
            expect(suspended).toHaveLength(1);
            expect(suspended[0]).toMatchObject({
                runId: result.runId,
                flowName: 'pause_flow',
                nodeId: 'pause',
                correlation: 'req_1',
            });
        });

        it('should continue downstream nodes on resume', async () => {
            const executed: string[] = [];
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            engine.registerNodeExecutor({
                type: 'after',
                async execute(node) { executed.push(node.id); return { success: true }; },
            });

            engine.registerFlow('resume_flow', {
                name: 'resume_flow',
                label: 'Resume Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Pause' },
                    { id: 'after', type: 'after', label: 'After' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'after' },
                    { id: 'e3', source: 'after', target: 'end' },
                ],
            });

            const paused = await engine.execute('resume_flow');
            expect(executed).not.toContain('after');

            const resumed = await engine.resume(paused.runId!);
            expect(resumed.success).toBe(true);
            expect(resumed.status).toBeUndefined();
            expect(executed).toContain('after');
            // The suspension is consumed exactly once.
            expect(engine.listSuspendedRuns()).toHaveLength(0);
        });

        // ── Screen-flow runtime (interactive `screen` nodes) ──
        const fakeScreenCtx = () => ({ logger: { info() {}, warn() {}, error() {} } }) as any;

        it('suspends at a screen with fields, surfaces the spec, and resume sets bare vars', async () => {
            registerScreenNodes(engine, fakeScreenCtx());
            let captured: unknown = 'UNSET';
            engine.registerNodeExecutor({
                type: 'capture',
                async execute(_node, variables) { captured = variables.get('new_assignee'); return { success: true }; },
            });
            engine.registerFlow('screen_flow', {
                name: 'screen_flow', label: 'Screen Flow', type: 'screen',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'collect', type: 'screen', label: 'New Assignee', config: { fields: [{ name: 'new_assignee', label: 'New Assignee', type: 'text', required: true }] } },
                    { id: 'apply', type: 'capture', label: 'Apply' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'collect' },
                    { id: 'e2', source: 'collect', target: 'apply' },
                    { id: 'e3', source: 'apply', target: 'end' },
                ],
            });

            const paused = await engine.execute('screen_flow');
            expect(paused.status).toBe('paused');
            expect(paused.screen).toMatchObject({ nodeId: 'collect', title: 'New Assignee' });
            expect(paused.screen!.fields[0]).toMatchObject({ name: 'new_assignee', required: true, type: 'text' });
            expect(captured).toBe('UNSET'); // downstream not run yet
            // Re-fetchable for a refreshed client.
            expect(await engine.getSuspendedScreen(paused.runId!)).toMatchObject({ nodeId: 'collect' });

            const done = await engine.resume(paused.runId!, { variables: { new_assignee: 'ada@example.com' } });
            expect(done.success).toBe(true);
            expect(done.status).toBeUndefined();
            expect(captured).toBe('ada@example.com'); // bare var set on resume → downstream read it
            expect(await engine.getSuspendedScreen(paused.runId!)).toBeNull();
        });

        it('passes a field-less screen straight through (no pause)', async () => {
            registerScreenNodes(engine, fakeScreenCtx());
            engine.registerFlow('passthrough_screen', {
                name: 'passthrough_screen', label: 'Passthrough', type: 'screen',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 's', type: 'screen', label: 'noop', config: {} },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 's' }, { id: 'e2', source: 's', target: 'end' }],
            });
            const r = await engine.execute('passthrough_screen');
            expect(r.success).toBe(true);
            expect(r.status).toBeUndefined();
        });

        it('should select the branch named by the resume signal label', async () => {
            const executed: string[] = [];
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            engine.registerNodeExecutor({
                type: 'branch_node',
                async execute(node) { executed.push(node.id); return { success: true }; },
            });

            engine.registerFlow('decision_flow', {
                name: 'decision_flow',
                label: 'Decision Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Approval' },
                    { id: 'approved', type: 'branch_node', label: 'Approved' },
                    { id: 'rejected', type: 'branch_node', label: 'Rejected' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'approved', label: 'approve' },
                    { id: 'e3', source: 'pause', target: 'rejected', label: 'reject' },
                    { id: 'e4', source: 'approved', target: 'end' },
                    { id: 'e5', source: 'rejected', target: 'end' },
                ],
            });

            const paused = await engine.execute('decision_flow');
            await engine.resume(paused.runId!, { branchLabel: 'approve', output: { decision: 'approved' } });

            expect(executed).toContain('approved');
            expect(executed).not.toContain('rejected');
        });

        it('should fail to resume an unknown run', async () => {
            const result = await engine.resume('run_does_not_exist');
            expect(result.success).toBe(false);
            expect(result.error).toContain('No suspended run');
        });

        // [#8684] A STALE suspension — the row is real, but what it points at is
        // gone — is classified by the ENGINE, not guessed at the transport.
        // Nothing ran, so it is not a business rejection; it is the same
        // terminal, unresumable class as a missing suspension and a transport
        // answers it 404. Left code-less, these two exits were indistinguishable
        // at the route from a run that ran and failed, which is what forced the
        // route to either answer HTTP 200 for both or sniff the result for
        // `summary`/`durationMs` — the tolerant-consumer shape PD #12 forbids.
        //
        // Asserting `code` (the classification) alongside the message (the part
        // that tells an operator WHICH of the two it was); a bare
        // `success === false` would pass for either exit and for a failed run.
        it('should report a resume whose flow was deregistered as RUN_NOT_FOUND', async () => {
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            engine.registerFlow('vanishing_flow', {
                name: 'vanishing_flow',
                label: 'Vanishing Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Pause' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'end' },
                ],
            });

            const paused = await engine.execute('vanishing_flow');
            expect(paused.status).toBe('paused');
            engine.unregisterFlow('vanishing_flow');

            const resumed = await engine.resume(paused.runId!);
            expect(resumed.success).toBe(false);
            expect(resumed.code).toBe('RUN_NOT_FOUND');
            expect(resumed.error).toContain("Flow 'vanishing_flow' not found for run");
        });

        // [#28405] Re-judged: a run resumes on the body it started on, so a
        // republish that drops its parked node no longer ends it. The
        // RUN_NOT_FOUND answer stays for a body that is truly gone: here the
        // flow is withdrawn (which forgets every body this process held) and
        // a different body registered, with no metadata history attached.
        it('should finish a run whose parked node a republish dropped on the body it started on', async () => {
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            const edges = [
                { id: 'e1', source: 'start', target: 'pause' },
                { id: 'e2', source: 'pause', target: 'end' },
            ];
            engine.registerFlow('edited_flow', {
                name: 'edited_flow', label: 'Edited Flow', type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Pause' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges,
            });

            const paused = await engine.execute('edited_flow');
            expect(paused.status).toBe('paused');
            // The author republishes the flow without the node the run is
            // parked on.
            engine.registerFlow('edited_flow', {
                name: 'edited_flow', label: 'Edited Flow', type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            });

            const resumed = await engine.resume(paused.runId!);
            expect(resumed.success, JSON.stringify(resumed)).toBe(true);
        });

        it('should report a resume whose parked node is gone and whose pinned body is unrecoverable as RUN_NOT_FOUND', async () => {
            const captured: { runId?: unknown } = {};
            registerPausingNode(captured);
            engine.registerFlow('edited_flow', {
                name: 'edited_flow', label: 'Edited Flow', type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Pause' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'end' },
                ],
            });

            const paused = await engine.execute('edited_flow');
            expect(paused.status).toBe('paused');
            // The body the run started on is gone from this process (no
            // metadata history is attached), and the one registered now has
            // no node the pause can continue from.
            engine.withdrawFlow('edited_flow');
            engine.registerFlow('edited_flow', {
                name: 'edited_flow', label: 'Edited Flow', type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            });

            const resumed = await engine.resume(paused.runId!);
            expect(resumed.success).toBe(false);
            expect(resumed.code).toBe('RUN_NOT_FOUND');
            expect(resumed.error).toContain("Suspended node 'pause' no longer exists in flow 'edited_flow'");
        });

        it('should opt-in screen node into suspend via config.waitForInput', async () => {
            const kernel = new LiteKernel();
            kernel.use(new AutomationServicePlugin());
            await kernel.bootstrap();
            const e = kernel.getService<AutomationEngine>('automation');

            e.registerFlow('screen_wait', {
                name: 'screen_wait',
                label: 'Screen Wait',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'screen', type: 'screen', label: 'Screen', config: { waitForInput: true } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'screen' },
                    { id: 'e2', source: 'screen', target: 'end' },
                ],
            });

            const paused = await e.execute('screen_wait');
            expect(paused.status).toBe('paused');

            const resumed = await e.resume(paused.runId!);
            expect(resumed.success).toBe(true);
            expect(resumed.status).toBeUndefined();
        });

        // ── Durable persistence across a process restart (ADR-0019) ──
        //
        // A shared SuspendedRunStore stands in for a database: suspend on one
        // engine instance, then resume on a brand-new instance backed by the
        // same store — simulating a cold boot after the original process is gone.
        describe('Durable persistence across process restart', () => {
            function buildEngine(
                store: InMemorySuspendedRunStore,
                captured: { snapshot?: unknown; ran: string[] },
            ) {
                const e = new AutomationEngine(createTestLogger(), store);
                e.registerNodeExecutor({
                    type: 'pause_node',
                    descriptor: openPauser('pause_node'),
                    async execute() {
                        // Snapshot a nested object + array so we can assert the
                        // variable map round-trips through the store.
                        return {
                            success: true,
                            suspend: true,
                            correlation: 'req_1',
                            output: { snapshot: { nested: { value: 42 }, arr: [1, 2, 3] } },
                        };
                    },
                });
                e.registerNodeExecutor({
                    type: 'branch_node',
                    async execute(node, variables) {
                        captured.ran.push(node.id);
                        captured.snapshot = variables.get('pause.snapshot');
                        return { success: true };
                    },
                });
                e.registerFlow('approval_flow', {
                    name: 'approval_flow', label: 'Approval Flow', type: 'autolaunched',
                    nodes: [
                        { id: 'start', type: 'start', label: 'Start' },
                        { id: 'pause', type: 'pause_node', label: 'Approval' },
                        { id: 'approved', type: 'branch_node', label: 'Approved' },
                        { id: 'rejected', type: 'branch_node', label: 'Rejected' },
                        { id: 'end', type: 'end', label: 'End' },
                    ],
                    edges: [
                        { id: 'e1', source: 'start', target: 'pause' },
                        { id: 'e2', source: 'pause', target: 'approved', label: 'approve' },
                        { id: 'e3', source: 'pause', target: 'rejected', label: 'reject' },
                        { id: 'e4', source: 'approved', target: 'end' },
                        { id: 'e5', source: 'rejected', target: 'end' },
                    ],
                });
                return e;
            }

            it('survives a full restart: suspend on one engine, resume on a fresh one', async () => {
                const store = new InMemorySuspendedRunStore();

                // Process lifetime #1 — the run suspends at the approval node.
                const a = { snapshot: undefined as unknown, ran: [] as string[] };
                const engineA = buildEngine(store, a);
                const paused = await engineA.execute('approval_flow');
                expect(paused.status).toBe('paused');
                expect(paused.runId).toBeDefined();
                expect(await store.list()).toHaveLength(1);

                // Process lifetime #2 — a brand-new engine cold-boots. The run is
                // NOT in its in-memory cache…
                const b = { snapshot: undefined as unknown, ran: [] as string[] };
                const engineB = buildEngine(store, b);
                expect(engineB.listSuspendedRuns()).toHaveLength(0);
                // …but it is visible and resumable via the durable store.
                const durable = await engineB.listSuspendedRunsDurable();
                expect(durable).toHaveLength(1);
                expect(durable[0]).toMatchObject({
                    runId: paused.runId, flowName: 'approval_flow', nodeId: 'pause', correlation: 'req_1',
                });

                const resumed = await engineB.resume(paused.runId!, {
                    branchLabel: 'approve', output: { decision: 'approved' },
                });
                expect(resumed.success).toBe(true);
                expect(resumed.status).toBeUndefined();
                // Continued down the correct branch on the fresh engine.
                expect(b.ran).toContain('approved');
                expect(b.ran).not.toContain('rejected');
                // Variables (nested object + array) round-tripped through the store.
                expect(b.snapshot).toEqual({ nested: { value: 42 }, arr: [1, 2, 3] });
                // The durable record is consumed on terminal completion.
                expect(await store.list()).toHaveLength(0);
                expect(await engineB.listSuspendedRunsDurable()).toHaveLength(0);
            });

            it('resume is idempotent: a duplicate resume does not double-run downstream', async () => {
                const store = new InMemorySuspendedRunStore();
                const a = { snapshot: undefined as unknown, ran: [] as string[] };
                const engineA = buildEngine(store, a);
                const paused = await engineA.execute('approval_flow');

                // Fresh engine (restart) resumes once.
                const b = { snapshot: undefined as unknown, ran: [] as string[] };
                const engineB = buildEngine(store, b);
                const first = await engineB.resume(paused.runId!, { branchLabel: 'approve' });
                expect(first.success).toBe(true);
                expect(b.ran.filter(x => x === 'approved')).toHaveLength(1);

                // A second resume of the same run finds nothing — no double-run.
                const second = await engineB.resume(paused.runId!, { branchLabel: 'approve' });
                expect(second.success).toBe(false);
                expect(second.error).toContain('No suspended run');
                expect(b.ran.filter(x => x === 'approved')).toHaveLength(1);
            });

            it('listSuspendedRunsDurable falls back to the in-memory list with no store', async () => {
                const e = new AutomationEngine(createTestLogger()); // no store
                e.registerNodeExecutor({
                    type: 'pause_node',
                    descriptor: openPauser('pause_node'),
                    async execute() { return { success: true, suspend: true, correlation: 'req_1' }; },
                });
                e.registerFlow('p', {
                    name: 'p', label: 'P', type: 'autolaunched',
                    nodes: [
                        { id: 'start', type: 'start', label: 'Start' },
                        { id: 'pause', type: 'pause_node', label: 'Pause' },
                        { id: 'end', type: 'end', label: 'End' },
                    ],
                    edges: [
                        { id: 'e1', source: 'start', target: 'pause' },
                        { id: 'e2', source: 'pause', target: 'end' },
                    ],
                });
                const paused = await e.execute('p');
                const durable = await e.listSuspendedRunsDurable();
                expect(durable).toHaveLength(1);
                expect(durable[0].runId).toBe(paused.runId);
            });
        });
    });

    describe('IAutomationService Contract', () => {
        it('should satisfy IAutomationService interface', () => {
            const service: IAutomationService = engine;
            expect(typeof service.execute).toBe('function');
            expect(typeof service.listFlows).toBe('function');
            expect(typeof service.registerFlow).toBe('function');
            expect(typeof service.unregisterFlow).toBe('function');
        });
    });
});

// ─── Schema-aware condition validation at registration (#1928) ───────

describe('Schema-aware condition validation at registration (#1928)', () => {
    // A logger that captures warnings, so we can assert the advisory channel.
    function loggerCapturing(warns: string[]) {
        const l: any = {
            info: () => {}, error: () => {}, debug: () => {},
            warn: (m: string) => warns.push(m),
            child: () => l,
        };
        return l;
    }

    const OPP_SCHEMA = {
        crm_opportunity: {
            fields: ['stage', 'amount', 'is_active', 'title'],
            fieldTypes: { stage: 'select', amount: 'currency', is_active: 'boolean', title: 'text' } as Record<string, string>,
        } as { fields: string[]; fieldTypes: Record<string, string> },
    };

    function makeFlow(condition: string) {
        return {
            name: 'opp_flow', label: 'Opp Flow', type: 'record_change',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_opportunity' } },
                { id: 'check', type: 'decision', label: 'Check', config: { condition } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'check' },
                { id: 'e2', source: 'check', target: 'end' },
            ],
        };
    }

    it('logs an advisory warning (does NOT throw) for a text field misused in arithmetic — tier 4', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        engine.setObjectSchemaResolver((name) => (OPP_SCHEMA as Record<string, unknown>)[name] as any);
        expect(() => engine.registerFlow('opp_flow', makeFlow('title * 2 > 10'))).not.toThrow();
        const w = warns.filter((m) => /type mismatch/i.test(m));
        expect(w).toHaveLength(1);
        expect(w[0]).toMatch(/`title`/);
    });

    it('logs an advisory warning for a likely field typo — tier 3', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        engine.setObjectSchemaResolver((name) => (OPP_SCHEMA as Record<string, unknown>)[name] as any);
        expect(() => engine.registerFlow('opp_flow', makeFlow('stagee == "closed_won"'))).not.toThrow();
        expect(warns.some((m) => /did you mean `stage`/.test(m))).toBe(true);
    });

    it('logs an advisory warning for an unknown record field — tier 2', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        engine.setObjectSchemaResolver((name) => (OPP_SCHEMA as Record<string, unknown>)[name] as any);
        expect(() => engine.registerFlow('opp_flow', makeFlow('record.amont > 5'))).not.toThrow();
        expect(warns.some((m) => /unknown field `amont`/.test(m))).toBe(true);
    });

    it('does not warn on sound conditions (number arithmetic, equality, flow variables)', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        engine.setObjectSchemaResolver((name) => (OPP_SCHEMA as Record<string, unknown>)[name] as any);
        engine.registerFlow('opp_flow', makeFlow('amount / 100 > 5 && stage == "won" && expiring_count * 2 > 3'));
        expect(warns.filter((m) => /type mismatch|did you mean|unknown field/i.test(m))).toHaveLength(0);
    });

    it('still HARD-FAILS a malformed condition (fatal set unchanged)', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        engine.setObjectSchemaResolver((name) => (OPP_SCHEMA as Record<string, unknown>)[name] as any);
        expect(() => engine.registerFlow('opp_flow', makeFlow('{record.stage} == "won"'))).toThrow(/template braces|bare CEL/);
    });

    it('is a no-op when no resolver is wired (registration behaviour unchanged)', () => {
        const warns: string[] = [];
        const engine = new AutomationEngine(loggerCapturing(warns));
        // No setObjectSchemaResolver — a tier-4 mistake registers with NO advisory.
        expect(() => engine.registerFlow('opp_flow', makeFlow('title * 2 > 10'))).not.toThrow();
        expect(warns.filter((m) => /type mismatch|did you mean|unknown field/i.test(m))).toHaveLength(0);
    });
});

describe('parseObjectFieldSchema (#1928 — object-registry → schema hint)', () => {
    it('normalizes a name-keyed field map (the ObjectQL ServiceObject shape)', () => {
        const r = parseObjectFieldSchema({ title: { type: 'text' }, amount: { type: 'currency' }, done: { type: 'boolean' } });
        expect(r?.fields.sort()).toEqual(['amount', 'done', 'title']);
        expect(r?.fieldTypes).toEqual({ title: 'text', amount: 'currency', done: 'boolean' });
    });

    it('normalizes an array of {name, type}', () => {
        const r = parseObjectFieldSchema([{ name: 'title', type: 'text' }, { name: 'amount', type: 'currency' }]);
        expect(r?.fields).toEqual(['title', 'amount']);
        expect(r?.fieldTypes).toEqual({ title: 'text', amount: 'currency' });
    });

    it('lists a field with a non-string type but assigns it no type (→ dyn)', () => {
        const r = parseObjectFieldSchema({ meta: {}, name: { type: 'text' } });
        expect(r?.fields.sort()).toEqual(['meta', 'name']);
        expect(r?.fieldTypes).toEqual({ name: 'text' });
    });

    it('returns undefined for a non-object fields value', () => {
        expect(parseObjectFieldSchema(undefined)).toBeUndefined();
        expect(parseObjectFieldSchema(null)).toBeUndefined();
        expect(parseObjectFieldSchema('nope')).toBeUndefined();
    });
});

// ─── Plugin Integration Tests ────────────────────────────────────────

describe('AutomationServicePlugin (Kernel Integration)', () => {
    it('should register automation service via LiteKernel', async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();

        const service = kernel.getService<IAutomationService>('automation');
        expect(service).toBeDefined();
        expect(typeof service.execute).toBe('function');

        await kernel.shutdown();
    });

    it('should seed all built-in node executors from the core plugin alone', async () => {
        // ADR-0018: AutomationServicePlugin seeds the platform's built-in nodes
        // directly — no companion node-pack plugins required.
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();

        const engine = kernel.getService<AutomationEngine>('automation');
        const nodeTypes = engine.getRegisteredNodeTypes();

        // CRUD nodes
        expect(nodeTypes).toContain('get_record');
        expect(nodeTypes).toContain('create_record');
        expect(nodeTypes).toContain('update_record');
        expect(nodeTypes).toContain('delete_record');

        // Logic nodes
        expect(nodeTypes).toContain('decision');
        expect(nodeTypes).toContain('assignment');
        expect(nodeTypes).toContain('loop');

        // Screen/Script nodes
        expect(nodeTypes).toContain('screen');
        expect(nodeTypes).toContain('script');

        // HTTP node (foundational I/O)
        expect(nodeTypes).toContain('http');

        // connector_action is the generic-dispatch sibling of http and is
        // baseline (ADR-0018 §Addendum): the engine ships the node + an empty
        // connector registry; concrete connectors are plugins.
        expect(nodeTypes).toContain('connector_action');

        await kernel.shutdown();
    });

    it('should execute a flow end-to-end through kernel', async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();

        const automation = kernel.getService<IAutomationService>('automation');

        automation.registerFlow!('approval_flow', {
            name: 'approval_flow',
            label: 'Approval Flow',
            type: 'record_change',
            variables: [
                { name: 'status', type: 'text', isOutput: true },
            ],
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'assign', type: 'assignment', label: 'Set Status', config: { status: 'approved' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'assign' },
                { id: 'e2', source: 'assign', target: 'end' },
            ],
        });

        const result = await automation.execute('approval_flow', {
            record: { id: 'rec-1', amount: 50000 },
            object: 'opportunity',
            event: 'on_create',
        });

        expect(result.success).toBe(true);
        expect(result.output).toEqual({ status: 'approved' });

        await kernel.shutdown();
    });
});

// ─── Hot-plug Tests ──────────────────────────────────────────────────

describe('Hot-plug Node Executor', () => {
    it('should allow adding new node types at runtime', async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();

        const engine = kernel.getService<AutomationEngine>('automation');
        // Built-ins are already seeded; a brand-new third-party type is absent.
        expect(engine.getRegisteredNodeTypes()).not.toContain('custom_node');

        // Hot-plug a third-party node type at runtime (marketplace extensibility).
        engine.registerNodeExecutor({
            type: 'custom_node',
            async execute() {
                return { success: true, output: { result: 'custom_script' } };
            },
        });

        expect(engine.getRegisteredNodeTypes()).toContain('custom_node');

        // Use it in a flow immediately — no restart needed
        engine.registerFlow('hotplug_flow', {
            name: 'hotplug_flow',
            label: 'Hot-plug Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'run_script', type: 'custom_node', label: 'Run Custom' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'run_script' },
                { id: 'e2', source: 'run_script', target: 'end' },
            ],
        });

        const result = await engine.execute('hotplug_flow');
        expect(result.success).toBe(true);

        await kernel.shutdown();
    });

    it('should allow removing node types at runtime', async () => {
        const engine = new AutomationEngine(createTestLogger());

        engine.registerNodeExecutor({
            type: 'temp_node',
            async execute() {
                return { success: true };
            },
        });
        expect(engine.getRegisteredNodeTypes()).toContain('temp_node');

        engine.unregisterNodeExecutor('temp_node');
        expect(engine.getRegisteredNodeTypes()).not.toContain('temp_node');
    });
});

// ─── Built-in CRUD Nodes Tests ───────────────────────────────────────

describe('Built-in CRUD nodes', () => {
    let engine: AutomationEngine;

    beforeEach(async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        engine = kernel.getService<AutomationEngine>('automation');
    });

    it('should register all CRUD node types', () => {
        const types = engine.getRegisteredNodeTypes();
        expect(types).toContain('get_record');
        expect(types).toContain('create_record');
        expect(types).toContain('update_record');
        expect(types).toContain('delete_record');
    });

    it('should execute get_record node successfully', async () => {
        engine.registerFlow('get_test', {
            name: 'get_test',
            label: 'Get Test',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'get', type: 'get_record', label: 'Get', config: { object: 'account' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'get' },
                { id: 'e2', source: 'get', target: 'end' },
            ],
        });

        const result = await engine.execute('get_test');
        expect(result.success).toBe(true);
    });
});

// ─── Built-in Logic Nodes Tests ──────────────────────────────────────

describe('Built-in logic nodes', () => {
    let engine: AutomationEngine;

    beforeEach(async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        engine = kernel.getService<AutomationEngine>('automation');
    });

    it('should register all logic node types', () => {
        const types = engine.getRegisteredNodeTypes();
        expect(types).toContain('decision');
        expect(types).toContain('assignment');
        expect(types).toContain('loop');
    });

    it('should execute assignment node and set variables', async () => {
        engine.registerFlow('assign_test', {
            name: 'assign_test',
            label: 'Assign Test',
            type: 'autolaunched',
            variables: [
                { name: 'greeting', type: 'text', isOutput: true },
            ],
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'set', type: 'assignment', label: 'Set', config: { greeting: 'Hello World' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'set' },
                { id: 'e2', source: 'set', target: 'end' },
            ],
        });

        const result = await engine.execute('assign_test');
        expect(result.success).toBe(true);
        expect(result.output).toEqual({ greeting: 'Hello World' });
    });
});

// ─── Built-in HTTP Node Tests ────────────────────────────────────────

describe('Built-in HTTP node', () => {
    let engine: AutomationEngine;

    beforeEach(async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        engine = kernel.getService<AutomationEngine>('automation');
    });

    it('should register the http node type', () => {
        const types = engine.getRegisteredNodeTypes();
        expect(types).toContain('http');
    });

    it('should register connector_action in the built-in baseline', () => {
        // connector_action is baseline (ADR-0018 §Addendum): the engine ships the
        // generic-dispatch node + an empty connector registry; concrete connectors
        // are contributed by plugins via engine.registerConnector().
        expect(engine.getRegisteredNodeTypes()).toContain('connector_action');
    });
});

// ─── Execution History & Flow Management Tests ──────────────────────

describe('AutomationEngine - Execution History', () => {
    let engine: AutomationEngine;

    const simpleFlow = {
        name: 'test_flow',
        label: 'Test Flow',
        // Started explicitly (`engine.execute`), never by an inbound post —
        // an `api` flow is an inbound hook and needs a `config.secret` (ADR-0041).
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };

    beforeEach(() => {
        engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    });

    describe('getFlow', () => {
        it('should return the flow definition for a registered flow', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            const flow = await engine.getFlow('test_flow');
            expect(flow).not.toBeNull();
            expect(flow!.name).toBe('test_flow');
        });

        it('should return null for a non-existent flow', async () => {
            const flow = await engine.getFlow('non_existent');
            expect(flow).toBeNull();
        });
    });

    /**
     * [#20726, ADR-0126 §7.2] The toggle switches PACKAGED flows — a flow no
     * package ships is refused, and its switch is its `status` — so every
     * subject toggled below ships from a code package.
     */
    const packagedSimpleFlow = { ...simpleFlow, _packageId: 'crm' };

    describe('toggleFlow', () => {
        it('should disable a flow', async () => {
            engine.registerFlow('test_flow', packagedSimpleFlow);
            await engine.toggleFlow('test_flow', false);

            const result = await engine.execute('test_flow');
            expect(result.success).toBe(false);
            expect(result.code).toBe('FLOW_DISABLED');
            // [#27966] The switched-off packaged flow sentence.
            expect(result.error).toContain('turned off');
        });

        it('should enable a disabled flow', async () => {
            engine.registerFlow('test_flow', packagedSimpleFlow);
            await engine.toggleFlow('test_flow', false);
            await engine.toggleFlow('test_flow', true);

            const result = await engine.execute('test_flow');
            expect(result.success).toBe(true);
        });

        it('should throw for non-existent flow', async () => {
            await expect(engine.toggleFlow('missing', true)).rejects.toThrow('not found');
        });
    });

    describe('listRuns', () => {
        it('should return empty array when no runs exist', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            const runs = await engine.listRuns('test_flow');
            expect(runs).toHaveLength(0);
        });

        it('should return execution logs after running a flow', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            await engine.execute('test_flow');
            await engine.execute('test_flow');

            const runs = await engine.listRuns('test_flow');
            expect(runs).toHaveLength(2);
            expect(runs[0].status).toBe('completed');
        });

        it('should filter runs by flow name', async () => {
            engine.registerFlow('flow_a', { ...simpleFlow, name: 'flow_a' });
            engine.registerFlow('flow_b', { ...simpleFlow, name: 'flow_b' });
            await engine.execute('flow_a');
            await engine.execute('flow_b');
            await engine.execute('flow_a');

            const runsA = await engine.listRuns('flow_a');
            const runsB = await engine.listRuns('flow_b');
            expect(runsA).toHaveLength(2);
            expect(runsB).toHaveLength(1);
        });

        it('should respect limit option', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            for (let i = 0; i < 5; i++) {
                await engine.execute('test_flow');
            }

            const runs = await engine.listRuns('test_flow', { limit: 3 });
            expect(runs).toHaveLength(3);
        });
    });

    describe('getRun', () => {
        it('should return null for non-existent run', async () => {
            const run = await engine.getRun('non_existent');
            expect(run).toBeNull();
        });

        it('should return an execution log by run ID', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            await engine.execute('test_flow');

            const runs = await engine.listRuns('test_flow');
            const run = await engine.getRun(runs[0].id);
            expect(run).not.toBeNull();
            expect(run!.flowName).toBe('test_flow');
            expect(run!.status).toBe('completed');
        });
    });

    describe('execution log recording', () => {
        it('should record run ID and timing', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            await engine.execute('test_flow');

            const runs = await engine.listRuns('test_flow');
            expect(runs[0].id).toMatch(/^run_/);
            expect(runs[0].startedAt).toBeTruthy();
            expect(runs[0].completedAt).toBeTruthy();
            expect(typeof runs[0].durationMs).toBe('number');
        });

        it('should record failed executions', async () => {
            const failingFlow = {
                ...simpleFlow,
                name: 'failing_flow',
                nodes: [
                    { id: 'start', type: 'start' as const, label: 'Start' },
                    { id: 'bad', type: 'script' as const, label: 'Bad', config: { function: 'noop' } },
                    { id: 'end', type: 'end' as const, label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'bad' },
                    { id: 'e2', source: 'bad', target: 'end' },
                ],
            };
            engine.registerFlow('failing_flow', failingFlow);
            await engine.execute('failing_flow');

            const runs = await engine.listRuns('failing_flow');
            expect(runs).toHaveLength(1);
            expect(runs[0].status).toBe('failed');
            expect(runs[0].error).toBeTruthy();
        });

        it('should record trigger context', async () => {
            engine.registerFlow('test_flow', simpleFlow);
            await engine.execute('test_flow', {
                event: 'on_create',
                userId: 'user_1',
                object: 'account',
            });

            const runs = await engine.listRuns('test_flow');
            expect(runs[0].trigger.type).toBe('on_create');
            expect(runs[0].trigger.userId).toBe('user_1');
            expect(runs[0].trigger.object).toBe('account');
        });
    });

    describe('unregisterFlow and activation state', () => {
        /**
         * [ADR-0126 §7.2 / #12158] REPLACED, not re-spelled. This case used to
         * assert the opposite — that unregistering a flow FORGOT it had been
         * switched off, so re-registering it came back enabled. That was a
         * faithful pin of the retired `flowEnabled` map: an in-process bit with
         * no durable home, which is exactly the mechanism commit 02b41232d measured
         * leaking and ADR-0126 §7.2 retires.
         *
         * Under the activation ledger the answer inverts, and it is ADR-0126 §6
         * wall 3 that forces the inversion rather than a preference: the ledger
         * records the customer's CHOICE, and "no upgrade un-makes a choice".
         * Unregister-then-register is precisely what a package upgrade, a
         * Studio publish and the boot pull all do — so a disable that did not
         * survive this path would be un-made by every upgrade, which is the
         * wall's stated prohibition.
         */
        it('keeps a ledger disable across unregister + re-register (§6 wall 3)', async () => {
            engine.registerFlow('test_flow', packagedSimpleFlow);
            await engine.toggleFlow('test_flow', false);
            engine.unregisterFlow('test_flow');

            engine.registerFlow('test_flow', packagedSimpleFlow);

            const result = await engine.execute('test_flow');
            expect(result.success).toBe(false);
            expect(result.code).toBe('FLOW_DISABLED');
        });
    });
});

// ─── Fault Edge Tests ────────────────────────────────────────────────

describe('AutomationEngine - Fault Edge Support', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should follow fault edge when node fails', async () => {
        const executed: string[] = [];

        engine.registerNodeExecutor({
            type: 'script',
            async execute(node) {
                if (node.id === 'risky') {
                    return { success: false, error: 'Script crashed' };
                }
                executed.push(node.id);
                return { success: true };
            },
        });

        engine.registerFlow('fault_flow', {
            name: 'fault_flow',
            label: 'Fault Flow',
            type: 'autolaunched',
            variables: [{ name: 'status', type: 'text', isOutput: true }],
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'risky', type: 'script', label: 'Risky', config: { function: 'noop' } },
                { id: 'handler', type: 'script', label: 'Error Handler', config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'risky' },
                { id: 'e2', source: 'risky', target: 'end' },
                { id: 'e_fault', source: 'risky', target: 'handler', type: 'fault' },
                { id: 'e3', source: 'handler', target: 'end' },
            ],
        });

        const result = await engine.execute('fault_flow');
        expect(result.success).toBe(true);
        expect(executed).toContain('handler');
    });

    it('should write error info to $error variable on fault path', async () => {
        let capturedError: unknown;

        engine.registerNodeExecutor({
            type: 'script',
            async execute(node, variables) {
                if (node.id === 'risky') {
                    return { success: false, error: 'Something went wrong' };
                }
                capturedError = variables.get('$error');
                return { success: true };
            },
        });

        engine.registerFlow('fault_error_ctx', {
            name: 'fault_error_ctx',
            label: 'Fault Error Context',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'risky', type: 'script', label: 'Risky', config: { function: 'noop' } },
                { id: 'handler', type: 'script', label: 'Handler', config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'risky' },
                { id: 'e2', source: 'risky', target: 'end' },
                { id: 'e_fault', source: 'risky', target: 'handler', type: 'fault' },
                { id: 'e3', source: 'handler', target: 'end' },
            ],
        });

        await engine.execute('fault_error_ctx');
        expect(capturedError).toBeDefined();
        expect((capturedError as any).message).toBe('Something went wrong');
    });

    it('should throw when no fault edge and node fails', async () => {
        engine.registerNodeExecutor({
            type: 'script',
            async execute() {
                return { success: false, error: 'Fatal error' };
            },
        });

        engine.registerFlow('no_fault', {
            name: 'no_fault',
            label: 'No Fault',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'fail', type: 'script', label: 'Fail', config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'fail' },
                { id: 'e2', source: 'fail', target: 'end' },
            ],
        });

        const result = await engine.execute('no_fault');
        expect(result.success).toBe(false);
        expect(result.error).toContain('Fatal error');
    });
});

// ─── Step-Level Execution Log Tests ──────────────────────────────────

describe('AutomationEngine - Step-Level Execution Logs', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should record step logs with timing for each node', async () => {
        engine.registerNodeExecutor({
            type: 'assignment',
            async execute(node, variables) {
                const config = (node.config ?? {}) as Record<string, unknown>;
                for (const [key, value] of Object.entries(config)) {
                    variables.set(key, value);
                }
                return { success: true };
            },
        });

        engine.registerFlow('step_log_flow', {
            name: 'step_log_flow',
            label: 'Step Log Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'assign', type: 'assignment', label: 'Assign', config: { x: 1 } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'assign' },
                { id: 'e2', source: 'assign', target: 'end' },
            ],
        });

        await engine.execute('step_log_flow');
        const runs = await engine.listRuns('step_log_flow');
        expect(runs).toHaveLength(1);
        expect(runs[0].steps.length).toBeGreaterThanOrEqual(2); // start + assign
        expect(runs[0].steps[0].status).toBe('success');
        expect(runs[0].steps[0].startedAt).toBeTruthy();
        expect(typeof runs[0].steps[0].durationMs).toBe('number');
    });

    it('should record failure step in logs when node fails', async () => {
        engine.registerNodeExecutor({
            type: 'script',
            async execute() {
                return { success: false, error: 'Bad script' };
            },
        });

        engine.registerFlow('fail_step_log', {
            name: 'fail_step_log',
            label: 'Fail Step Log',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'bad', type: 'script', label: 'Bad', config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'bad' },
                { id: 'e2', source: 'bad', target: 'end' },
            ],
        });

        await engine.execute('fail_step_log');
        const runs = await engine.listRuns('fail_step_log');
        expect(runs).toHaveLength(1);
        const failStep = runs[0].steps.find(s => s.nodeId === 'bad');
        expect(failStep).toBeDefined();
        expect(failStep!.status).toBe('failure');
        expect(failStep!.error).toBeDefined();
    });

    it('should record flowVersion in execution log', async () => {
        engine.registerFlow('versioned_flow', {
            name: 'versioned_flow',
            label: 'Versioned',
            type: 'autolaunched',
            version: 5,
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        await engine.execute('versioned_flow');
        const runs = await engine.listRuns('versioned_flow');
        expect(runs[0].flowVersion).toBe(5);
    });
});

// ─── DAG Cycle Detection Tests ───────────────────────────────────────

describe('AutomationEngine - DAG Cycle Detection', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should reject flows with cycles', () => {
        expect(() => engine.registerFlow('cyclic_flow', {
            name: 'cyclic_flow',
            label: 'Cyclic Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'a', type: 'start', label: 'A' },
                { id: 'b', type: 'assignment', label: 'B' },
                { id: 'c', type: 'assignment', label: 'C' },
            ],
            edges: [
                { id: 'e1', source: 'a', target: 'b' },
                { id: 'e2', source: 'b', target: 'c' },
                { id: 'e3', source: 'c', target: 'b' }, // cycle: b → c → b
            ],
        })).toThrow(/cycle/i);
    });

    it('should accept valid DAG flows', () => {
        expect(() => engine.registerFlow('valid_dag', {
            name: 'valid_dag',
            label: 'Valid DAG',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'a', type: 'assignment', label: 'A' },
                { id: 'b', type: 'assignment', label: 'B' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'a' },
                { id: 'e2', source: 'start', target: 'b' },
                { id: 'e3', source: 'a', target: 'end' },
                { id: 'e4', source: 'b', target: 'end' },
            ],
        })).not.toThrow();
    });

    it('should provide cycle details in error message', () => {
        try {
            engine.registerFlow('detailed_cycle', {
                name: 'detailed_cycle',
                label: 'Detailed Cycle',
                type: 'autolaunched',
                nodes: [
                    { id: 'x', type: 'start', label: 'X' },
                    { id: 'y', type: 'assignment', label: 'Y' },
                    { id: 'z', type: 'assignment', label: 'Z' },
                ],
                edges: [
                    { id: 'e1', source: 'x', target: 'y' },
                    { id: 'e2', source: 'y', target: 'z' },
                    { id: 'e3', source: 'z', target: 'y' },
                ],
            });
            expect.fail('Should have thrown');
        } catch (err: any) {
            expect(err.message).toContain('→');
            expect(err.message).toContain('DAG');
        }
    });
});

// ─── Back-edge Re-entry Tests (ADR-0044) ─────────────────────────────

describe('AutomationEngine - Back-edge re-entry (ADR-0044)', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    /** A self-looping counter flow: `inc` re-enters itself over a declared back-edge until the cap. */
    const counterFlow = (cap: number) => ({
        name: 'counter_flow',
        label: 'Counter Flow',
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'inc', type: 'inc', label: 'Increment' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'inc' },
            { id: 'e_back', source: 'inc', target: 'inc', type: 'back', condition: `inc.count < ${cap}` },
            { id: 'e_done', source: 'inc', target: 'end', condition: `inc.count >= ${cap}` },
        ],
    });

    const registerIncExecutor = () => {
        let count = 0;
        engine.registerNodeExecutor({
            type: 'inc',
            async execute() {
                count += 1;
                return { success: true, output: { count } };
            },
        });
        return () => count;
    };

    it('accepts a cycle whose closing edge is typed back', () => {
        registerIncExecutor();
        expect(() => engine.registerFlow('counter_flow', counterFlow(3))).not.toThrow();
    });

    it('still rejects an unmarked cycle alongside a declared back-edge', () => {
        expect(() => engine.registerFlow('mixed_cycles', {
            name: 'mixed_cycles',
            label: 'Mixed Cycles',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'a', type: 'assignment', label: 'A' },
                { id: 'b', type: 'assignment', label: 'B' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'a' },
                { id: 'e2', source: 'a', target: 'b' },
                // declared rework loop — fine on its own…
                { id: 'e3', source: 'b', target: 'a', type: 'back' },
                // …but this second, unmarked cycle must still be rejected
                { id: 'e4', source: 'b', target: 'b' },
            ],
        })).toThrow(/cycle/i);
    });

    it('re-enters a node over the back-edge, overwriting its outputs (latest round wins)', async () => {
        const getCount = registerIncExecutor();
        engine.registerFlow('counter_flow', counterFlow(3));

        const result = await engine.execute('counter_flow', {});

        expect(result.success).toBe(true);
        expect(getCount()).toBe(3);
        // Every visit is its own step entry — observability shows each round.
        const run = (await engine.listRuns('counter_flow'))[0];
        const visits = run.steps.filter(s => s.nodeId === 'inc' && s.status !== 'skipped');
        expect(visits).toHaveLength(3);
        // #4354 — the round that CLOSED the back-edge is recorded too, as a
        // `skipped` step naming the gate. It is not a visit: the re-entry guard
        // and the summary's per-node `runs` both exclude it, so recording the
        // non-event must not inflate either.
        const closed = run.steps.filter(s => s.nodeId === 'inc' && s.status === 'skipped');
        expect(closed).toHaveLength(1);
        expect(closed[0].skippedBy).toMatchObject({ nodeId: 'inc', edgeId: 'e_back' });
        expect(run.summary?.nodes.find(n => n.nodeId === 'inc')).toMatchObject({ runs: 3, skipped: 1 });
    });

    it('aborts a runaway back-edge loop at the re-entry cap', async () => {
        registerIncExecutor();
        engine.registerFlow('counter_flow', counterFlow(1_000_000));

        const result = await engine.execute('counter_flow', {});

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/runaway/i);
        expect(result.error).toContain(String(AutomationEngine.MAX_NODE_REENTRIES));
    });

    it('cancelRun consumes a suspended run and records a terminal cancelled log', async () => {
        engine.registerNodeExecutor({
            type: 'pause',
            descriptor: openPauser('pause'),
            async execute() { return { success: true, suspend: true, correlation: 'test-pause' }; },
        });
        engine.registerFlow('pausing_flow', {
            name: 'pausing_flow',
            label: 'Pausing Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'hold', type: 'pause', label: 'Hold' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'hold' },
                { id: 'e2', source: 'hold', target: 'end' },
            ],
        });

        const paused = await engine.execute('pausing_flow', {});
        expect(paused.status).toBe('paused');
        const runId = paused.runId!;

        expect(await engine.cancelRun(runId, 'abandoned by submitter')).toBe(true);
        expect(engine.listSuspendedRuns()).toHaveLength(0);
        // listRuns returns newest-first; the paused entry precedes the cancelled one.
        const log = (await engine.listRuns('pausing_flow'))[0];
        expect(log?.status).toBe('cancelled');
        expect(log?.error).toBe('abandoned by submitter');

        // The continuation is consumed: resume now fails, and cancel is idempotent.
        const resumed = await engine.resume(runId);
        expect(resumed.success).toBe(false);
        expect(await engine.cancelRun(runId)).toBe(false);
    });
});

// ─── Node Timeout Tests ──────────────────────────────────────────────

describe('AutomationEngine - Node Timeout', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should timeout a slow node', async () => {
        engine.registerNodeExecutor({
            type: 'script',
            async execute() {
                await new Promise(r => setTimeout(r, 5000)); // 5 seconds
                return { success: true };
            },
        });

        engine.registerFlow('timeout_flow', {
            name: 'timeout_flow',
            label: 'Timeout Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'slow', type: 'script', label: 'Slow', timeoutMs: 50, config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'slow' },
                { id: 'e2', source: 'slow', target: 'end' },
            ],
        });

        const result = await engine.execute('timeout_flow');
        expect(result.success).toBe(false);
        expect(result.error).toContain('timed out');
    });

    it('should succeed when node completes within timeout', async () => {
        engine.registerNodeExecutor({
            type: 'script',
            async execute() {
                return { success: true };
            },
        });

        engine.registerFlow('fast_flow', {
            name: 'fast_flow',
            label: 'Fast Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'fast', type: 'script', label: 'Fast', timeoutMs: 5000, config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'fast' },
                { id: 'e2', source: 'fast', target: 'end' },
            ],
        });

        const result = await engine.execute('fast_flow');
        expect(result.success).toBe(true);
    });

    // #4952 — the node-execution timeout guard must not outlive the race it
    // guards. Same shape as the kernel's startup guards (#4813, PR #4874) and
    // the periodic health checks (#4875, PR #4950), on the widest surface of
    // the three: one guard per node that declares `timeoutMs`, per run, so the
    // orphan count scales with flow size × trigger frequency and a one-shot
    // process (`os` CLI running a flow) idles for the longest armed budget
    // after its work is done.
    //
    // Everything below asserts the observable consequence, never the source:
    // "engine.ts calls clearTimeout" is a tautology any refactor could satisfy
    // while still leaving the loop pinned.
    describe('Node timeout guard does not outlive the race (#4952)', () => {
        /** A guard long enough that a single orphan is unmistakable. */
        const GUARD_MS = 120_000;

        /** A script executor that answers immediately (wins every race). */
        const registerInstantScript = (target: AutomationEngine, calls: { count: number }) => {
            target.registerNodeExecutor({
                type: 'script',
                async execute() {
                    calls.count++;
                    return { success: true };
                },
            });
        };

        /** `count` guarded script nodes in series — one guard armed per node. */
        const registerGuardedFlow = (target: AutomationEngine, flowName: string, count: number) => {
            const nodes = [
                { id: 'start', type: 'start', label: 'Start' },
                ...Array.from({ length: count }, (_, i) => ({
                    id: `n${i}`,
                    type: 'script',
                    label: `Guarded ${i}`,
                    timeoutMs: GUARD_MS, config: { function: 'noop' },
                })),
                { id: 'end', type: 'end', label: 'End' },
            ];
            const ids = nodes.map(n => n.id);
            target.registerFlow(flowName, {
                name: flowName,
                label: 'Guarded Flow',
                type: 'autolaunched',
                nodes,
                edges: ids.slice(0, -1).map((source, i) => ({
                    id: `e${i}`,
                    source,
                    target: ids[i + 1]!,
                })),
            });
        };

        /**
         * ⚠️ This pin used to score an ABSOLUTE `process.getActiveResourcesInfo()`
         * `'Timeout'` count either side of `await engine.execute(...)` (#10783).
         * That reading is PROCESS-global, so it belongs to every co-tenant test
         * file in the worker and to the runner itself — never to this test — and
         * comparing two of them with `toBe` is sound only while the window
         * crosses no event-loop turn. It was green only because
         * `registerInstantScript` resolves on a microtask, which is a property
         * of code this test does not own and was written down nowhere. The day
         * anything in `engine.execute()`'s path awaits a real timer (a node
         * retry, a queue drain, a rate limiter) a FOREIGN expiry inside the
         * window pulls the count DOWN and the message points at a timer count
         * rather than at the change that caused it. The sibling sites went red
         * exactly that way under ambient noise: `expected 2037 to be 2047`.
         *
         * So: name the guards this flow arms — told apart from every other timer
         * on the shared loop by the `GUARD_MS` they are configured with — and
         * ask how many of THOSE are still holding the loop open, across a window
         * that is synchronous by construction. `@objectstack/refd-timer-testkit`
         * carries the full argument, including why `stillPinningTheLoop` is
         * deliberately synchronous. `pnpm check:refd-timer-probe` now keeps the
         * raw probe out of every package (#10785).
         */
        it("leaves no ref'd timer behind when the nodes win the race", async () => {
            const calls = { count: 0 };
            registerInstantScript(engine, calls);
            registerGuardedFlow(engine, 'guarded_flow', 3);

            let result!: Awaited<ReturnType<typeof engine.execute>>;
            const guards = await recordGuards(GUARD_MS, async () => {
                result = await engine.execute('guarded_flow');
            });

            expect(result.success).toBe(true);
            expect(calls.count).toBe(3);
            // One guard per guarded node, so the instrument demonstrably saw
            // this flow's own timers — a zero below cannot stand for "nothing
            // was ever armed" (`stillPinningTheLoop` throws on an empty set for
            // the same reason).
            expect(guards).toHaveLength(3);
            expect(stillPinningTheLoop(guards)).toBe(0);
        });

        it('still reports the timeout when a node never answers', async () => {
            // The companion assertion: reclaiming the guard must not disarm it.
            // `unref()` would satisfy "no ref'd timer" by detaching the guard
            // from the loop — a process with nothing else to run then exits
            // *silently* instead of reporting the timeout. Clearing on settle
            // keeps the guard armed exactly while the race is undecided.
            let release: () => void = () => {};
            engine.registerNodeExecutor({
                type: 'script',
                execute: () =>
                    new Promise(resolve => {
                        release = () => resolve({ success: true });
                    }),
            });

            engine.registerFlow('hanging_flow', {
                name: 'hanging_flow',
                label: 'Hanging Flow',
                type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'hangs', type: 'script', label: 'Hangs', timeoutMs: 50, config: { function: 'noop' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'hangs' },
                    { id: 'e2', source: 'hangs', target: 'end' },
                ],
            });

            const result = await engine.execute('hanging_flow');
            expect(result.success).toBe(false);
            expect(result.error).toBe("Node 'hangs' timed out after 50ms");

            release();
        });

        describe('under fake timers', () => {
            beforeEach(() => {
                vi.useFakeTimers();
            });

            afterEach(() => {
                vi.useRealTimers();
            });

            it('accumulates no guard across nodes and runs', async () => {
                const calls = { count: 0 };
                registerInstantScript(engine, calls);
                registerGuardedFlow(engine, 'guarded_flow', 3);

                // Unlike `getActiveResourcesInfo()`, the fake-timer count still
                // sees an `unref()`'d timer — so this distinguishes "the guard
                // was reclaimed" from "the guard was merely detached from the
                // loop", the fake fix that keeps the leak and loses the report.
                const before = vi.getTimerCount();

                for (let run = 0; run < 4; run++) {
                    const result = await engine.execute('guarded_flow');
                    expect(result.success).toBe(true);
                    // Nothing armed survives the run that armed it — no drift.
                    expect(vi.getTimerCount()).toBe(before);
                }

                expect(calls.count).toBe(12);
            });
        });
    });
});

// ─── Safe Expression Evaluation Tests ────────────────────────────────

describe('AutomationEngine - Safe Expression Evaluation', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should evaluate simple comparisons', () => {
        const vars = new Map<string, unknown>();
        vars.set('amount', 500);

        expect(engine.evaluateCondition('amount > 100', vars)).toBe(true);
        expect(engine.evaluateCondition('amount < 100', vars)).toBe(false);
        expect(engine.evaluateCondition('amount == 500', vars)).toBe(true);
        expect(engine.evaluateCondition('amount >= 500', vars)).toBe(true);
        expect(engine.evaluateCondition('amount <= 500', vars)).toBe(true);
        expect(engine.evaluateCondition('amount != 100', vars)).toBe(true);
    });

    it('should evaluate boolean literals', () => {
        const vars = new Map<string, unknown>();
        expect(engine.evaluateCondition('true', vars)).toBe(true);
        expect(engine.evaluateCondition('false', vars)).toBe(false);
    });

    it('evaluates CEL record-change conditions with bare fields and previous.* snapshot', () => {
        // The record-change trigger shape: the new record's fields are seeded at
        // top level, plus a `previous` snapshot. Regression guard — a broken
        // ExpressionEngine binding (e.g. an ESM `require` stub) made the CEL path
        // throw and silently return false, skipping every record-change flow.
        const vars = new Map<string, unknown>();
        vars.set('status', 'done');
        vars.set('assignee', 'newowner@example.com');
        vars.set('previous', { status: 'in_review', assignee: 'ada@example.com' });

        expect(engine.evaluateCondition({ dialect: 'cel', source: 'status == "done" && previous.status != "done"' }, vars)).toBe(true);
        expect(engine.evaluateCondition({ dialect: 'cel', source: 'assignee != previous.assignee' }, vars)).toBe(true);

        const unchanged = new Map<string, unknown>();
        unchanged.set('status', 'done');
        unchanged.set('previous', { status: 'done' });
        expect(engine.evaluateCondition({ dialect: 'cel', source: 'status == "done" && previous.status != "done"' }, unchanged)).toBe(false);
    });

    it('should not execute malicious code', () => {
        const vars = new Map<string, unknown>();
        // None of these is a host-language program to this engine — there is no
        // `new Function`, no `eval`, no `require` on either path. They REFUSE
        // rather than return `false` since #4336: a brace-free condition is CEL,
        // and CEL has no `process`, no `require`, and no arrow-function syntax,
        // so each one is a fault the run reports. The safety property is
        // unchanged (nothing executes) and the diagnosis is no longer silent.
        expect(() => engine.evaluateCondition('process.exit(1)', vars)).toThrow(/exit/);
        expect(() => engine.evaluateCondition('require("fs").readFileSync("/etc/passwd")', vars)).toThrow(/require/);
        expect(() => engine.evaluateCondition('(() => { while(true) {} })()', vars)).toThrow(/source:/);
    });

    it('should handle string comparisons', () => {
        const vars = new Map<string, unknown>();
        vars.set('status', 'active');

        // A string literal is quoted, either quote — the spelling the flow docs
        // show for a decision node.
        expect(engine.evaluateCondition("status == 'active'", vars)).toBe(true);
        expect(engine.evaluateCondition('status == "active"', vars)).toBe(true);
        expect(engine.evaluateCondition("status == 'closed'", vars)).toBe(false);
        expect(engine.evaluateCondition("status != 'closed'", vars)).toBe(true);
    });
});

// ─── #4336: a bare-string condition is CEL, not a string compare ─────
//
// The reported defect: `evaluateCondition` branched on whether an `Expression`
// envelope was present, so a condition authored as a plain string never reached
// the CEL engine and both sides were compared as TEXT. Every case below is one
// of the two failure directions from the issue (a gate that never opens, a
// branch pinned open) or one of the two silent `false`s found afterwards.
describe('AutomationEngine - bare-string conditions evaluate as CEL (#4336)', () => {
    let engine: AutomationEngine;
    beforeEach(() => { engine = new AutomationEngine(createTestLogger()); });

    it('opens a null-check gate that used to be pinned shut', () => {
        // `'existingTask' === 'null'` → false, forever. The flow selected its
        // records, took no branch, and recorded `success`.
        expect(engine.evaluateCondition('existingTask == null', new Map([['existingTask', null]]))).toBe(true);
        expect(engine.evaluateCondition('existingTask == null', new Map([['existingTask', { id: 'a' }]]))).toBe(false);
    });

    it('gates a numeric comparison that used to be pinned open', () => {
        // `'record.rating' >= '4'` → `'r' > '4'` → true for every record.
        const low = new Map<string, unknown>([['record', { rating: 2 }]]);
        const high = new Map<string, unknown>([['record', { rating: 5 }]]);
        expect(engine.evaluateCondition('record.rating >= 4', high)).toBe(true);
        expect(engine.evaluateCondition('record.rating >= 4', low)).toBe(false);
    });

    it('evaluates a bare truthy gate instead of answering false', () => {
        // No comparison operator at all: the template path fell through to
        // `Number('record.isActive')` → NaN → `false`.
        expect(engine.evaluateCondition('record.isActive', new Map<string, unknown>([['record', { isActive: true }]]))).toBe(true);
        expect(engine.evaluateCondition('record.isActive', new Map<string, unknown>([['record', { isActive: false }]]))).toBe(false);
    });

    it('resolves field access on an object variable — the get_record output shape', () => {
        // `get_record`'s `outputVariable` stores the WHOLE record under one name,
        // which is why the `{lead_record.status}` spelling can never resolve.
        const vars = new Map<string, unknown>([['lead_record', { status: 'converted' }]]);
        expect(engine.evaluateCondition("lead_record.status == 'converted'", vars)).toBe(true);
        expect(engine.evaluateCondition("lead_record.status == 'new'", vars)).toBe(false);
    });

    // [#19939 S7] The legacy `{var}` template path is deleted with the
    // single-brace resolver (ADR-0032 Sequencing 6). It answered `{flag}`,
    // `{count}` and `{amount} > 100` by substituting text; `registerFlow`
    // refuses every one of them at every condition slot, so only a direct call
    // reached it. A braced condition is now the #1491 brace trap: refused as a
    // CEL fault naming its source, whatever the variables hold.
    it.each([
        ["{lead_record.status} == 'converted'", new Map<string, unknown>([['lead_record', { status: 'converted' }]])],
        ['{record.isActive}', new Map<string, unknown>([['record', { isActive: true }]])],
        ['{status}', new Map<string, unknown>([['status', 'open']])],
        ['{flag}', new Map<string, unknown>([['flag', true]])],
        ['{count}', new Map<string, unknown>([['count', 3]])],
        ['{amount} > 100', new Map<string, unknown>([['amount', 500]])],
    ])('refuses the retired `{var}` spelling %s as the brace trap, naming its source', (source, vars) => {
        let thrown: Error | undefined;
        try {
            engine.evaluateCondition(source, vars);
        } catch (err) {
            thrown = err as Error;
        }
        expect(thrown, source).toBeInstanceOf(Error);
        expect(thrown!.message).toContain('condition failed to evaluate as CEL');
        expect(thrown!.message).toContain('do not wrap field references in `{…}` template braces');
        expect(thrown!.message).toContain(`source: \`${source}\``);
    });

    it.each(['template', 'flow'])('refuses a `%s` envelope before evaluating it — braced or not', (dialect) => {
        const vars = new Map<string, unknown>([['status', 'open']]);
        for (const source of ["{status} == 'open'", "status == 'open'"]) {
            let thrown: Error | undefined;
            try {
                engine.evaluateCondition({ dialect, source }, vars);
            } catch (err) {
                thrown = err as Error;
            }
            expect(thrown, source).toBeInstanceOf(Error);
            expect(thrown!.message).toContain(`the \`${dialect}\` dialect is not evaluated`);
            expect(thrown!.message).toContain(`source: \`${source}\``);
        }
        // Control: the same brace-free source, as CEL, evaluates.
        expect(engine.evaluateCondition({ dialect: 'cel', source: "status == 'open'" }, vars)).toBe(true);
    });

    it('does not mistake braces inside a string literal for a template hole', () => {
        // `'{pending}'` is text the predicate compares AGAINST, not a reference:
        // a CEL string literal, so the field is compared.
        expect(engine.evaluateCondition("record.label == '{pending}'",
            new Map<string, unknown>([['record', { label: '{pending}' }]]))).toBe(true);
        expect(engine.evaluateCondition("record.label == '{pending}'",
            new Map<string, unknown>([['record', { label: 'pending' }]]))).toBe(false);
    });

    it('keeps braces inside an explicit CEL envelope a hard error', () => {
        // `dialect: 'cel'` is the author saying "this is CEL", where `{…}` is a
        // map literal and the #1491 brace-trap — as it is in bare text.
        expect(() => engine.evaluateCondition({ dialect: 'cel', source: '{record.rating} >= 4' },
            new Map<string, unknown>([['record', { rating: 5 }]]))).toThrow(/source:/);
    });

    it('treats an absent or empty condition as no branch, not as a fault', () => {
        // A `decision` entry with no `expression` is the one caller that does not
        // pre-check; an unauthored branch must not open, and must not throw either.
        expect(engine.evaluateCondition('', new Map())).toBe(false);
        expect(engine.evaluateCondition('   ', new Map())).toBe(false);
        expect(engine.evaluateCondition(undefined as unknown as string, new Map())).toBe(false);
    });
});

// ─── Parallel Branch Execution Tests ─────────────────────────────────

describe('AutomationEngine - Parallel Branch Execution', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should execute unconditional branches in parallel', async () => {
        const executionOrder: string[] = [];
        // Entry/exit trace of the branch bodies, recorded by the executor the
        // engine calls — the observable that makes the fan-out's SHAPE readable.
        // `executionOrder` alone records only that both branches ran, which a
        // sequential engine satisfies just as well.
        const trace: string[] = [];

        // A test double under a type of its own, never the builtin `script`:
        // `delay` is this double's key, and the `script` contract refuses an
        // undeclared key at the flow parse that `registerFlow` runs first.
        engine.registerNodeExecutor({
            type: 'probe_step',
            async execute(node) {
                trace.push(`enter:${node.id}`);
                const delay = (node.config as any)?.delay ?? 0;
                await new Promise(r => setTimeout(r, delay));
                trace.push(`exit:${node.id}`);
                executionOrder.push(node.id);
                return { success: true };
            },
        });

        engine.registerFlow('parallel_flow', {
            name: 'parallel_flow',
            label: 'Parallel Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'branch_a', type: 'probe_step', label: 'Branch A', config: { delay: 10 } },
                { id: 'branch_b', type: 'probe_step', label: 'Branch B', config: { delay: 10 } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'branch_a' },
                { id: 'e2', source: 'start', target: 'branch_b' },
                { id: 'e3', source: 'branch_a', target: 'end' },
                { id: 'e4', source: 'branch_b', target: 'end' },
            ],
        });

        const result = await engine.execute('parallel_flow');

        expect(result.success).toBe(true);
        // Both branches should execute (order may vary in parallel)
        expect(executionOrder).toContain('branch_a');
        expect(executionOrder).toContain('branch_b');

        // What makes this fan-out parallel is that both branch bodies are IN
        // FLIGHT AT ONCE — a structural fact about what the engine did, in what
        // order, and ⛔ never a wall-clock window. `Promise.all` over eagerly
        // created tasks enters every branch body before awaiting any of them,
        // so everything preceding the FIRST branch return is an entry, and both
        // entries are among them. An engine that awaited the branches one at a
        // time traces `enter:branch_a, exit:branch_a, enter:branch_b, …`, whose
        // slice below holds a single entry — red at ANY runner speed.
        //
        // ⛔ A clocked bound cannot witness this property in either direction:
        // the sequential path it claims to rule out (two 10 ms branches) fits
        // inside any bound generous enough for a contended runner, so such an
        // assertion is green on the regression AND red on a slow box. Nothing
        // below reads a clock or picks a bound; a branch's delay only stretches
        // the wait between its own entry and its own exit, and can never
        // reorder an entry across a sibling's return.
        const firstReturn = trace.findIndex(event => event.startsWith('exit:'));
        const beforeFirstReturn = firstReturn === -1 ? trace : trace.slice(0, firstReturn);
        expect([...beforeFirstReturn].sort()).toEqual(['enter:branch_a', 'enter:branch_b']);
    });
});

// ─── Input Schema Validation Tests ───────────────────────────────────

describe('AutomationEngine - Node Input Schema Validation', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should fail when required input parameter is missing', async () => {
        engine.registerNodeExecutor({
            type: 'script',
            async execute() {
                return { success: true };
            },
        });

        engine.registerFlow('schema_fail', {
            name: 'schema_fail',
            label: 'Schema Fail',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'validated',
                    type: 'script',
                    label: 'Validated',
                    config: { function: 'noop' },
                    inputSchema: {
                        url: { type: 'string', required: true, description: 'URL to call' },
                    },
                },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'validated' },
                { id: 'e2', source: 'validated', target: 'end' },
            ],
        });

        const result = await engine.execute('schema_fail');
        expect(result.success).toBe(false);
        expect(result.error).toContain('missing required');
    });

    it('should fail when parameter type is wrong', async () => {
        // A test double under a type of its own: `inputSchema` reads TOP-LEVEL
        // config keys, and the builtin `script` contract refuses an undeclared
        // `count` at the flow parse before this check could run.
        engine.registerNodeExecutor({
            type: 'probe_step',
            async execute() {
                return { success: true };
            },
        });

        engine.registerFlow('type_fail', {
            name: 'type_fail',
            label: 'Type Fail',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'validated',
                    type: 'probe_step',
                    label: 'Validated',
                    config: { count: 'not_a_number' },
                    inputSchema: {
                        count: { type: 'number', required: true },
                    },
                },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'validated' },
                { id: 'e2', source: 'validated', target: 'end' },
            ],
        });

        const result = await engine.execute('type_fail');
        expect(result.success).toBe(false);
        expect(result.error).toContain('expected type');
    });
});

// ─── Flow Version Management Tests ───────────────────────────────────

describe('AutomationEngine - Flow Version Management', () => {
    let engine: AutomationEngine;

    const makeFlow = (version: number, label: string) => ({
        name: 'versioned_flow',
        label,
        type: 'autolaunched' as const,
        version,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should keep version history on registerFlow', () => {
        engine.registerFlow('versioned_flow', makeFlow(1, 'V1'));
        engine.registerFlow('versioned_flow', makeFlow(2, 'V2'));
        engine.registerFlow('versioned_flow', makeFlow(3, 'V3'));

        const history = engine.getFlowVersionHistory('versioned_flow');
        expect(history).toHaveLength(3);
        expect(history[0].version).toBe(1);
        expect(history[2].version).toBe(3);
    });

    it('should rollback to a previous version', async () => {
        engine.registerFlow('versioned_flow', makeFlow(1, 'V1'));
        engine.registerFlow('versioned_flow', makeFlow(2, 'V2'));

        const current = await engine.getFlow('versioned_flow');
        expect(current!.label).toBe('V2');

        engine.rollbackFlow('versioned_flow', 1);
        const rolledBack = await engine.getFlow('versioned_flow');
        expect(rolledBack!.label).toBe('V1');
    });

    it('should throw when rolling back to non-existent version', () => {
        engine.registerFlow('versioned_flow', makeFlow(1, 'V1'));
        expect(() => engine.rollbackFlow('versioned_flow', 99)).toThrow('Version 99 not found');
    });

    it('should throw when rolling back non-existent flow', () => {
        expect(() => engine.rollbackFlow('nonexistent', 1)).toThrow('no version history');
    });

    it('should clean up version history on unregister', () => {
        engine.registerFlow('versioned_flow', makeFlow(1, 'V1'));
        engine.unregisterFlow('versioned_flow');
        const history = engine.getFlowVersionHistory('versioned_flow');
        expect(history).toHaveLength(0);
    });
});

// ─── Execution Status Expansion Tests ────────────────────────────────

describe('AutomationEngine - Execution Status', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    it('should record completed status for successful execution', async () => {
        engine.registerFlow('status_flow', {
            name: 'status_flow',
            label: 'Status Flow',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        await engine.execute('status_flow');
        const runs = await engine.listRuns('status_flow');
        expect(runs[0].status).toBe('completed');
    });

    it('should record failed status for failed execution', async () => {
        engine.registerFlow('fail_status', {
            name: 'fail_status',
            label: 'Fail Status',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'bad', type: 'script', label: 'Bad', config: { function: 'noop' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'bad' },
                { id: 'e2', source: 'bad', target: 'end' },
            ],
        });

        await engine.execute('fail_status');
        const runs = await engine.listRuns('fail_status');
        expect(runs[0].status).toBe('failed');
    });
});

// ─── ADR-0018: Action Descriptor Registry & Open Node Types ──────────

describe('Action Descriptor Registry (ADR-0018)', () => {
    /** One captured `warn` call: its message AND its structured meta. */
    type CapturedWarn = { msg: string; meta?: Record<string, any> };

    /** Logger that records warn() calls so we can assert soft-validation. */
    function createCapturingLogger(warnings: CapturedWarn[]) {
        const logger: any = {
            info: () => {},
            warn: (msg: string, meta?: Record<string, any>) => warnings.push({ msg: String(msg), meta }),
            error: () => {},
            debug: () => {},
            child: () => logger,
        };
        return logger;
    }

    /**
     * Whether a captured warning REPORTS the node type `t`.
     *
     * #6654 — the unknown type names are flow-author metadata with no
     * newline constraint, so `warnUnknownNodeTypes` moved them out of the
     * message into the structured `unknownTypes` slot. What these tests are
     * about is unchanged (was the type reported, once), so they read the slot
     * the finding now lives in; that the MESSAGE no longer carries it is
     * pinned in `engine-residual-log-cause.test.ts`'s #6654 site 4.
     */
    function reportsType(w: CapturedWarn, t: string): boolean {
        const unknown = (w.meta?.unknownTypes ?? []) as string[];
        return w.msg.includes(t) || unknown.includes(t);
    }

    const baseFlow = (type: string) => ({
        name: 'plugin_node_flow',
        label: 'Plugin Node Flow',
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'custom', type, label: 'Custom', ...(type === 'approval' ? { config: { approvers: [{ type: 'user', value: 'u1' }] } } : {}) },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'custom' },
            { id: 'e2', source: 'custom', target: 'end' },
        ],
    });

    it('accepts a flow whose node type is a plugin-registered executor (the core bug fix)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));

        // A brand-new, non-built-in node type — previously rejected by the
        // closed FlowNodeAction enum. Now legal because the executor is registered.
        engine.registerNodeExecutor({
            type: 'send_sms',
            async execute() { return { success: true }; },
        });

        expect(() => engine.registerFlow('plugin_node_flow', baseFlow('send_sms'))).not.toThrow();
        // No "unknown node type" warning for a registered executor.
        expect(warnings.some(w => reportsType(w, 'send_sms'))).toBe(false);
    });

    it('registers the flow and reports the unknown type once the vocabulary is sealed (#4771)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));

        // Soft-fail per ADR-0018: register but warn (a temporarily-absent
        // plugin should not block flow registration). The warning is deferred
        // to the moment the vocabulary can no longer grow — during boot an
        // unknown type means "no plugin has registered it YET" (#4771).
        expect(() => engine.registerFlow('plugin_node_flow', baseFlow('not_a_real_type'))).not.toThrow();
        expect(warnings.some(w => reportsType(w, 'not_a_real_type'))).toBe(false);

        const audit = engine.sealNodeTypeVocabulary();
        expect(audit).toEqual([
            expect.objectContaining({ flowName: 'plugin_node_flow', unknownTypes: ['not_a_real_type'] }),
        ]);
        expect(warnings.some(w => reportsType(w, 'not_a_real_type'))).toBe(true);
    });

    it('warns INLINE for a flow registered after the vocabulary is sealed (#4771)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));

        // Post-boot registration (Studio publish / dev reload) is judged against
        // a complete vocabulary, so the assertion is true and immediate.
        engine.sealNodeTypeVocabulary();
        engine.registerFlow('plugin_node_flow', baseFlow('not_a_real_type'));
        expect(warnings.filter(w => reportsType(w, 'not_a_real_type'))).toHaveLength(1);
    });

    it('does not warn for the structural start/end node types', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));
        engine.registerFlow('struct_only', {
            name: 'struct_only',
            label: 'Struct Only',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });
        engine.sealNodeTypeVocabulary();
        expect(warnings.filter(w => w.msg.includes('no registered executor'))).toHaveLength(0);
    });

    it('stays quiet about a DISABLED flow — a flow that cannot run cannot fail (#4771)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));

        // `status: 'obsolete'` unbinds the flow and guards execute(), so
        // asserting a run-time failure for it would be the same false claim
        // this check was moved to stop making.
        engine.registerFlow('retired_flow', { ...baseFlow('not_a_real_type'), status: 'obsolete' });
        expect(engine.sealNodeTypeVocabulary()).toEqual([]);
        expect(warnings.filter(w => reportsType(w, 'not_a_real_type'))).toHaveLength(0);
    });

    it('seals idempotently — a second seal never re-reports the same finding (#4771)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));
        engine.registerFlow('plugin_node_flow', baseFlow('not_a_real_type'));

        expect(engine.sealNodeTypeVocabulary()).toHaveLength(1);
        expect(engine.sealNodeTypeVocabulary()).toHaveLength(1); // still reports as STATE…
        expect(warnings.filter(w => reportsType(w, 'not_a_real_type'))).toHaveLength(1); // …but warns once
    });

    it('says nothing about a type a plugin registered AFTER the flow (the #4771 false alarm)', () => {
        const warnings: CapturedWarn[] = [];
        const engine = new AutomationEngine(createCapturingLogger(warnings));

        // Exactly the showcase cold-boot order: flows are pulled first, the
        // contributing plugin starts second. Pre-fix this warned "will fail at
        // execution time" about a node type that was registered 0.8s later.
        engine.registerFlow('plugin_node_flow', baseFlow('approval'));
        engine.registerNodeExecutor({ type: 'approval', async execute() { return { success: true }; } });

        expect(engine.sealNodeTypeVocabulary()).toEqual([]);
        expect(warnings.filter(w => reportsType(w, 'approval'))).toHaveLength(0);
    });

    it('publishes a descriptor into the registry when an executor declares one', () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerNodeExecutor({
            type: 'send_sms',
            descriptor: {
                type: 'send_sms',
                version: '2.1.0',
                name: 'Send SMS',
                category: 'io',
                paradigms: ['flow'],
                supportsPause: false,
                supportsCancellation: false,
                supportsRetry: true,
                needsOutbox: true,
                source: 'plugin',
                deprecated: false,
                maturity: 'ga',
            },
            async execute() { return { success: true }; },
        });

        const descriptor = engine.getActionDescriptor('send_sms');
        expect(descriptor).toBeDefined();
        expect(descriptor?.name).toBe('Send SMS');
        expect(descriptor?.category).toBe('io');
        expect(descriptor?.needsOutbox).toBe(true);
        expect(engine.getActionDescriptors().map(d => d.type)).toContain('send_sms');
    });

    it('drops the published descriptor on unregister', () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerNodeExecutor({
            type: 'send_sms',
            descriptor: {
                type: 'send_sms', version: '1.0.0', name: 'Send SMS',
                category: 'io', paradigms: ['flow'], supportsPause: false,
                supportsCancellation: false, supportsRetry: true,
                needsOutbox: false, source: 'plugin', deprecated: false, maturity: 'ga',
            },
            async execute() { return { success: true }; },
        });
        expect(engine.getActionDescriptor('send_sms')).toBeDefined();
        engine.unregisterNodeExecutor('send_sms');
        expect(engine.getActionDescriptor('send_sms')).toBeUndefined();
        expect(engine.getActionDescriptors()).toHaveLength(0);
    });

    it('built-in nodes publish descriptors through the engine registry (core plugin alone)', async () => {
        const kernel = new LiteKernel();
        kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();

        const automation = kernel.getService('automation') as IAutomationService & {
            getActionDescriptors(): Array<{ type: string; category: string; source: string }>;
        };
        const descriptors = automation.getActionDescriptors();
        const byType = new Map(descriptors.map(d => [d.type, d]));

        expect(byType.has('decision')).toBe(true);
        expect(byType.get('decision')?.category).toBe('logic');
        expect(byType.get('create_record')?.category).toBe('data');
        expect(byType.get('http')?.category).toBe('io');

        // All built-ins are tagged source: 'builtin'.
        expect(byType.get('decision')?.source).toBe('builtin');
        expect(byType.get('http')?.source).toBe('builtin');
    });
});

// ─── Flow Trigger Wiring (record-change baseline mechanism) ──────────

import type { FlowTrigger, FlowTriggerBinding } from './engine.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

/**
 * A recording fake trigger: captures bindings/callbacks handed to it by the
 * engine, and lets a test fire the callback to simulate an event source.
 */
function recordingTrigger(type: string) {
    const started: FlowTriggerBinding[] = [];
    const stopped: string[] = [];
    const callbacks = new Map<string, Parameters<FlowTrigger['start']>[1]>();
    const trigger: FlowTrigger = {
        type,
        start(binding, callback) {
            started.push(binding);
            callbacks.set(binding.flowName, callback);
        },
        stop(flowName) {
            stopped.push(flowName);
            callbacks.delete(flowName);
        },
    };
    return { trigger, started, stopped, fire: (flow: string, ctx: AutomationContext) => callbacks.get(flow)!(ctx) };
}

function recordChangeFlow(name: string, overrides?: Record<string, unknown>) {
    return {
        name,
        label: name,
        type: 'autolaunched' as const,
        nodes: [
            {
                id: 'start',
                type: 'start' as const,
                label: 'On Update',
                config: {
                    objectName: 'task',
                    triggerType: 'record-after-update',
                    ...overrides,
                },
            },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };
}

describe('AutomationEngine - Flow Trigger Wiring', () => {
    // [#17396] Time-triggered flows arm only where the deployment runs
    // package-authored scheduled work: stated here, so an environment that
    // switched it off cannot fail the two time-triggered cases below for a
    // reason that has nothing to do with wiring. Scoped to this
    // suite rather than the file: everything else here is trigger-kind
    // agnostic and must keep running in the DEFAULT deployment.
    withScheduledWorkOn();

    let engine: AutomationEngine;

    beforeEach(() => {
        engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    });

    it('binds a record-change flow to a matching trigger with a parsed binding', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_flow', recordChangeFlow('rc_flow', { condition: 'status == "done"' }));

        expect(engine.getActiveTriggerBindings()).toEqual([
            { flowName: 'rc_flow', triggerType: 'record_change' },
        ]);
        expect(rec.started).toHaveLength(1);
        expect(rec.started[0]).toMatchObject({
            flowName: 'rc_flow',
            object: 'task',
            event: 'record-after-update',
            condition: 'status == "done"',
        });
    });

    it('binds flows registered BEFORE the trigger (ordering-independent)', () => {
        // AutomationServicePlugin pulls flows at start(); a trigger plugin wires
        // up later on kernel:ready. Registering the trigger must retro-bind.
        engine.registerFlow('rc_flow', recordChangeFlow('rc_flow'));
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);

        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        expect(engine.getActiveTriggerBindings()).toEqual([
            { flowName: 'rc_flow', triggerType: 'record_change' },
        ]);
        expect(rec.started[0]?.flowName).toBe('rc_flow');
    });

    it('does not bind flows without an auto-trigger start config', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('manual_flow', {
            name: 'manual_flow',
            label: 'Manual',
            type: 'autolaunched' as const,
            nodes: [
                { id: 'start', type: 'start' as const, label: 'Start' },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);
        expect(rec.started).toHaveLength(0);
    });

    it('stops the binding when the flow is unregistered', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_flow', recordChangeFlow('rc_flow'));
        engine.unregisterFlow('rc_flow');

        expect(rec.stopped).toEqual(['rc_flow']);
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);
    });

    it('stops/restarts the binding when the flow is disabled/re-enabled', async () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        // [#20726] The toggle switches packaged flows only.
        engine.registerFlow('rc_flow', { ...recordChangeFlow('rc_flow'), _packageId: 'crm' });

        await engine.toggleFlow('rc_flow', false);
        expect(rec.stopped).toEqual(['rc_flow']);
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);

        await engine.toggleFlow('rc_flow', true);
        expect(engine.getActiveTriggerBindings()).toHaveLength(1);
        expect(rec.started).toHaveLength(2);
    });

    it('unregistering the trigger stops all its bound flows', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_flow', recordChangeFlow('rc_flow'));
        engine.unregisterTrigger('record_change');

        expect(rec.stopped).toEqual(['rc_flow']);
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);
    });

    it('firing the trigger callback runs the flow with the record context', async () => {
        const rec = recordingTrigger('record_change');
        const seen: Array<{ status?: unknown; prevStatus?: unknown }> = [];
        engine.registerNodeExecutor({
            type: 'probe',
            async execute(_node, variables) {
                seen.push({ status: variables.get('status'), prevStatus: (variables.get('previous') as any)?.status });
                return { success: true };
            },
        });
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_flow', {
            ...recordChangeFlow('rc_flow'),
            nodes: [
                { id: 'start', type: 'start' as const, label: 'Start', config: { objectName: 'task', triggerType: 'record-after-update' } },
                { id: 'probe', type: 'probe' as const, label: 'Probe' },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'probe' },
                { id: 'e2', source: 'probe', target: 'end' },
            ],
        });

        await rec.fire('rc_flow', { record: { status: 'done' }, previous: { status: 'open' }, object: 'task', event: 'record-after-update' });
        expect(seen).toEqual([{ status: 'done', prevStatus: 'open' }]);
    });

    it('binds a time-relative flow (config.timeRelative) to the time_relative trigger (#1874)', () => {
        const rec = recordingTrigger('time_relative');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('renewal_alert', {
            name: 'renewal_alert',
            label: 'Renewal Alert',
            type: 'schedule' as const,
            nodes: [
                {
                    id: 'start',
                    type: 'start' as const,
                    label: 'Start',
                    config: {
                        timeRelative: { object: 'contracts', dateField: 'end_date', offsetDays: [60, 30, 7] },
                        schedule: { type: 'cron', expression: '0 8 * * *' },
                        condition: 'status == "active"',
                    },
                },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        expect(engine.getActiveTriggerBindings()).toEqual([
            { flowName: 'renewal_alert', triggerType: 'time_relative' },
        ]);
        expect(rec.started[0]).toMatchObject({
            flowName: 'renewal_alert',
            object: 'contracts',
            schedule: { type: 'cron', expression: '0 8 * * *' },
            condition: 'status == "active"',
        });
        // The raw descriptor rides along in config for the trigger to parse.
        expect((rec.started[0].config as Record<string, any>)?.timeRelative?.offsetDays).toEqual([60, 30, 7]);
    });

    it('routes a timeRelative flow to time_relative even when a schedule trigger is present too (precedence)', () => {
        const sched = recordingTrigger('schedule');
        const timeRel = recordingTrigger('time_relative');
        engine.registerTrigger(sched.trigger);
        engine.registerTrigger(timeRel.trigger);
        engine.registerFlow('expiring', {
            name: 'expiring',
            label: 'Expiring',
            type: 'schedule' as const,
            nodes: [
                {
                    id: 'start',
                    type: 'start' as const,
                    label: 'Start',
                    config: {
                        timeRelative: { object: 'hr_document', dateField: 'expires_on', withinDays: 30 },
                        schedule: { type: 'cron', expression: '0 7 * * *' },
                    },
                },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        expect(engine.getActiveTriggerBindings()).toEqual([
            { flowName: 'expiring', triggerType: 'time_relative' },
        ]);
        expect(timeRel.started).toHaveLength(1);
        expect(sched.started).toHaveLength(0);
    });
});

describe('AutomationEngine - flow status enable/disable gate', () => {
    let engine: AutomationEngine;
    beforeEach(() => { engine = new AutomationEngine(createTestLogger()); });

    it('binds + enables draft/active flows — existing flows are unaffected', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_draft', recordChangeFlow('rc_draft')); // status defaults to 'draft'
        engine.registerFlow('rc_active', { ...recordChangeFlow('rc_active'), status: 'active' });
        const states = engine.getFlowRuntimeStates();
        expect(states.find((s) => s.name === 'rc_draft')).toMatchObject({ name: 'rc_draft', enabled: true, bound: true, status: 'draft' });
        expect(states.find((s) => s.name === 'rc_active')).toMatchObject({ name: 'rc_active', enabled: true, bound: true, status: 'active' });
        expect(engine.getActiveTriggerBindings()).toHaveLength(2);
    });

    it('does NOT bind or enable a flow whose status is obsolete', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_obsolete', { ...recordChangeFlow('rc_obsolete'), status: 'obsolete' });
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);
        expect(engine.getFlowRuntimeStates().find((s) => s.name === 'rc_obsolete'))
            .toMatchObject({ name: 'rc_obsolete', enabled: false, bound: false, status: 'obsolete' });
    });

    it('refuses to execute a disabled (obsolete) flow', async () => {
        engine.registerFlow('x', { ...recordChangeFlow('x'), status: 'obsolete' });
        const res = await engine.execute('x', { event: 'test' } as never);
        expect(res.success).toBe(false);
        expect(res.error).toContain('disabled');
    });

    it('flipping status obsolete → active re-enables + re-binds on re-register', () => {
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('flip', { ...recordChangeFlow('flip'), status: 'obsolete' });
        expect(engine.getFlowRuntimeStates().find((s) => s.name === 'flip')).toMatchObject({ enabled: false, bound: false });
        // Re-author to active and re-register (what a publish rebind does).
        engine.registerFlow('flip', { ...recordChangeFlow('flip'), status: 'active' });
        expect(engine.getFlowRuntimeStates().find((s) => s.name === 'flip')).toMatchObject({ enabled: true, bound: true });
    });
});

describe('AutomationEngine - Start Condition Gate', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = new AutomationEngine(createTestLogger());
    });

    function gatedFlow() {
        return {
            name: 'gated',
            label: 'Gated',
            type: 'autolaunched' as const,
            nodes: [
                {
                    id: 'start',
                    type: 'start' as const,
                    label: 'Start',
                    config: { objectName: 'task', triggerType: 'record-after-update', condition: 'status == "done" && previous.status != "done"' },
                },
                { id: 'probe', type: 'probe' as const, label: 'Probe' },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'probe' },
                { id: 'e2', source: 'probe', target: 'end' },
            ],
        };
    }

    let ran: number;
    beforeEach(() => {
        ran = 0;
        engine.registerNodeExecutor({
            type: 'probe',
            async execute() {
                ran++;
                return { success: true };
            },
        });
        engine.registerFlow('gated', gatedFlow());
    });

    it('runs the flow when the start condition is met (transition into done)', async () => {
        const result = await engine.execute('gated', { record: { status: 'done' }, previous: { status: 'open' } });
        expect(result.success).toBe(true);
        expect((result.output as any)?.skipped).toBeUndefined();
        expect(ran).toBe(1);
    });

    it('skips the flow when the start condition is not met (already done)', async () => {
        const result = await engine.execute('gated', { record: { status: 'done' }, previous: { status: 'done' } });
        expect(result.success).toBe(true);
        expect((result.output as any)?.skipped).toBe(true);
        expect(ran).toBe(0);
    });
});

/**
 * [#9378] `execute()` says WHICH terminal class its `success: false` result is.
 *
 * The trigger routes (`POST /automation/:name/trigger` and the legacy
 * `POST /automation/trigger/:name`) answered HTTP 200 wrapping an inner
 * `{success:false}` for every failure alike — the double envelope #3962 ruled
 * out for `/actions`. Mapping the ruled statuses needs the transport to tell a
 * run that DISPATCHED AND WAS REJECTED from one that never started, and the
 * producer is the only component that knows.
 *
 * `status: 'failed'` is that verdict, and it is existing vocabulary — declared
 * on `AutomationResult` as the run's lifecycle status, and already the value
 * these exits write to the run log. The maintainer ruling on #9384
 * (2026-08-17) keeps `AutomationResult.code` closed, so a new member was not
 * an option here and is not needed for this half.
 *
 * The never-dispatched exits are asserted to carry NO status in the same
 * breath: it is their ABSENCE that makes the transport's arm provable rather
 * than a heuristic, so a later edit that stamps `'failed'` on all of them —
 * the natural-looking tidy-up — has to fail a test.
 */
describe('#9378 — execute() classifies terminal exits for the trigger transport', () => {
    let engine: AutomationEngine;

    beforeEach(() => {
        engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    });

    /** start → `bad` (no executor registered for its type) → end. */
    const failingFlow = (name: string, extra: Record<string, unknown> = {}) => ({
        name, label: name, type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'bad', type: 'script' as const, label: 'Bad', config: { function: 'noop' } },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'bad' },
            { id: 'e2', source: 'bad', target: 'end' },
        ],
        ...extra,
    });

    it('reports a run that dispatched and failed as status failed', async () => {
        engine.registerFlow('ran_and_failed', failingFlow('ran_and_failed'));

        const result = await engine.execute('ran_and_failed');

        expect(result.success).toBe(false);
        expect(result.status).toBe('failed');
        // The verdict agrees with the run log's, because it IS the log's.
        const runs = await engine.listRuns('ran_and_failed');
        expect(runs[0].status).toBe('failed');
        // What the transport carries into `error.details` alongside it.
        expect(result.error).toBeTruthy();
        expect(result.summary).toBeDefined();
    });

    it('reports an exhausted retry strategy as status failed too', async () => {
        // `errorHandling.strategy: 'retry'` returns through `retryExecution`,
        // a different exit — and the flow still ran, so it is the same class.
        // Without this the ONE failure shape left riding HTTP 200 would be the
        // flows whose authors asked for the most robustness.
        engine.registerFlow('retrying', failingFlow('retrying', {
            errorHandling: { strategy: 'retry', maxRetries: 1, backoffMs: 1 },
        }));

        const result = await engine.execute('retrying');

        expect(result.success).toBe(false);
        expect(result.status).toBe('failed');
    });

    it('leaves a run that never dispatched WITHOUT a status — all three exits', async () => {
        // ⚠️ [#9415] This assertion is the INVARIANT, not a snapshot of the
        // current shape, and it must only ever be strengthened. #9415 gave two
        // of these three exits a `code` (asserted in the test below) — and
        // deliberately did NOT give any of them a `status`. The transport's
        // 400 `FLOW_FAILED` arm reads `status: 'failed'` to mean "the run
        // dispatched and was rejected"; the day a tidy-up stamps `'failed'` on
        // a never-dispatched exit "for consistency", every refusal starts
        // answering 400 and the four-row #9378 table collapses silently. That
        // edit has to fail HERE.
        //
        // 1. No such flow.
        const missing = await engine.execute('no_such_flow');
        expect(missing.success).toBe(false);
        expect(missing.error).toContain('not found');
        expect(missing.status).toBeUndefined();

        // 2. Registered but disabled.
        // [#20726] Disabled through the toggle, which switches packaged flows only.
        engine.registerFlow('disabled_flow', { ...failingFlow('disabled_flow'), _packageId: 'crm' });
        await engine.toggleFlow('disabled_flow', false);
        const disabled = await engine.execute('disabled_flow');
        expect(disabled.success).toBe(false);
        // [#27966] The toggle's refusal reads as the switched-off packaged flow sentence.
        expect(disabled.error).toContain('is turned off for this deployment');
        expect(disabled.status).toBeUndefined();

        // 3. Malformed definition: no start node. Registration now refuses it
        // (`FlowSchema` requires no `start` member, the registration check
        // does), so nothing is armed and the trigger door meets exit 1 for
        // the name — still never dispatched, still no status.
        expect(() => engine.registerFlow('startless', {
            name: 'startless', label: 'Startless', type: 'autolaunched',
            nodes: [{ id: 'middle', type: 'script', label: 'Middle', config: { function: 'noop' } }],
            edges: [],
        })).toThrow(/hold no `start` node/);
        const startless = await engine.execute('startless');
        expect(startless.success).toBe(false);
        expect(startless.error).toContain('not found');
        expect(startless.status).toBeUndefined();
    });

    /**
     * [#9415] The other half of the classification, and the half #9413 could
     * not write: WHICH refusal this is.
     *
     * `status` says how a run that started ended; `code` says why a dispatch
     * was refused. The never-dispatched exits have no lifecycle to report, so
     * they answer the second question and not the first — which is why the two
     * fields are asserted in opposite directions here (`code` present,
     * `status` absent) rather than one standing in for the other.
     *
     * Both spellings of `execute` are covered: the ordinary path and
     * `executeWithoutRetry` (reached through `errorHandling.strategy: 'retry'`),
     * because they carry SEPARATE copies of both guards. A classification
     * applied to one copy only is the shape a later reader mistakes for a rule.
     */
    it('says WHICH refusal a never-dispatched exit is — code, and still no status', async () => {
        // [#20726] Disabled through the toggle, which switches packaged flows only.
        engine.registerFlow('disabled_coded', { ...failingFlow('disabled_coded'), _packageId: 'crm' });
        await engine.toggleFlow('disabled_coded', false);
        const disabled = await engine.execute('disabled_coded');
        expect(disabled.success).toBe(false);
        expect(disabled.code).toBe('FLOW_DISABLED');
        expect(disabled.status).toBeUndefined();

        // A start-less definition no longer reaches the `FLOW_NO_START_NODE`
        // exit through any door: registration refuses it, and its refusal
        // names the code a run of it would have answered, so the author meets
        // the same fact at the save.
        let startlessRefusal: unknown;
        try {
            engine.registerFlow('startless_coded', {
                name: 'startless_coded', label: 'Startless', type: 'autolaunched',
                nodes: [{ id: 'middle', type: 'script', label: 'Middle', config: { function: 'noop' } }],
                edges: [],
            });
        } catch (e) {
            startlessRefusal = e;
        }
        expect(startlessRefusal).toBeInstanceOf(Error);
        expect((startlessRefusal as Error).message).toMatch(/hold no `start` node .* refused with FLOW_NO_START_NODE/);
        expect(await engine.getFlow('startless_coded')).toBeNull();

        // A run that DISPATCHED and failed carries the opposite pair: a
        // lifecycle verdict and no refusal code. Asserted here so the two
        // classifications cannot quietly merge into one field.
        engine.registerFlow('ran_and_failed_coded', failingFlow('ran_and_failed_coded'));
        const ran = await engine.execute('ran_and_failed_coded');
        expect(ran.success).toBe(false);
        expect(ran.status).toBe('failed');
        expect(ran.code).toBeUndefined();
    });

    // ⚠️ [#9415] `executeWithoutRetry` carries its OWN copies of both guards and
    // they are classified identically in source — but they are deliberately NOT
    // pinned here, because no test could honestly reach them. It is private and
    // called only by `retryExecution`, which `execute()` reaches only AFTER its
    // own disabled / start-node guards have already passed. Driving a disabled
    // flow with `errorHandling.strategy: 'retry'` therefore returns from the
    // OUTER guard: such a test asserts the right value for the wrong reason and
    // would stay green with the inner copies unclassified — the phantom-check
    // shape this repo pins elsewhere. The copies are classified for consistency
    // (a selective classification is what a later reader mistakes for a rule);
    // their reachability, not their spelling, is what a future change would
    // have to establish first.

    it('leaves a successful and a paused run unchanged', async () => {
        engine.registerFlow('fine', {
            name: 'fine', label: 'Fine', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        const ok = await engine.execute('fine');
        expect(ok.success).toBe(true);
        // Success keeps the shape it had: `status` is the classification this
        // card needed, not a field being backfilled everywhere.
        expect(ok.status).toBeUndefined();
    });
});

// ─── the deployment switch: what the engine does and says (#17396) ──
//
// Ruling G, item 6, in one sentence: when package-authored scheduled work is
// off, every time-triggered flow is listed in `getTriggerBindingAudit()` with a
// DISTINCT reason — *disabled by deployment policy* — and ⛔ never as "binding
// failed". A binding failure is a defect with an engineering remedy; this is a
// deployment policy with an operator remedy, and reporting one as the other
// sends the reader to the wrong place.
describe('AutomationEngine - the deployment switch (#17396)', () => {
    const PRIOR = process.env[SCHEDULED_WORK_ENV];
    afterEach(() => {
        if (PRIOR === undefined) delete process.env[SCHEDULED_WORK_ENV];
        else process.env[SCHEDULED_WORK_ENV] = PRIOR;
    });

    function scheduleFlow(name: string) {
        return {
            name,
            label: name,
            type: 'schedule' as const,
            status: 'active',
            nodes: [
                {
                    id: 'start',
                    type: 'start' as const,
                    label: 'Start',
                    config: { schedule: { type: 'cron', expression: '0 8 * * *' }, organization: 'org_a' },
                },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        };
    }

    it('OFF: never calls the trigger at all — so nothing can throw and nothing can "fail"', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('schedule');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));

        expect(rec.started, 'the trigger is not asked to arm work the deployment refused').toHaveLength(0);
        expect(engine.getActiveTriggerBindings()).toHaveLength(0);
        expect(engine.getFlowRuntimeStates().find((s) => s.name === 'digest')?.bound).toBe(false);
    });

    it('OFF: the audit names the policy, and ⛔ NOT a binding failure', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger(recordingTrigger('schedule').trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));

        const audit = engine.getTriggerBindingAudit();
        expect(audit.map((a) => a.flowName), 'ruled item 6: the flow IS listed').toEqual(['digest']);
        expect(audit[0].triggerType).toBe('schedule');
        expect(audit[0].reason).toBe(SCHEDULED_WORK_DISABLED_REASON);
        // ⭐ The distinction the ruling is entirely about. The registered-trigger
        // branch would have said exactly this, which is why it is pinned by
        // absence rather than left to the reason's own wording.
        expect(audit[0].reason).not.toMatch(/binding failed/);
        expect(audit[0].reason).toContain(SCHEDULED_WORK_ENV);
    });

    it('OFF: the policy branch outranks "no trigger is registered", because that remedy does not work', () => {
        // Registering the trigger would change nothing while the switch is off,
        // so telling the operator to add `requires: ['triggers']` is a remedy
        // that cannot succeed.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('digest', scheduleFlow('digest'));

        const audit = engine.getTriggerBindingAudit();
        expect(audit).toHaveLength(1);
        expect(audit[0].reason).toBe(SCHEDULED_WORK_DISABLED_REASON);
        expect(audit[0].reason).not.toMatch(/requires: \['triggers'\]/);
    });

    it('OFF: a record_change flow is untouched — the switch is scoped to the clock-driven kinds', () => {
        // The control. `record_change` and `api` are fired by a caller that
        // already exists and already carries an identity; they are not the
        // unbounded background load the switch exists to bound.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('record_change');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('rc_flow', recordChangeFlow('rc_flow'));

        expect(rec.started).toHaveLength(1);
        expect(engine.getTriggerBindingAudit()).toHaveLength(0);
    });

    it('ON: the same flow binds and leaves the audit empty', () => {
        // Non-vacuity for every assertion above: the fixture really is armable,
        // so "not bound" up there is the switch and not a broken fixture.
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('schedule');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));

        expect(rec.started.map((b) => b.flowName)).toEqual(['digest']);
        expect(engine.getTriggerBindingAudit()).toHaveLength(0);
    });

    it('ON: a genuine bind failure still reads as one — the two reasons do not collapse', () => {
        // The other half of the distinction. With the switch on, a trigger that
        // throws is reported exactly as it was before this card.
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger({
            type: 'schedule',
            start() {
                throw new Error('the job service refused');
            },
            stop() {},
        });
        engine.registerFlow('digest', scheduleFlow('digest'));

        const audit = engine.getTriggerBindingAudit();
        expect(audit).toHaveLength(1);
        expect(audit[0].reason).toMatch(/binding failed/);
        expect(audit[0].reason).not.toBe(SCHEDULED_WORK_DISABLED_REASON);
    });

    it('the audit reports what HAPPENED, not what the environment says when it is read', () => {
        // ⭐ REGRESSION PIN. The first spelling re-derived the reason inside
        // `getTriggerBindingAudit()` from a live `resolveScheduledWorkPolicy()`
        // read. The audit is read long after the bind — `kernel:bootstrapped`
        // and the CLI startup summary, its only two callers — so an
        // environment that moved in between made it report `binding failed —
        // see earlier warnings` for a flow whose trigger was NEVER CALLED,
        // pointing the
        // reader at warnings that do not exist. That is precisely the reading
        // ruled item 6 forbids, reached by a route the ruling's own words do
        // not describe. Caught by the dogfood sweep suite, pinned here.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('schedule');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));
        expect(rec.started, 'control: the flow really was refused by policy').toHaveLength(0);

        // The environment moves, and nothing re-registers the flow.
        process.env[SCHEDULED_WORK_ENV] = 'true';

        const audit = engine.getTriggerBindingAudit();
        expect(audit.map((a) => a.flowName)).toEqual(['digest']);
        expect(
            audit[0].reason,
            'the flow is still unarmed because the policy refused it — the switch moving later does not turn that into a binding failure',
        ).toBe(SCHEDULED_WORK_DISABLED_REASON);
        expect(audit[0].reason).not.toMatch(/binding failed/);
    });

    it('a flow that gets past the gate drops the record, so the reason is its own', () => {
        // The other direction, and what keeps the record from becoming a
        // permanent label: once the switch is on and the flow is registered
        // again, whatever happens next owns the reason.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('digest', scheduleFlow('digest'));
        expect(engine.getTriggerBindingAudit()[0]?.reason).toBe(SCHEDULED_WORK_DISABLED_REASON);

        process.env[SCHEDULED_WORK_ENV] = 'true';
        // Registering the trigger re-attempts activation for every flow.
        engine.registerTrigger({
            type: 'schedule',
            start() {
                throw new Error('the job service refused');
            },
            stop() {},
        });

        const audit = engine.getTriggerBindingAudit();
        expect(audit).toHaveLength(1);
        expect(
            audit[0].reason,
            'a real bind failure after the gate opened must read as one — the policy record must not outlive the policy',
        ).toMatch(/binding failed/);
    });

    it('is read at BIND, not cached, so flipping the switch changes the next registration', () => {
        // The CLI's `--fresh` harness and any test that flips the switch
        // between kernels in one process depend on this.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('schedule');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('a', scheduleFlow('a'));
        expect(rec.started).toHaveLength(0);

        process.env[SCHEDULED_WORK_ENV] = 'true';
        engine.registerFlow('b', scheduleFlow('b'));
        expect(rec.started.map((s) => s.flowName)).toEqual(['b']);
    });

    // ─── the THIRD surface: the status door Studio reads (#18235) ──
    //
    // Ruled item 6 names three surfaces. Two of them — the audit above and the
    // CLI startup summary that prints it — can ask the engine a second
    // question. Studio cannot: its only status door is `GET /automation/_status`,
    // which passes `getFlowRuntimeStates()` rows through verbatim. Until the row
    // carried a reason, a policy-disabled flow reached that door as
    // `enabled: true, bound: false` — byte-identical to one whose trigger is
    // missing, which is the reading ruled item 6 forbids.
    it('OFF: the status row names the policy, and ⛔ NOT a binding failure', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger(recordingTrigger('schedule').trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));

        const row = engine.getFlowRuntimeStates().find((s) => s.name === 'digest');
        expect(row, 'control: the flow is listed at all').toBeTruthy();
        expect(row).toMatchObject({ enabled: true, bound: false, triggerType: 'schedule' });
        expect(row?.reason).toBe(SCHEDULED_WORK_DISABLED_REASON);
        expect(row?.reason).not.toMatch(/binding failed/);
        expect(row?.reason).toContain(SCHEDULED_WORK_ENV);
        // [#23842] Classified without parsing the sentence: an operator remedy.
        expect(row?.unboundCause).toBe('deployment_policy');
    });

    it('the two doors answer the SAME sentence for the same flow — one computation, no drift', () => {
        // ⭐ ANTI-DRIFT PIN. The whole point of the third surface is that it
        // agrees with the first: an operator reading Studio and an operator
        // reading the boot summary must be told the same thing. Pinned as an
        // identity rather than as two copies of the expected text, so a future
        // edit to either door's wording fails here instead of silently forking
        // the vocabulary ruled item 6 requires to be one.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger(recordingTrigger('schedule').trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));
        engine.registerFlow('missing_trigger', {
            ...scheduleFlow('missing_trigger'),
            type: 'autolaunched' as const,
            nodes: [
                { id: 'start', type: 'start' as const, label: 'On Update', config: { objectName: 'task', triggerType: 'record-after-update' } },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
        });

        const audit = engine.getTriggerBindingAudit();
        const states = engine.getFlowRuntimeStates();
        expect(audit.map((a) => a.flowName).sort(), 'control: both reasons are exercised').toEqual(['digest', 'missing_trigger']);
        for (const entry of audit) {
            expect(
                states.find((s) => s.name === entry.flowName)?.reason,
                `the status door and the binding audit disagree about '${entry.flowName}'`,
            ).toBe(entry.reason);
        }
        // And they really are two different sentences — an identity between two
        // constants would pass vacuously.
        expect(new Set(audit.map((a) => a.reason)).size).toBe(2);
        // [#23842] ...and two different causes, stamped where each branch is
        // decided: no `record_change` trigger is registered on this kernel.
        expect(states.find((s) => s.name === 'digest')?.unboundCause).toBe('deployment_policy');
        expect(states.find((s) => s.name === 'missing_trigger')?.unboundCause).toBe('missing_trigger');
    });

    it('the status row reports what HAPPENED, not what the environment says when it is read', () => {
        // ⭐ REGRESSION PIN, the status door's half. `_status` is served on
        // demand, arbitrarily long after the bind — a strictly worse case than
        // the audit's two boot-time callers. Re-deriving the reason from a live
        // `resolveScheduledWorkPolicy()` here would make an operator who has
        // just set the switch (and not yet restarted) see *binding failed* for
        // a trigger that was never called.
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const engine = new AutomationEngine(createTestLogger());
        const rec = recordingTrigger('schedule');
        engine.registerTrigger(rec.trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));
        expect(rec.started, 'control: the flow really was refused by policy').toHaveLength(0);

        process.env[SCHEDULED_WORK_ENV] = 'true';

        expect(engine.getFlowRuntimeStates().find((s) => s.name === 'digest')?.reason)
            .toBe(SCHEDULED_WORK_DISABLED_REASON);
    });

    it('ON: a genuine bind failure reads as one on the status row too', () => {
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger({
            type: 'schedule',
            start() { throw new Error('the job service refused'); },
            stop() {},
        });
        engine.registerFlow('digest', scheduleFlow('digest'));

        const row = engine.getFlowRuntimeStates().find((s) => s.name === 'digest');
        expect(row?.reason).toMatch(/binding failed/);
        expect(row?.reason).not.toBe(SCHEDULED_WORK_DISABLED_REASON);
        // [#23842] A defect, classified as one — ⛔ never `deployment_policy`.
        expect(row?.unboundCause).toBe('binding_failure');
    });

    it('⭐ DARK: a row with nothing to explain carries NO reason key at all', () => {
        // The five members that were there before this card behave exactly as
        // they did, and `reason` is absent — not `undefined`, not an empty
        // string — on every row that is bound or disabled. A consumer that
        // styles on `reason` must not light up for a healthy flow.
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger(recordingTrigger('schedule').trigger);
        engine.registerTrigger(recordingTrigger('record_change').trigger);
        engine.registerFlow('digest', scheduleFlow('digest'));                                   // bound
        engine.registerFlow('rc_obsolete', { ...recordChangeFlow('rc_obsolete'), status: 'obsolete' }); // disabled
        engine.registerFlow('by_hand', {                                                         // manual
            name: 'by_hand',
            label: 'by_hand',
            type: 'autolaunched' as const,
            nodes: [
                { id: 'start', type: 'start' as const, label: 'Start' },
                { id: 'end', type: 'end' as const, label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });

        const states = engine.getFlowRuntimeStates();
        const bound = states.find((s) => s.name === 'digest');
        const disabled = states.find((s) => s.name === 'rc_obsolete');
        const manual = states.find((s) => s.name === 'by_hand');
        expect(bound).toMatchObject({ enabled: true, bound: true });
        expect(disabled).toMatchObject({ enabled: false, bound: false });
        expect(manual, 'control: the manual flow is listed, unbound, with no trigger').toMatchObject({ enabled: true, bound: false });
        expect(manual?.triggerType).toBeUndefined();
        expect(Object.keys(bound ?? {}), 'a bound flow explains nothing').not.toContain('reason');
        expect(Object.keys(disabled ?? {}), '`enabled: false` already says it').not.toContain('reason');
        // [#23842] The classifier is paired with the sentence: absent together.
        for (const row of [bound, disabled, manual]) {
            expect(Object.keys(row ?? {}), `'${row?.name}' carries no reason`).not.toContain('reason');
            expect(Object.keys(row ?? {}), `'${row?.name}' carries no unboundCause`).not.toContain('unboundCause');
        }
        expect(engine.getTriggerBindingAudit(), 'control: the sibling door is empty for the same reason').toHaveLength(0);
    });
});

// [#38905 item 3] The node-type registry moved off the engine's own fields into
// a module each engine builds for itself. Two engines in one process are two
// hosts (one per tenant or environment is the common embedded shape), so
// nothing one of them registers, seals or unregisters is the other's.
describe('#38905 item 3 — each engine owns its node-type registry', () => {
    /** Logger that records each warn() message. */
    function warnLogger(warnings: string[]) {
        const logger: any = {
            info: () => {},
            warn: (msg: string) => warnings.push(String(msg)),
            error: () => {},
            debug: () => {},
            child: () => logger,
        };
        return logger;
    }

    const PROBE = 'iso_probe';
    const probeExecutor = (calls: string[], tag: string, configSchema?: Record<string, unknown>): NodeExecutor => ({
        type: PROBE,
        descriptor: defineActionDescriptor({
            type: PROBE, version: '1.0.0', name: `Probe ${tag}`, category: 'custom', paradigms: ['flow'], source: 'plugin',
            ...(configSchema ? { configSchema } : {}),
        }),
        async execute() { calls.push(tag); return { success: true }; },
    });
    const probeFlow = (name: string, type: string, config?: Record<string, unknown>) => ({
        name,
        label: name,
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'probe', type, label: 'Probe', ...(config ? { config } : {}) },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'probe' },
            { id: 'e2', source: 'probe', target: 'end' },
        ],
    });

    it('an executor and its descriptor registered on one engine are not on another, and only that engine runs its node', async () => {
        const calls: string[] = [];
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerNodeExecutor(probeExecutor(calls, 'a'));

        expect(a.getRegisteredNodeTypes()).toContain(PROBE);
        expect(b.getRegisteredNodeTypes()).not.toContain(PROBE);
        expect(a.getActionDescriptor(PROBE)?.name).toBe('Probe a');
        expect(b.getActionDescriptor(PROBE)).toBeUndefined();
        expect(a.getActionDescriptors().map((d) => d.type)).toContain(PROBE);
        expect(b.getActionDescriptors().map((d) => d.type)).not.toContain(PROBE);

        a.registerFlow('iso_run', probeFlow('iso_run', PROBE));
        b.registerFlow('iso_run', probeFlow('iso_run', PROBE));
        expect((await a.execute('iso_run')).success).toBe(true);
        expect((await b.execute('iso_run')).success).toBe(false);
        expect(calls).toEqual(['a']);
    });

    it('unregistering on one engine leaves the other its executor and descriptor', async () => {
        const calls: string[] = [];
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerNodeExecutor(probeExecutor(calls, 'a'));
        b.registerNodeExecutor(probeExecutor(calls, 'b'));

        a.unregisterNodeExecutor(PROBE);

        expect(a.getRegisteredNodeTypes()).not.toContain(PROBE);
        expect(a.getActionDescriptor(PROBE)).toBeUndefined();
        expect(b.getRegisteredNodeTypes()).toContain(PROBE);
        expect(b.getActionDescriptor(PROBE)?.name).toBe('Probe b');
        b.registerFlow('iso_left', probeFlow('iso_left', PROBE));
        expect((await b.execute('iso_left')).success).toBe(true);
        expect(calls).toEqual(['b']);
    });

    it('an alias is published only on its engine and runs that engine\'s canonical executor', async () => {
        const calls: string[] = [];
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerNodeExecutor(probeExecutor(calls, 'a'));
        b.registerNodeExecutor(probeExecutor(calls, 'b'));
        a.registerNodeAlias('iso_probe_old', PROBE);

        const alias = a.getActionDescriptor('iso_probe_old');
        expect(alias?.aliasOf).toBe(PROBE);
        expect(alias?.deprecated).toBe(true);
        expect(b.getActionDescriptor('iso_probe_old')).toBeUndefined();
        expect(b.getRegisteredNodeTypes()).not.toContain('iso_probe_old');

        a.registerFlow('iso_alias', probeFlow('iso_alias', 'iso_probe_old'));
        expect((await a.execute('iso_alias')).success).toBe(true);
        expect(calls).toEqual(['a']);
    });

    it('sealing one engine closes only its vocabulary, and only it judges a later registration', () => {
        const warnA: string[] = [];
        const warnB: string[] = [];
        const a = new AutomationEngine(warnLogger(warnA));
        const b = new AutomationEngine(warnLogger(warnB));
        a.registerNodeExecutor(probeExecutor([], 'a'));

        expect(a.sealNodeTypeVocabulary()).toEqual([]);
        expect(a.getSealedNodeTypeVocabulary()).toContain(PROBE);
        expect(b.getSealedNodeTypeVocabulary()).toBeUndefined();

        a.registerFlow('iso_unknown', probeFlow('iso_unknown', 'iso_nowhere'));
        b.registerFlow('iso_unknown', probeFlow('iso_unknown', 'iso_nowhere'));
        const finding = (w: string) => w.includes('no registered executor or descriptor');
        expect(warnA.filter(finding)).toHaveLength(1);
        expect(warnB.filter(finding), 'an unsealed engine draws no verdict from an absence').toEqual([]);
    });

    it('the unknown-type audit reads the engine\'s own executors', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerNodeExecutor(probeExecutor([], 'a'));
        a.registerFlow('iso_audit', probeFlow('iso_audit', PROBE));
        b.registerFlow('iso_audit', probeFlow('iso_audit', PROBE));

        expect(a.getUnknownNodeTypeAudit()).toEqual([]);
        expect(b.getUnknownNodeTypeAudit().map((e) => [e.flowName, e.unknownTypes])).toEqual([['iso_audit', [PROBE]]]);
    });

    it('a descriptor\'s declared config keys judge a flow only on the engine that registered it', () => {
        const declared = { type: 'object', properties: { count: { type: 'number' } } };
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerNodeExecutor(probeExecutor([], 'a', declared));
        b.registerNodeExecutor(probeExecutor([], 'b'));

        expect(() => a.registerFlow('iso_keys', probeFlow('iso_keys', PROBE, { count: 1, bogus: 2 }))).toThrow(/bogus/);
        expect(() => b.registerFlow('iso_keys', probeFlow('iso_keys', PROBE, { count: 1, bogus: 2 })), 'no configSchema declares nothing').not.toThrow();
    });
});

// [#38905 item 3b] The trigger registry, the flow-to-trigger bindings, the
// connector instances and the connector provider factories moved off the
// engine's own fields into the module each engine builds for itself. Two
// engines in one process are two hosts, so nothing one of them registers,
// binds or unregisters is the other's.
describe('#38905 item 3b — each engine owns its trigger bindings and connector registries', () => {
    /** A record-change trigger that records what it was handed and keeps each armed callback. */
    function recordingTrigger() {
        const armed = new Map<string, (ctx: unknown) => Promise<unknown>>();
        const started: string[] = [];
        const stopped: string[] = [];
        const trigger = {
            type: 'record_change',
            start(binding: { flowName: string }, callback: (ctx: unknown) => Promise<unknown>) {
                started.push(binding.flowName);
                armed.set(binding.flowName, callback);
            },
            stop(flowName: string) {
                stopped.push(flowName);
                armed.delete(flowName);
            },
        };
        return { trigger: trigger as never, armed, started, stopped };
    }

    /** start (record-after-update on `task`, optionally with a start condition) → end. */
    const updateFlow = (name: string, condition?: string) => ({
        name,
        label: `Label ${name}`,
        type: 'autolaunched' as const,
        nodes: [
            {
                id: 'start', type: 'start' as const, label: 'Start',
                config: { objectName: 'task', triggerType: 'record-after-update', ...(condition ? { condition } : {}) },
            },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    const connectorDef = (name: string) => ({
        name,
        label: name,
        type: 'api' as const,
        authentication: { type: 'none' as const },
        actions: [{ key: 'ping', label: 'Ping', effect: 'read' as const, inputSchema: { type: 'object' } }],
    });

    it('a trigger registered on one engine binds only that engine\'s flows, and unregistering it unbinds only them', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const ra = recordingTrigger();
        a.registerFlow('iso_bound', updateFlow('iso_bound'));
        b.registerFlow('iso_bound', updateFlow('iso_bound'));
        // Registered after the flow: the trigger arms the flow already there.
        a.registerTrigger(ra.trigger);

        expect(a.getRegisteredTriggerTypes()).toEqual(['record_change']);
        expect(b.getRegisteredTriggerTypes()).toEqual([]);
        expect(a.getActiveTriggerBindings()).toEqual([{ flowName: 'iso_bound', triggerType: 'record_change' }]);
        expect(b.getActiveTriggerBindings()).toEqual([]);
        expect(ra.started).toEqual(['iso_bound']);

        a.unregisterTrigger('record_change');
        expect(ra.stopped).toEqual(['iso_bound']);
        expect(a.getActiveTriggerBindings()).toEqual([]);
        expect(a.getRegisteredTriggerTypes()).toEqual([]);
    });

    it('unregistering a flow unbinds it from its engine\'s trigger and leaves the other engine\'s binding', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const ra = recordingTrigger();
        const rb = recordingTrigger();
        a.registerTrigger(ra.trigger);
        b.registerTrigger(rb.trigger);
        a.registerFlow('iso_unbind', updateFlow('iso_unbind'));
        b.registerFlow('iso_unbind', updateFlow('iso_unbind'));

        a.unregisterFlow('iso_unbind');
        expect(ra.stopped).toEqual(['iso_unbind']);
        expect(rb.stopped).toEqual([]);
        expect(a.getActiveTriggerBindings()).toEqual([]);
        expect(b.getActiveTriggerBindings()).toEqual([{ flowName: 'iso_unbind', triggerType: 'record_change' }]);
    });

    it('the runtime-state rows read the engine\'s own bindings: bound where its trigger armed the flow, unbound with the reason elsewhere', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerTrigger(recordingTrigger().trigger);
        a.registerFlow('iso_state', updateFlow('iso_state'));
        b.registerFlow('iso_state', updateFlow('iso_state'));

        const [rowA] = a.getFlowRuntimeStates();
        const [rowB] = b.getFlowRuntimeStates();
        expect(rowA).toMatchObject({ name: 'iso_state', enabled: true, bound: true, triggerType: 'record_change', object: 'task' });
        expect(rowA).not.toHaveProperty('reason');
        expect(rowB).toMatchObject({ name: 'iso_state', enabled: true, bound: false, triggerType: 'record_change', object: 'task' });
        expect(rowB.reason).toMatch(/no 'record_change' trigger is registered/);
        expect(b.getTriggerBindingAudit().map((entry) => entry.flowName)).toEqual(['iso_state']);
        expect(a.getTriggerBindingAudit()).toEqual([]);
    });

    it('the record-update preview names a flow only on the engine whose trigger armed it, and only when its start condition holds', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerTrigger(recordingTrigger().trigger);
        a.registerFlow('iso_preview', updateFlow('iso_preview', "record.status == 'done'"));
        b.registerFlow('iso_preview', updateFlow('iso_preview', "record.status == 'done'"));

        const done = { object: 'task', previous: { id: 't1', status: 'open' }, record: { id: 't1', status: 'done' } };
        expect(a.listRecordUpdateStarts(done)).toEqual([{ name: 'iso_preview', label: 'Label iso_preview', startsApproval: false }]);
        expect(a.listRecordUpdateStarts({ ...done, record: { id: 't1', status: 'open' } })).toEqual([]);
        expect(b.listRecordUpdateStarts(done)).toEqual([]);
    });

    it('a trigger-fired run runs the flow on the engine whose trigger armed it', async () => {
        const a = new AutomationEngine(createTestLogger());
        const ra = recordingTrigger();
        a.registerTrigger(ra.trigger);
        a.registerFlow('iso_fire', updateFlow('iso_fire'));

        const fired = ra.armed.get('iso_fire');
        expect(fired).toBeDefined();
        await fired!({ record: { id: 't1' }, object: 'task', event: 'afterUpdate' });
        const runs = await a.listRuns('iso_fire');
        expect(runs.map((run) => run.status)).toEqual(['completed']);
    });

    it('a connector registered on one engine is not on another; degraded, replaced and unregistered there alone', async () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const ping = async () => ({ pong: true });
        a.registerConnector(connectorDef('iso_conn'), { ping });

        expect(a.getRegisteredConnectors()).toEqual(['iso_conn']);
        expect(b.getRegisteredConnectors()).toEqual([]);
        expect(a.resolveConnectorAction('iso_conn', 'ping')).toBe(ping);
        expect(b.resolveConnectorAction('iso_conn', 'ping')).toBeUndefined();
        expect(a.resolveConnectorActionEffect('iso_conn', 'ping')).toBe('read');
        expect(a.resolveConnectorActionInputSchema('iso_conn', 'ping')).toEqual({ type: 'object' });
        expect(a.getConnectorOrigin('iso_conn')).toBe('plugin');
        expect(b.getConnectorOrigin('iso_conn')).toBeUndefined();
        expect(a.getConnectorDescriptors().map((d) => [d.name, d.state])).toEqual([['iso_conn', 'ready']]);
        expect(b.getConnectorDescriptors()).toEqual([]);

        // A degraded husk of a declarative instance on the other engine: no
        // cross-origin collision with the plugin's instance on the first.
        b.registerDegradedConnector(connectorDef('iso_conn'), 'upstream unreachable', 'declarative');
        expect(b.getConnectorDegradedReason('iso_conn')).toBe('upstream unreachable');
        expect(a.getConnectorDegradedReason('iso_conn')).toBeUndefined();
        expect(b.getConnectorDescriptors().map((d) => [d.name, d.state, d.origin])).toEqual([['iso_conn', 'degraded', 'declarative']]);

        a.unregisterConnector('iso_conn');
        expect(a.getRegisteredConnectors()).toEqual([]);
        expect(b.getRegisteredConnectors()).toEqual(['iso_conn']);
    });

    it('a connector provider and its credential-handle flag are registered and withdrawn on one engine only', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const factory = (async () => ({ def: connectorDef('x'), handlers: {} })) as never;
        a.registerConnectorProvider('iso_provider', factory, { credentialHandle: true });

        expect(a.getRegisteredConnectorProviders()).toEqual(['iso_provider']);
        expect(b.getRegisteredConnectorProviders()).toEqual([]);
        expect(a.getConnectorProvider('iso_provider')).toBe(factory);
        expect(b.getConnectorProvider('iso_provider')).toBeUndefined();
        expect(a.providerAppliesCredentialHandle('iso_provider')).toBe(true);
        expect(b.providerAppliesCredentialHandle('iso_provider')).toBe(false);

        // Re-registering without the flag withdraws it (ADR-0143 D4).
        a.registerConnectorProvider('iso_provider', factory);
        expect(a.providerAppliesCredentialHandle('iso_provider')).toBe(false);
        a.registerConnectorProvider('iso_provider', factory, { credentialHandle: true });
        a.unregisterConnectorProvider('iso_provider');
        expect(a.getRegisteredConnectorProviders()).toEqual([]);
        expect(a.providerAppliesCredentialHandle('iso_provider')).toBe(false);
    });
});

describe('#38905 item 5 — each engine owns its suspensions', () => {
    /** start → hold (pauses) → end. */
    const pausingFlow = (name: string) => ({
        name,
        label: `Label ${name}`,
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'hold', type: 'iso_hold', label: 'Hold' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'hold' },
            { id: 'e2', source: 'hold', target: 'end' },
        ],
    });

    /** An engine with the pausing node type and the pausing flow, over `store` when given. */
    function pausingEngine(logger = createTestLogger(), store?: InMemorySuspendedRunStore) {
        const engine = new AutomationEngine(logger, store);
        engine.registerNodeExecutor({
            type: 'iso_hold',
            descriptor: openPauser('iso_hold'),
            async execute() { return { success: true, suspend: true, correlation: 'iso' }; },
        } as unknown as NodeExecutor);
        engine.registerFlow('iso_pause', pausingFlow('iso_pause'));
        return engine;
    }

    /** A store without `claimSuspension`: the advance claim degrades to in-process. */
    function storeWithoutClaim() {
        const store = new InMemorySuspendedRunStore();
        (store as { claimSuspension?: unknown }).claimSuspension = undefined;
        return store;
    }

    it('a run parked on one engine is parked on that engine only', async () => {
        const a = pausingEngine();
        const b = pausingEngine();
        const paused = await a.execute('iso_pause');
        expect(paused.status).toBe('paused');
        const runId = paused.runId!;

        expect(a.listSuspendedRuns().map((run) => run.runId)).toEqual([runId]);
        expect(b.listSuspendedRuns()).toEqual([]);
        expect(await a.hasSuspendedRun(runId)).toBe(true);
        expect(await b.hasSuspendedRun(runId)).toBe(false);
        expect((await b.resume(runId)).code).toBe('RUN_NOT_FOUND');

        expect((await a.resume(runId)).success).toBe(true);
        expect(a.listSuspendedRuns()).toEqual([]);
    });

    it('the store each engine is constructed with, or later attached, is that engine\'s alone', async () => {
        const storeA = new InMemorySuspendedRunStore();
        const storeB = new InMemorySuspendedRunStore();
        const a = pausingEngine(createTestLogger(), storeA);
        const b = pausingEngine();
        b.setSuspendedRunStore(storeB);

        const onA = (await a.execute('iso_pause')).runId!;
        const onB = (await b.execute('iso_pause')).runId!;

        expect((await storeA.list()).map((run) => run.runId)).toEqual([onA]);
        expect((await storeB.list()).map((run) => run.runId)).toEqual([onB]);
        // Read back through each engine's own durable listing, which reads its own store.
        expect((await a.listSuspendedRunsDurable()).map((run) => run.runId)).toEqual([onA]);
        expect((await b.listSuspendedRunsDurable()).map((run) => run.runId)).toEqual([onB]);
    });

    it('each engine says once that its advance claim is in-process only', async () => {
        const warnsOf = (logger: { warn: ReturnType<typeof vi.fn> }) =>
            logger.warn.mock.calls.filter((call) => String(call[0]).includes('no cross-replica advance guarantee')).length;
        const loggerA = { ...createTestLogger(), warn: vi.fn() };
        const loggerB = { ...createTestLogger(), warn: vi.fn() };
        const a = pausingEngine(loggerA, storeWithoutClaim());
        const b = pausingEngine(loggerB, storeWithoutClaim());

        for (let i = 0; i < 2; i++) {
            const runId = (await a.execute('iso_pause')).runId!;
            expect((await a.resume(runId)).success).toBe(true);
        }
        expect(warnsOf(loggerA), 'said once on the first engine, not once per resume').toBe(1);
        expect(warnsOf(loggerB), 'nothing said yet on the second engine').toBe(0);

        const runId = (await b.execute('iso_pause')).runId!;
        expect((await b.resume(runId)).success).toBe(true);
        expect(warnsOf(loggerB), 'the second engine says it for itself').toBe(1);
        expect(warnsOf(loggerA)).toBe(1);
    });

    // [#40550] The journal and the stranded parents are two modules the
    // suspension module hosts, each built per engine.
    it('a suspension one engine consumed and stranded, and the parent its child stranded, are that engine\'s alone', async () => {
        const strandingEngine = () => {
            const engine = pausingEngine();
            registerSubflowNode(engine, { logger: createTestLogger(), getService: () => undefined } as never);
            engine.registerNodeExecutor({
                type: 'iso_fault',
                async execute() { throw new Error('iso downstream fault'); },
            } as unknown as NodeExecutor);
            engine.registerFlow('iso_parent', {
                name: 'iso_parent',
                label: 'Label iso_parent',
                type: 'autolaunched' as const,
                nodes: [
                    { id: 'start', type: 'start' as const, label: 'Start' },
                    { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'iso_pause' } },
                    { id: 'fault', type: 'iso_fault', label: 'Fault' },
                    { id: 'end', type: 'end' as const, label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'sub' },
                    { id: 'e2', source: 'sub', target: 'fault' },
                    { id: 'e3', source: 'fault', target: 'end' },
                ],
            });
            return engine;
        };
        const a = strandingEngine();
        const b = strandingEngine();
        const parentRunId = (await a.execute('iso_parent')).runId!;
        const childRunId = a.listSuspendedRuns().find((run) => run.flowName === 'iso_pause')!.runId;
        expect((await a.resume(childRunId)).success, 'the child completes; its parent fails downstream').toBe(true);

        expect(b.takeSubflowParentStrand(childRunId), 'the second engine bubbled nothing').toBeUndefined();
        expect(a.takeSubflowParentStrand(childRunId)).toMatchObject({ runId: parentRunId, repairable: true });
        expect(await b.inspectConsumedSuspension(parentRunId)).toMatchObject({ repairable: false });
        expect(await a.inspectConsumedSuspension(parentRunId)).toMatchObject({ repairable: true });

        expect(await a.restoreConsumedSuspension(parentRunId)).toMatchObject({ restored: true, runId: parentRunId });
        expect(a.listSuspendedRuns().map((run) => run.runId)).toEqual([parentRunId]);
        expect(b.listSuspendedRuns()).toEqual([]);
    });
});

// [#38905 item 6] The logger and the late-set readers moved off the engine's
// own fields into one `EngineCollaborators` holder each engine builds, and the
// evaluation members into `FlowEvaluation` over it. Each case reads through the
// engine's public doors only: a reader set on one engine reaches that engine's
// runs, after its modules were built, and never another engine's.
describe('#38905 item 6 — each engine evaluates over its own collaborators', () => {
    /** start → probe (records the context it runs with) → end, run as the user. */
    const probeFlow = (name: string) => ({
        name,
        label: `Label ${name}`,
        type: 'autolaunched' as const,
        runAs: 'user' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'probe', type: 'iso_probe', label: 'Probe' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'probe' },
            { id: 'e2', source: 'probe', target: 'end' },
        ],
    });

    /** An engine with the probe node type and the probe flow, and the contexts the probe saw. */
    function probingEngine() {
        const seen: AutomationContext[] = [];
        const engine = new AutomationEngine(createTestLogger());
        engine.registerNodeExecutor({
            type: 'iso_probe',
            async execute(_node: unknown, _variables: unknown, context: AutomationContext) {
                seen.push(context);
                return { success: true };
            },
        } as unknown as NodeExecutor);
        engine.registerFlow('iso_probe_flow', probeFlow('iso_probe_flow'));
        return { engine, seen };
    }

    it('a grants and a currency resolver set on one engine reach that engine\'s runs only', async () => {
        const a = probingEngine();
        const b = probingEngine();
        // Set after construction: the run module reads the holder at call time.
        a.engine.setUserGrantsResolver(async () => ({ positions: ['pos_a'], permissions: ['set_a'] }));
        a.engine.setTenantCurrencyResolver(() => 'EUR');

        expect((await a.engine.execute('iso_probe_flow', { userId: 'u1', tenantId: 't1' })).success).toBe(true);
        expect((await b.engine.execute('iso_probe_flow', { userId: 'u1', tenantId: 't1' })).success).toBe(true);

        expect(a.seen).toHaveLength(1);
        expect(a.seen[0].positions).toEqual(['pos_a']);
        expect(a.seen[0].permissions).toContain('set_a');
        expect(a.seen[0].currency).toBe('EUR');
        expect(b.seen).toHaveLength(1);
        expect(b.seen[0].positions, 'no resolver on the second engine: nothing resolved').toBeUndefined();
        expect(b.seen[0].currency).toBeUndefined();
    });

    it('a function resolver and an organization-locale resolver answer on their own engine only, and detach', async () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const handler = async () => 'ok';
        a.setFunctionResolver((name) => (name === 'iso_fn' ? handler : undefined));
        a.setOrganizationLocaleResolver(async () => 'fr-FR');

        expect(a.resolveFunction('iso_fn')?.handler).toBe(handler);
        expect(b.resolveFunction('iso_fn')).toBeUndefined();
        // The extensions module reads the same holder the setter wrote.
        expect(await a.organizationLocale({ tenantId: 't1' } as AutomationContext)).toBe('fr-FR');
        expect(await b.organizationLocale({ tenantId: 't1' } as AutomationContext)).toBeUndefined();

        a.setFunctionResolver(null);
        a.setOrganizationLocaleResolver(null);
        expect(a.resolveFunction('iso_fn')).toBeUndefined();
        expect(await a.organizationLocale({ tenantId: 't1' } as AutomationContext)).toBeUndefined();
    });

    it('an i18n reader set on one engine translates that engine\'s text slots only', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const key = 'flows.iso_flow.refusals.end.message';
        a.setI18nServiceSource(() => ({
            t: (k: string) => (k === key ? 'Traduit' : k),
            getLocales: () => ['fr-FR'],
        }));
        const slot = { key, authored: 'Authored', subject: 'iso slot', shownAs: 'the refusal' };
        const context = { locale: 'fr-FR' } as AutomationContext;

        expect(a.renderFlowTextSlot(slot, new Map(), context)).toBe('Traduit');
        expect(b.renderFlowTextSlot(slot, new Map(), context)).toBe('Authored');
    });

    it('a run\'s condition is still evaluated through the engine\'s own member', async () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('iso_guarded', {
            name: 'iso_guarded',
            label: 'Guarded',
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { condition: 'go == true' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
            variables: [{ name: 'go', type: 'boolean', isInput: true }],
        } as never);
        const spy = vi.spyOn(engine, 'evaluateCondition');

        await engine.execute('iso_guarded', { params: { go: true } });
        expect(spy).toHaveBeenCalled();
    });
});

// [#38905 item 7] The activation ledger's projection and store, the
// package-less binds, the scheduled-work policy's record and the arming gate's
// five decline records moved off the engine's own fields into
// `EnablementModule`. Each engine builds its own module, so a flip, a policy
// refusal or a decline on one engine is that engine's alone; the slot module
// moves the records through the module's `rekeyFlow`, and a withdrawal drops
// them through its `forgetFlow`.
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

describe('#38905 item 7 — each engine owns its enablement and activation ledger', () => {
    const PRIOR = process.env[SCHEDULED_WORK_ENV];
    afterEach(() => {
        if (PRIOR === undefined) delete process.env[SCHEDULED_WORK_ENV];
        else process.env[SCHEDULED_WORK_ENV] = PRIOR;
    });

    /** start → end, shipped by a code package, on a record-change trigger when `triggered`. */
    const packaged = (name: string, triggered = false, extra: Record<string, unknown> = {}) => ({
        name,
        label: name,
        type: 'autolaunched' as const,
        _packageId: 'crm',
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start', config: triggered ? { objectName: 'lead', triggerType: 'record-after-create' } : {} },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
        ...extra,
    });

    /** A packaged record-triggered caller: start → subflow(child) → end. */
    const packagedCaller = (name: string, child: string) => ({
        name,
        label: name,
        type: 'autolaunched' as const,
        _packageId: 'crm',
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start', config: { objectName: 'lead', triggerType: 'record-after-create' } },
            { id: 'call', type: 'subflow', label: 'Call', config: { flowName: child } },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'call' },
            { id: 'e2', source: 'call', target: 'end' },
        ],
    });

    /** A schedule flow, refused by the scheduled-work policy while the switch is off. */
    const scheduled = (name: string) => ({
        name,
        label: name,
        type: 'schedule' as const,
        status: 'active',
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start', config: { schedule: { type: 'cron', expression: '0 8 * * *' }, organization: 'org_a' } },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    /** An engine over its own in-memory ledger, the loader's set from the pull, and the two triggers. */
    function ledgerEngine() {
        const engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
        const store = new InMemoryFlowActivationStore();
        engine.setFlowActivationStore(store);
        registerSubflowNode(engine, { logger: createTestLogger(), getService: () => undefined } as never);
        const recordChange = recordingTrigger('record_change');
        const schedule = recordingTrigger('schedule');
        engine.registerTrigger(recordChange.trigger);
        engine.registerTrigger(schedule.trigger);
        return { engine, store, recordChange, schedule };
    }

    const stateOf = (engine: AutomationEngine, name: string) =>
        engine.getFlowRuntimeStates().find((s) => s.name === name);

    /** The engine's enablement module, read for the records no public door lists. */
    const enablementOf = (engine: AutomationEngine) =>
        (engine as unknown as { enablement: { policyDisabledReason(n: string): string | undefined } }).enablement;

    it('a flip on one engine writes that engine\'s ledger and switches that engine\'s flow only', async () => {
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const a = ledgerEngine();
        const b = ledgerEngine();
        a.engine.registerFlow('iso_led', packaged('iso_led', true));
        b.engine.registerFlow('iso_led', packaged('iso_led', true));

        await a.engine.toggleFlow('iso_led', false);

        expect(await a.store.list()).toEqual([expect.objectContaining({ name: 'iso_led', active: false })]);
        expect(await b.store.list(), 'nothing written to the second engine\'s ledger').toEqual([]);
        expect(stateOf(a.engine, 'iso_led')).toMatchObject({ enabled: false, bound: false });
        expect(stateOf(b.engine, 'iso_led')).toMatchObject({ enabled: true, bound: true });
        expect((await a.engine.execute('iso_led')).code).toBe('FLOW_DISABLED');
        expect((await b.engine.execute('iso_led')).success).toBe(true);

        // A third engine over the first engine's durable rows reads them at boot;
        // the second engine, hydrating its own empty ledger, disarms nothing.
        const c = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
        c.setFlowActivationStore(a.store);
        c.registerFlow('iso_led', packaged('iso_led'));
        expect(await c.hydrateFlowActivations()).toEqual(['iso_led']);
        expect(await b.engine.hydrateFlowActivations()).toEqual([]);
        expect((await b.engine.execute('iso_led')).success).toBe(true);
    });

    it('a policy refusal recorded on one engine is not cleared by another engine arming the same name', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const a = ledgerEngine();
        a.engine.registerFlow('iso_digest', scheduled('iso_digest'));
        expect(stateOf(a.engine, 'iso_digest')?.unboundCause).toBe('deployment_policy');

        process.env[SCHEDULED_WORK_ENV] = 'true';
        const b = ledgerEngine();
        b.engine.registerFlow('iso_digest', scheduled('iso_digest'));
        // The second engine arms it, which clears ITS record of a refusal.
        expect(b.schedule.started.map((s) => s.flowName)).toEqual(['iso_digest']);
        expect(stateOf(b.engine, 'iso_digest')).toMatchObject({ bound: true });
        expect(enablementOf(b.engine).policyDisabledReason('iso_digest')).toBeUndefined();

        // The first engine's record still says what happened there.
        expect(stateOf(a.engine, 'iso_digest')?.unboundCause).toBe('deployment_policy');
        expect(enablementOf(a.engine).policyDisabledReason('iso_digest')).toBe(SCHEDULED_WORK_DISABLED_REASON);
    });

    it('a decline onto a disabled subflow on one engine is that engine\'s alone, and re-judged there', () => {
        process.env[SCHEDULED_WORK_ENV] = 'true';
        const a = ledgerEngine();
        const b = ledgerEngine();
        a.engine.registerFlow('iso_child', packaged('iso_child', false, { status: 'obsolete' }));
        b.engine.registerFlow('iso_child', packaged('iso_child'));
        a.engine.registerFlow('iso_caller', packagedCaller('iso_caller', 'iso_child'));
        b.engine.registerFlow('iso_caller', packagedCaller('iso_caller', 'iso_child'));

        expect(stateOf(a.engine, 'iso_caller')).toMatchObject({ enabled: true, bound: false, unboundCause: 'disabled_subflow' });
        expect(stateOf(b.engine, 'iso_caller')).toMatchObject({ enabled: true, bound: true });
        expect(stateOf(b.engine, 'iso_caller')?.unboundCause).toBeUndefined();

        // Republished active on the first engine: its callers are re-judged
        // there, and the decline record goes.
        a.engine.registerFlow('iso_child', packaged('iso_child'));
        expect(stateOf(a.engine, 'iso_caller')).toMatchObject({ enabled: true, bound: true });
        expect(stateOf(a.engine, 'iso_caller')?.unboundCause).toBeUndefined();
    });

    it('a withdrawal drops the flow\'s records through the enablement module', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const { engine } = ledgerEngine();
        engine.registerFlow('iso_digest', scheduled('iso_digest'));
        const enablement = enablementOf(engine) as unknown as { forgetFlow(n: string): void; policyDisabledReason(n: string): string | undefined };
        expect(enablement.policyDisabledReason('iso_digest')).toBe(SCHEDULED_WORK_DISABLED_REASON);
        const forget = vi.spyOn(enablement, 'forgetFlow');

        engine.withdrawFlow('iso_digest');

        expect(forget).toHaveBeenCalledWith('iso_digest');
        expect(enablement.policyDisabledReason('iso_digest')).toBeUndefined();
    });

    it('a slot change moves the flow\'s records through the enablement module', () => {
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const { engine } = ledgerEngine();
        engine.registerFlow('iso_digest', scheduled('iso_digest'));
        const enablement = enablementOf(engine) as unknown as { rekeyFlow(f: string, t: string): void; policyDisabledReason(n: string): string | undefined };
        const rekey = vi.spyOn(enablement, 'rekeyFlow');

        // The slot module's move, as a second package's slot makes it.
        slotsOf(engine)
            .moveFlowRecords([{ from: 'iso_digest', to: 'com.acme.alpha/iso_digest' }]);

        expect(rekey).toHaveBeenCalledWith('iso_digest', 'com.acme.alpha/iso_digest');
        expect(enablement.policyDisabledReason('iso_digest')).toBeUndefined();
        expect(enablement.policyDisabledReason('com.acme.alpha/iso_digest')).toBe(SCHEDULED_WORK_DISABLED_REASON);
    });
});

// [#38905 item 6, carried] Suspension and Extensions reach `evaluateCondition`
// back through the engine, so an instance spy on the engine's member still
// observes the calls they make: the screen's `visibleWhen` on resume
// (`ResumeAdmissionModule#refuseInvalidScreenInput`) and the record-update preview's
// start condition (`ExtensionsModule#listRecordUpdateStarts`).
describe('#38905 item 6 — the modules reach evaluateCondition through the engine', () => {
    it('a screen field\'s visibleWhen on resume is evaluated through the engine\'s own member', async () => {
        const engine = new AutomationEngine(createTestLogger());
        registerScreenNodes(engine, { logger: { info() {}, warn() {}, error() {} } } as never);
        engine.registerFlow('iso_screen', {
            name: 'iso_screen', label: 'Screen', type: 'screen',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                {
                    id: 'ask', type: 'screen', label: 'Ask', config: {
                        fields: [
                            { name: 'wants', label: 'Wants', type: 'boolean' },
                            { name: 'why', label: 'Why', type: 'text', required: true, visibleWhen: 'wants == true' },
                        ],
                    },
                },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'end' }],
        } as never);
        const paused = await engine.execute('iso_screen');
        expect(paused.status).toBe('paused');
        const spy = vi.spyOn(engine, 'evaluateCondition');

        // Hidden (wants is false), so the required `why` is not enforced.
        const done = await engine.resume(paused.runId!, { variables: { wants: false } });
        expect(done.success).toBe(true);
        expect(spy).toHaveBeenCalledWith('wants == true', expect.any(Map), expect.objectContaining({ flowName: 'iso_screen' }));
    });

    it('the record-update preview\'s start condition is evaluated through the engine\'s own member', () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerTrigger(recordingTrigger('record_change').trigger);
        engine.registerFlow('iso_preview', recordChangeFlow('iso_preview', { condition: 'true' }));
        const spy = vi.spyOn(engine, 'evaluateCondition');

        const starts = engine.listRecordUpdateStarts({ object: 'task', record: { id: 'r1' }, previous: { id: 'r1' } } as never);
        expect(starts.map((s) => s.name)).toEqual(['iso_preview']);
        expect(spy).toHaveBeenCalled();
    });
});

// [#38905 item 8] The flows an engine holds and what each registration records
// beside them (version history, refusal records, each body's content identity)
// are its flow catalogue's: built per engine, so two engines never share one.
// The catalogue removes a withdrawn flow's slot through the slot module, the
// slot module moves the catalogue's records through `rekeyFlow`, and a resume
// stamps a recovered body's identity through `stampChecksum`.
describe('#38905 item 8 — each engine owns its flow catalogue', () => {
    /** start → end, versioned `version`. */
    const plain = (name: string, version = 1) => ({
        name,
        label: name,
        version,
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    type CatalogView = {
        rekeyFlow(from: string, to: string): void;
        stampChecksum(flow: unknown, checksum: string): void;
        readFlows(): ReadonlyMap<string, unknown>;
        readFlowVersionHistory(): ReadonlyMap<string, ReadonlyArray<unknown>>;
    };
    /** The engine's flow catalogue, read for the records no public door lists. */
    const catalogOf = (engine: AutomationEngine) => (engine as unknown as { catalog: CatalogView }).catalog;

    it('a registration on one engine is held, versioned and refused by that engine only', async () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerFlow('iso_cat', plain('iso_cat', 1));
        a.registerFlow('iso_cat', plain('iso_cat', 2));

        expect(await a.listFlows()).toEqual(['iso_cat']);
        expect(await b.listFlows(), 'nothing held by the second engine').toEqual([]);
        expect(await b.getFlow('iso_cat')).toBeNull();
        expect(a.getFlowVersionHistory('iso_cat').map((v) => v.version)).toEqual([1, 2]);
        expect(b.getFlowVersionHistory('iso_cat')).toEqual([]);

        // A refusal recorded on the second engine is its record alone.
        b.recordFlowRefusal('iso_cat', Object.assign(new Error('refused here'), { code: 'X_REFUSED' }));
        expect(b.getFlowRegistration('iso_cat')).toMatchObject({ state: 'refused', reason: { code: 'X_REFUSED' } });
        expect(a.getFlowRegistration('iso_cat')).toEqual({ state: 'registered' });
    });

    it('a body\'s content identity is recorded by the engine that registered it', async () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerFlow('iso_sum', plain('iso_sum'));
        const held = await a.getFlow('iso_sum');

        expect(a.getFlowBodyChecksum(held)).toEqual(expect.any(String));
        expect(b.getFlowBodyChecksum(held), 'the second engine never registered that body').toBeUndefined();
    });

    it('a withdrawal drops the catalogue\'s records and removes the slot through the slot module', async () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('iso_cat', plain('iso_cat'));
        const withdrawSlot = vi.spyOn(slotsOf(engine), 'withdrawSlot');

        engine.withdrawFlow('iso_cat');

        expect(withdrawSlot).toHaveBeenCalledWith('iso_cat');
        expect(await engine.getFlow('iso_cat')).toBeNull();
        expect(engine.getFlowVersionHistory('iso_cat')).toEqual([]);
        expect(engine.getFlowSlots('iso_cat'), 'the slot went with its flow').toEqual([]);
    });

    it('a slot change moves the catalogue\'s records through its rekeyFlow', () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('iso_cat', plain('iso_cat'));
        const catalog = catalogOf(engine);
        const rekey = vi.spyOn(catalog, 'rekeyFlow');

        // The slot module's move, as a second package's slot makes it.
        slotsOf(engine)
            .moveFlowRecords([{ from: 'iso_cat', to: 'com.acme.alpha/iso_cat' }]);

        expect(rekey).toHaveBeenCalledWith('iso_cat', 'com.acme.alpha/iso_cat');
        expect(catalog.readFlows().has('iso_cat')).toBe(false);
        expect(catalog.readFlows().has('com.acme.alpha/iso_cat')).toBe(true);
        expect(catalog.readFlowVersionHistory().get('com.acme.alpha/iso_cat')).toHaveLength(1);
    });

    it('a body a resume recovers is stamped through the catalogue and read back as its identity', async () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.setFlowHistorySource(async (name) => plain(name, 7));
        const stamp = vi.spyOn(catalogOf(engine), 'stampChecksum');

        const recovered = await (engine as unknown as {
            suspension: { recoverStoredFlow(name: string, checksum: string): Promise<unknown> };
        }).suspension.recoverStoredFlow('iso_old', 'sum_pinned');

        expect(recovered).toMatchObject({ name: 'iso_old', version: 7 });
        expect(stamp).toHaveBeenCalledWith(recovered, 'sum_pinned');
        expect(engine.getFlowBodyChecksum(recovered)).toBe('sum_pinned');
        expect(new AutomationEngine(createTestLogger()).getFlowBodyChecksum(recovered)).toBeUndefined();
    });
});

// [#38905 item 9] The `(package, name)` slot table and the records beside it
// (the shared-slot declines said, where each moved key went, the name
// resolvers and the boot's holder seal) are the slot module's: built per
// engine, so two engines never share one. The engine holds no slot state of
// its own, and no host its members are read through.
type SlotsView = {
    moveFlowRecords(moved: Array<{ from: string; to: string }>): void;
    withdrawSlot(key: string): void;
    flowKeyNow(key: string): string;
    warnSharedSlotOnce(key: string): boolean;
    forgetSharedSlot(key: string): void;
    readFlowNameResolver(): unknown;
};
/** The engine's flow slot module, read for the records no public door lists. */
function slotsOf(engine: AutomationEngine): SlotsView {
    return (engine as unknown as { slots: SlotsView }).slots;
}

describe('#38905 item 9 — each engine owns its flow slots', () => {
    const plain = (name: string) => ({
        name,
        label: name,
        version: 1,
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    it('two engines never share a slot table', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerFlow('iso_slot', plain('iso_slot'));

        expect(a.getFlowSlots('iso_slot')).toEqual([{ packageId: null, name: 'iso_slot' }]);
        expect(a.flowSlotKey(null, 'iso_slot')).toBe('iso_slot');
        expect(b.getFlowSlots('iso_slot'), 'the second engine registered nothing').toEqual([]);
        expect(b.flowSlotKey(null, 'iso_slot')).toBeUndefined();
    });

    it('where a moved key went is the moving engine\'s alone', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        a.registerFlow('iso_slot', plain('iso_slot'));
        b.registerFlow('iso_slot', plain('iso_slot'));

        slotsOf(a).moveFlowRecords([{ from: 'iso_slot', to: 'com.acme.alpha/iso_slot' }]);

        expect(slotsOf(a).flowKeyNow('iso_slot')).toBe('com.acme.alpha/iso_slot');
        expect(slotsOf(b).flowKeyNow('iso_slot'), 'the second engine moved nothing').toBe('iso_slot');
    });

    it('a shared-slot decline is said once per engine, and said again once forgotten', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());

        expect(slotsOf(a).warnSharedSlotOnce('com.acme.alpha/iso_slot')).toBe(true);
        expect(slotsOf(a).warnSharedSlotOnce('com.acme.alpha/iso_slot')).toBe(false);
        expect(slotsOf(b).warnSharedSlotOnce('com.acme.alpha/iso_slot'), 'the second engine said nothing').toBe(true);
        slotsOf(a).forgetSharedSlot('com.acme.alpha/iso_slot');
        expect(slotsOf(a).warnSharedSlotOnce('com.acme.alpha/iso_slot')).toBe(true);
    });

    it('a name resolver attached to one engine is not read by another', () => {
        const a = new AutomationEngine(createTestLogger());
        const b = new AutomationEngine(createTestLogger());
        const resolver = () => undefined;

        a.setFlowNameResolver(resolver as never);

        expect(slotsOf(a).readFlowNameResolver()).toBe(resolver);
        expect(slotsOf(b).readFlowNameResolver()).toBeUndefined();
    });

    it('a withdrawal removes the slot through the slot module', () => {
        const engine = new AutomationEngine(createTestLogger());
        engine.registerFlow('iso_slot', plain('iso_slot'));
        const withdrawSlot = vi.spyOn(slotsOf(engine), 'withdrawSlot');

        engine.withdrawFlow('iso_slot');

        expect(withdrawSlot).toHaveBeenCalledWith('iso_slot');
        expect(engine.getFlowSlots('iso_slot')).toEqual([]);
    });
});
