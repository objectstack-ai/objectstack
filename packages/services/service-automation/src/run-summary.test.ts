// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #4354 — per-run summaries. The premise: a scheduled flow that selects records
// and acts on none is INDISTINGUISHABLE from one with nothing to do. Both report
// success, both write nothing, both stay silent. These tests pin the three
// surfaces that separate them — a structured log line, a value on the run
// result, and queryable columns on `sys_automation_run` — and the counters they
// all read.

import { describe, it, expect } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/objectql';
import { AutomationEngine } from './engine.js';
import type { StepLogEntry, NodeExecutor, RunRecord, RunSummaryLogLevel } from './engine.js';
import {
    summarizeRun,
    formatRunSummaryLine,
    MAX_NODE_SUMMARY_WARNINGS,
    MAX_NODE_SUMMARY_WARNING_LENGTH,
    NODE_SUMMARY_WARNING_CUT_MARKER,
} from './run-summary.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore } from './suspended-run-store.js';
import { registerCrudNodes } from './builtin/crud-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';
import { registerNotifyNode } from './builtin/notify-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerHttpNodes } from './builtin/http-nodes.js';
import { registerConnectorNodes } from './builtin/connector-nodes.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { FlowRunSummary } from '@objectstack/spec/automation';
import { stubbedFetchEgress } from './builtin/stubbed-fetch-egress.testkit.js';

/**
 * `resumeAuthority: 'any'` is required of a pausing fixture since #5561: these
 * tests continue their pause through the public `resume` door, which a node type
 * now opts into rather than inherits. Nothing here is about the resume gate
 * (`resume-authority-gate.test.ts` owns that), so the fixture states the posture
 * it relies on — the same declaration the pausing built-ins carry.
 */
const HOLD_DESCRIPTOR = defineActionDescriptor({
    type: 'hold', version: '1.0.0', name: 'Hold',
    supportsPause: true, resumeAuthority: 'any',
});

const AT = '2026-07-31T00:00:00.000Z';

function makeLogger(): any {
    const info: Array<{ msg: string; meta?: any }> = [];
    const debug: Array<{ msg: string; meta?: any }> = [];
    const l: any = {
        info(msg: string, meta?: any) { info.push({ msg, meta }); },
        debug(msg: string, meta?: any) { debug.push({ msg, meta }); },
        warn() {},
        error() {},
    };
    l.child = () => l;
    l.lines = info;
    l.debugLines = debug;
    return l;
}

const step = (over: Partial<StepLogEntry> & { nodeId: string }): StepLogEntry => ({
    nodeType: 'noop',
    status: 'success',
    startedAt: AT,
    ...over,
});

// ── The fold ────────────────────────────────────────────────────────────────

describe('summarizeRun', () => {
    it('sums selected / acted across the run', () => {
        const s = summarizeRun([
            step({ nodeId: 'query', nodeType: 'get_record', metrics: { selected: 30 } }),
            step({ nodeId: 'write', nodeType: 'create_record', metrics: { acted: 1 } }),
            step({ nodeId: 'write2', nodeType: 'update_record', metrics: { acted: 4 } }),
        ]);
        expect(s.selected).toBe(30);
        expect(s.acted).toBe(5);
        expect(s.skipped).toBe(0);
    });

    it('folds repeated executions of one node into a single entry', () => {
        // A loop body node that ran 30 times is ONE node entry with runs: 30 —
        // not 30 entries the reader has to add up.
        const steps = Array.from({ length: 30 }, (_, i) =>
            step({ nodeId: 'write', nodeType: 'create_record', metrics: { acted: 1 }, parentNodeId: 'each', iteration: i }),
        );
        const s = summarizeRun(steps);
        expect(s.nodes).toHaveLength(1);
        expect(s.nodes[0]).toMatchObject({ nodeId: 'write', runs: 30, acted: 30, status: 'success' });
        expect(s.acted).toBe(30);
    });

    it('omits selected / acted for a node that reports no metrics', () => {
        // Absent means "this kind of node touches no records" — different from
        // `0`, which means "it looked and found none".
        const s = summarizeRun([step({ nodeId: 'gate', nodeType: 'decision' })]);
        expect(s.nodes[0].selected).toBeUndefined();
        expect(s.nodes[0].acted).toBeUndefined();
    });

    it('counts gate skips per gate, most-skipped first, and excludes them from runs', () => {
        const steps: StepLogEntry[] = [];
        for (let i = 0; i < 3; i++) {
            steps.push(step({
                nodeId: 'nudge', nodeType: 'notify', status: 'skipped',
                skippedBy: { nodeId: 'gate', edgeId: 'b1', label: 'Go' },
            }));
        }
        steps.push(step({
            nodeId: 'other', nodeType: 'notify', status: 'skipped',
            skippedBy: { nodeId: 'gate2', edgeId: 'b2' },
        }));

        const s = summarizeRun(steps);
        expect(s.skipped).toBe(4);
        expect(s.gates).toEqual([
            { nodeId: 'gate', targetNodeId: 'nudge', edgeId: 'b1', label: 'Go', skipped: 3 },
            { nodeId: 'gate2', targetNodeId: 'other', edgeId: 'b2', skipped: 1 },
        ]);
        // A node that only ever got skipped never RAN.
        expect(s.nodes.find((n) => n.nodeId === 'nudge')).toMatchObject({ runs: 0, skipped: 3, status: 'skipped' });
    });

    it('reports a node as failed when any of its executions failed', () => {
        const s = summarizeRun([
            step({ nodeId: 'call', nodeType: 'http' }),
            step({ nodeId: 'call', nodeType: 'http', status: 'failure' }),
            step({ nodeId: 'call', nodeType: 'http' }),
        ]);
        expect(s.nodes[0]).toMatchObject({ nodeId: 'call', runs: 3, failures: 1, status: 'failure' });
    });

    it('keeps the counts of a node that failed part way through writing', () => {
        const s = summarizeRun([
            step({ nodeId: 'w', nodeType: 'update_record', status: 'failure', metrics: { acted: 7 } }),
        ]);
        expect(s.acted).toBe(7);
    });
});

describe('summarizeRun carries each node\'s step warnings onto its row', () => {
    const refused = "notify delivered nothing: every delivery it attempted failed. channel 'push': not registered.";

    it('folds a node\'s warnings across its executions: distinct texts, first-seen order', () => {
        const s = summarizeRun([
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: [refused], metrics: { selected: 1, acted: 0 } }),
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: ['second', refused], metrics: { selected: 1, acted: 0 } }),
            step({ nodeId: 'nudge', nodeType: 'notify', metrics: { selected: 1, acted: 1 } }),
        ]);
        expect(s.nodes[0]).toMatchObject({ nodeId: 'nudge', runs: 3, status: 'success', warnings: [refused, 'second'] });
    });

    it('keeps warnings on the node that raised them and leaves every other row without the member', () => {
        const s = summarizeRun([
            step({ nodeId: 'write', nodeType: 'update_record', warnings: ['dropped'], metrics: { acted: 1 } }),
            step({ nodeId: 'gate', nodeType: 'decision' }),
            step({ nodeId: 'nudge', nodeType: 'notify', status: 'skipped', skippedBy: { nodeId: 'gate' } }),
        ]);
        expect(s.nodes.find((n) => n.nodeId === 'write')!.warnings).toEqual(['dropped']);
        expect('warnings' in s.nodes.find((n) => n.nodeId === 'gate')!).toBe(false);
        expect('warnings' in s.nodes.find((n) => n.nodeId === 'nudge')!).toBe(false);
    });

    it('carries a failed execution\'s warnings too', () => {
        const s = summarizeRun([step({ nodeId: 'w', nodeType: 'update_record', status: 'failure', warnings: ['partial'] })]);
        expect(s.nodes[0]).toMatchObject({ status: 'failure', warnings: ['partial'] });
    });

    it('bounds the list per node and says how many distinct texts it left out', () => {
        const steps = Array.from({ length: MAX_NODE_SUMMARY_WARNINGS + 3 }, (_, i) =>
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: [`failed (${i + 1})`], parentNodeId: 'each', iteration: i }),
        );
        const warnings = summarizeRun(steps).nodes[0].warnings!;
        expect(warnings).toHaveLength(MAX_NODE_SUMMARY_WARNINGS + 1);
        expect(warnings.slice(0, MAX_NODE_SUMMARY_WARNINGS)).toEqual(
            Array.from({ length: MAX_NODE_SUMMARY_WARNINGS }, (_, i) => `failed (${i + 1})`),
        );
        expect(warnings[MAX_NODE_SUMMARY_WARNINGS]).toMatch(/^3 more distinct warnings/);
    });

    it('a list exactly at the bound is published whole, with no overflow entry', () => {
        const steps = Array.from({ length: MAX_NODE_SUMMARY_WARNINGS }, (_, i) =>
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: [`w${i}`] }),
        );
        expect(summarizeRun(steps).nodes[0].warnings).toEqual(Array.from({ length: MAX_NODE_SUMMARY_WARNINGS }, (_, i) => `w${i}`));
    });
});

describe('summarizeRun bounds each warning text on a node\'s row', () => {
    const rowOf = (warnings: string[]) =>
        summarizeRun([step({ nodeId: 'nudge', nodeType: 'notify', warnings })]).nodes[0].warnings!;

    it('cuts a text past the bound to exactly the bound, ending with the cut marker', () => {
        const long = `channel 'email': ${'x'.repeat(MAX_NODE_SUMMARY_WARNING_LENGTH * 4)}`;
        const [cut] = rowOf([long]);
        expect(cut).toHaveLength(MAX_NODE_SUMMARY_WARNING_LENGTH);
        expect(cut.endsWith(NODE_SUMMARY_WARNING_CUT_MARKER)).toBe(true);
        expect(long.startsWith(cut.slice(0, -NODE_SUMMARY_WARNING_CUT_MARKER.length))).toBe(true);
    });

    it('a text exactly at the bound is published whole, with no marker', () => {
        const atBound = 'y'.repeat(MAX_NODE_SUMMARY_WARNING_LENGTH);
        expect(rowOf([atBound])).toEqual([atBound]);
    });

    it('two long texts that agree up to the cut fold into one entry', () => {
        const prefix = 'z'.repeat(MAX_NODE_SUMMARY_WARNING_LENGTH);
        const s = summarizeRun([
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: [`${prefix} first tail`] }),
            step({ nodeId: 'nudge', nodeType: 'notify', warnings: [`${prefix} second tail`] }),
        ]);
        expect(s.nodes[0].warnings).toHaveLength(1);
    });

    it('never splits a surrogate pair at the cut', () => {
        const end = MAX_NODE_SUMMARY_WARNING_LENGTH - NODE_SUMMARY_WARNING_CUT_MARKER.length;
        // An astral character whose high surrogate sits on the last kept unit.
        const text = `${'a'.repeat(end - 1)}\u{1F600}${'b'.repeat(50)}`;
        const [cut] = rowOf([text]);
        expect(cut.endsWith(NODE_SUMMARY_WARNING_CUT_MARKER)).toBe(true);
        expect(cut.slice(0, -NODE_SUMMARY_WARNING_CUT_MARKER.length)).toBe('a'.repeat(end - 1));
    });
});

describe('formatRunSummaryLine', () => {
    it('is one greppable line carrying selected / acted and the top gate', () => {
        const line = formatRunSummaryLine(
            { flowName: 'stalled_deal_sweep', runId: 'run_1', status: 'completed', durationMs: 42 },
            summarizeRun([
                step({ nodeId: 'q', nodeType: 'get_record', metrics: { selected: 30 } }),
                ...Array.from({ length: 30 }, () => step({
                    nodeId: 'nudge', nodeType: 'notify', status: 'skipped',
                    skippedBy: { nodeId: 'gate', edgeId: 'b1' },
                })),
            ]),
        );
        expect(line).not.toContain('\n');
        expect(line).toBe(
            '[automation] run flow=stalled_deal_sweep run=run_1 status=completed durationMs=42 ' +
            // `failed=0` rides between `skipped` and the optional tokens
            // (#14456): a summary this fold produced always carries the count,
            // so the always-present prefix stays greppable as one unit.
            'selected=30 acted=0 skipped=30 failed=0 gate=gate->nudge:30',
        );
    });
});

// ── End to end: the shape #4347 shipped ─────────────────────────────────────

/**
 * A sweep in the shape that shipped inert three times over: query rows, loop
 * them, and act only when a gate opens. `shouldRun` decides whether the gate
 * opens, which is the difference between "nothing to do" and "broken" — the
 * two states that used to look identical from outside.
 */
function sweepFlow(name: string) {
    const condition = { dialect: 'cel', source: 'row.shouldRun == true' };
    return {
        name, label: name, type: 'autolaunched', runAs: 'system',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            {
                id: 'query', type: 'get_record', label: 'Query',
                config: { objectName: 'deal', filter: { stalled: true }, limit: 10, outputVariable: 'rows' },
            },
            {
                id: 'each', type: 'loop', label: 'Each',
                config: {
                    collection: { dialect: 'cel', source: 'rows' }, iteratorVariable: 'row',
                    body: {
                        nodes: [
                            { id: 'gate', type: 'decision', label: 'Gate' },
                            { id: 'nudge', type: 'create_record', label: 'Nudge', config: { objectName: 'nudge', fields: { note: 'x' } } },
                        ],
                        edges: [{ id: 'b1', source: 'gate', target: 'nudge', type: 'conditional', condition, label: 'Go' }],
                    },
                },
            },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'query' },
            { id: 'e2', source: 'query', target: 'each' },
            { id: 'e3', source: 'each', target: 'end' },
        ],
    };
}

function sweepEngine(
    rows: Array<Record<string, unknown>>,
    logger = makeLogger(),
    store?: any,
    // #12685: what a per-record idempotency lookup FINDS. Absent keeps the
    // long-standing answer (the first selected row); `null` is the lookup that
    // ran and found nothing, which is a distinct run shape from one that never
    // ran at all. Taught to the existing double on purpose — a second fake data
    // engine in this file would be a new double to pin for no new capability.
    opts?: { findOne?: Record<string, unknown> | null; runSummaryLog?: RunSummaryLogLevel },
) {
    const written: Array<Record<string, unknown>> = [];
    let seq = 0;
    const data: any = {
        async find() { return rows; },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
                          assertEngineFindOnePredicate(object, query);
                          return opts && 'findOne' in opts ? opts.findOne : (rows[0] ?? null); },
        async insert(obj: string, fields: any) { seq += 1; const r = { id: `${obj}_${seq}`, ...fields }; written.push(r); return r; },
        async update() { return 0; },
        async delete() { return 0; },
    };
    const ctx: any = { logger, getService: (n: string) => (n === 'data' ? data : undefined) };
    // [#38905 item 4] The summary level is the run module's, set at construction.
    const engine = new AutomationEngine(logger, store, opts?.runSummaryLog ? { runSummaryLog: opts.runSummaryLog } : undefined);
    registerCrudNodes(engine, ctx);
    registerLogicNodes(engine, ctx);
    registerLoopNode(engine, ctx);
    return { engine, written, logger };
}

describe('flow run summary — a sweep that selects rows and writes none (#4354)', () => {
    it('reports selected 3 / acted 0 and NAMES the gate that closed', async () => {
        const rows = [1, 2, 3].map((i) => ({ id: `d${i}`, shouldRun: false }));
        const { engine, written } = sweepEngine(rows);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);

        // The old world stopped here: success, nothing written, no signal.
        expect(res.success).toBe(true);
        expect(written).toHaveLength(0);

        // The new one keeps going.
        expect(res.summary).toBeDefined();
        expect(res.summary!.selected).toBe(3);
        expect(res.summary!.acted).toBe(0);
        expect(res.summary!.skipped).toBe(3);
        expect(res.summary!.gates).toEqual([
            { nodeId: 'gate', targetNodeId: 'nudge', edgeId: 'b1', label: 'Go', skipped: 3 },
        ]);
        expect(res.summary!.nodes.find((n) => n.nodeId === 'nudge')).toMatchObject({
            runs: 0, skipped: 3, status: 'skipped',
        });
    });

    it('reports selected 3 / acted 3 for the SAME flow once the gate opens', async () => {
        // Same graph, same nodes, same query — only the data differs. If the
        // summary could not tell these two runs apart it would be worthless.
        const rows = [1, 2, 3].map((i) => ({ id: `d${i}`, shouldRun: true }));
        const { engine, written } = sweepEngine(rows);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.success).toBe(true);
        expect(written).toHaveLength(3);
        expect(res.summary).toMatchObject({ selected: 3, acted: 3, skipped: 0, gates: [] });
    });

    it('distinguishes "nothing to do" — selected 0, acted 0, no gate blamed', async () => {
        const { engine } = sweepEngine([]);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.summary).toMatchObject({ selected: 0, acted: 0, skipped: 0, gates: [] });
    });

    it('logs ONE structured line per terminal run', async () => {
        const rows = [1, 2, 3].map((i) => ({ id: `d${i}`, shouldRun: false }));
        const { engine, logger } = sweepEngine(rows);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);
        await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);

        const lines = logger.lines.filter((l: any) => l.msg.startsWith('[automation] run flow='));
        expect(lines).toHaveLength(1);
        expect(lines[0].msg).toContain('selected=3 acted=0 skipped=3');
        expect(lines[0].msg).toContain('gate=gate->nudge:3');
        expect(lines[0].meta).toMatchObject({ flow: 'sweep', selected: 3, acted: 0, skipped: 3 });
    });

    it('runSummaryLog:"off" silences the line but still MEASURES the run', async () => {
        const rows = [{ id: 'd1', shouldRun: false }];
        const logger = makeLogger();
        const { engine } = sweepEngine(rows, logger, undefined, { runSummaryLog: 'off' });
        engine.registerFlow('sweep', sweepFlow('sweep') as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(logger.lines.filter((l: any) => l.msg.startsWith('[automation] run flow='))).toHaveLength(0);
        // Turning the narration down must never turn the measurement off.
        expect(res.summary).toMatchObject({ selected: 1, acted: 0, skipped: 1 });
    });

    it('runSummaryLog:"debug" moves the line to debug, and each engine keeps its own level (#38905 item 4)', async () => {
        const rows = [{ id: 'd1', shouldRun: false }];
        const quiet = makeLogger();
        const { engine: atDebug } = sweepEngine(rows, quiet, undefined, { runSummaryLog: 'debug' });
        const loud = makeLogger();
        const { engine: atInfo } = sweepEngine(rows, loud);
        for (const engine of [atDebug, atInfo]) {
            engine.registerFlow('sweep', sweepFlow('sweep') as never);
            await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        }
        const summaryLines = (lines: Array<{ msg: string }>) => lines.filter((l) => l.msg.startsWith('[automation] run flow='));
        expect([summaryLines(quiet.lines).length, summaryLines(quiet.debugLines).length]).toEqual([0, 1]);
        expect([summaryLines(loud.lines).length, summaryLines(loud.debugLines).length]).toEqual([1, 0]);
    });

    it('records a gate that closes on every one of 40 iterations without inflating runs', async () => {
        // The observability signal must not change execution semantics: 40 skips
        // are 40 non-events, so `runs` for the skipped node stays 0 and the run
        // still completes. (The top-level twin of this — a closed back-edge not
        // counting toward the ADR-0044 re-entry cap — is pinned in engine.test.ts.)
        const rows = Array.from({ length: 40 }, (_, i) => ({ id: `d${i}`, shouldRun: false }));
        const { engine } = sweepEngine(rows);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.success).toBe(true); // not aborted as a runaway loop
        expect(res.summary!.skipped).toBe(40);
        expect(res.summary!.nodes.find((n) => n.nodeId === 'nudge')!.runs).toBe(0);
    });
});

// ── The run-level filter is not the detector (#12685) ───────────────────────

/**
 * The two runs the run-level filter CANNOT tell apart, as one graph pair.
 *
 * `selected > 0 AND acted = 0 AND unmeasured = 0` is documented on
 * `sys_automation_run.acted_count` as the FIRST FILTER for a broken sweep, and
 * this pair is why the description says "filter" and not "signal": an
 * idempotent sweep in its healthy steady state — re-select the same records,
 * gate each one on "was this already handled" — trips it exactly as a dead gate
 * does. Measured downstream through a real app's sweep first (hotcrm's
 * `flow-run-summary.test.ts`); pinned here on the platform's own engine so the
 * shipped sentence has an executable twin in the repo that ships it.
 *
 * ⚠️ Adding "over N consecutive runs" does not separate them, and no test can
 * pin that by running once: the healthy steady state trips the filter on EVERY
 * run for as long as the outstanding work stands, so consecutiveness filters
 * flapping rather than this. What separates them is the per-node fold, which is
 * what {@link skipsAreAccountedFor} reads.
 *
 * Both shapes share a node set, a closed gate and a skip count. They differ in
 * exactly one thing — whether the run performed the read that justifies each
 * skip:
 *  - `healthy`   — the lookup runs FIRST and answers the gate. Every skip has a
 *                  find behind it.
 *  - `dead_gate` — the #4347 shape: the gate sits IN FRONT of the lookup, so
 *                  nothing behind it ever runs and no read justifies a skip.
 */
function idempotentSweepFlow(name: string, shape: 'healthy' | 'dead_gate') {
    // Never opens on this fixture's rows — the gate is closed in both shapes.
    const condition = { dialect: 'cel', source: 'row.shouldRun == true' };
    const lookup = {
        id: 'find_existing', type: 'get_record', label: 'Already handled?',
        // No `limit` ⇒ findOne ⇒ `selected: 1` when it finds one, `0` when not.
        config: { objectName: 'nudge', filter: { deal: { dialect: 'cel', source: 'row.id' } }, outputVariable: 'existing' },
    };
    const gate = { id: 'gate', type: 'decision', label: 'Gate' };
    const nudge = { id: 'nudge', type: 'create_record', label: 'Nudge', config: { objectName: 'nudge', fields: { note: 'x' } } };
    const body = shape === 'healthy'
        ? {
            nodes: [lookup, gate, nudge],
            edges: [
                { id: 'b0', source: 'find_existing', target: 'gate' },
                { id: 'b1', source: 'gate', target: 'nudge', type: 'conditional', condition, label: 'Go' },
            ],
        }
        : {
            nodes: [gate, lookup, nudge],
            edges: [
                { id: 'b1', source: 'gate', target: 'find_existing', type: 'conditional', condition, label: 'Go' },
                { id: 'b2', source: 'find_existing', target: 'nudge' },
            ],
        };
    return {
        name, label: name, type: 'autolaunched', runAs: 'system',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            {
                id: 'query', type: 'get_record', label: 'Query',
                config: { objectName: 'deal', filter: { stalled: true }, limit: 10, outputVariable: 'rows' },
            },
            { id: 'each', type: 'loop', label: 'Each', config: { collection: { dialect: 'cel', source: 'rows' }, iteratorVariable: 'row', body } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'query' },
            { id: 'e2', source: 'query', target: 'each' },
            { id: 'e3', source: 'each', target: 'end' },
        ],
    };
}

/** The queryable-column filter, exactly as `acted_count`'s description states it. */
const tripsRunLevelFilter = (s: FlowRunSummary): boolean =>
    s.selected > 0 && s.acted === 0 && (s.unmeasured ?? 0) === 0;

/**
 * The discriminator `acted_count`'s description sends an operator to: are the
 * closed gate's skips accounted for by a read this run actually performed?
 * Local to this test on purpose — the platform documents the rule and ships the
 * data; it does not ship a detector.
 */
const skipsAreAccountedFor = (s: FlowRunSummary, lookupNodeId: string): boolean => {
    const lookup = s.nodes.find((n) => n.nodeId === lookupNodeId);
    const skips = s.gates.reduce((n, g) => n + g.skipped, 0);
    return !!lookup && lookup.runs > 0 && (lookup.selected ?? 0) >= skips;
};

describe('the run-level filter cannot separate a healthy idempotent sweep from a dead gate (#12685)', () => {
    const stalled = () => [1, 2, 3].map((i) => ({ id: `d${i}`, shouldRun: false }));

    async function run(shape: 'healthy' | 'dead_gate', opts?: { findOne?: Record<string, unknown> | null }) {
        const { engine, written } = sweepEngine(stalled(), makeLogger(), undefined, opts);
        engine.registerFlow('sweep', idempotentSweepFlow('sweep', shape) as never);
        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        return { summary: res.summary as FlowRunSummary, written, success: res.success };
    }

    it('FIRES on a healthy idempotent sweep — the false positive the filter cannot avoid', async () => {
        const { summary, written, success } = await run('healthy', { findOne: { id: 'nudge_prior' } });

        expect(success).toBe(true);
        expect(written).toHaveLength(0); // nothing to do: every deal already nudged
        // 3 deals selected by the query + one find per iteration = 6 reads, no writes.
        expect(summary).toMatchObject({ selected: 6, acted: 0, skipped: 3, unmeasured: 0 });
        expect(tripsRunLevelFilter(summary)).toBe(true);

        // …and it is healthy: the lookup ran once per iteration and found the
        // prior work each time. That is what accounts for the skips.
        expect(summary.nodes.find((n) => n.nodeId === 'find_existing')).toMatchObject({ runs: 3, selected: 3 });
        expect(summary.gates).toEqual([
            { nodeId: 'gate', targetNodeId: 'nudge', edgeId: 'b1', label: 'Go', skipped: 3 },
        ]);
    });

    it('FIRES identically on a dead gate — same filter verdict, opposite health', async () => {
        const { summary, written } = await run('dead_gate');

        expect(written).toHaveLength(0);
        // Only the query read anything — the body never ran at all.
        expect(summary).toMatchObject({ selected: 3, acted: 0, skipped: 3, unmeasured: 0 });
        expect(tripsRunLevelFilter(summary)).toBe(true);

        // The gate is in front of the lookup, so nothing behind it ever ran and
        // no read justifies a single skip.
        expect(summary.nodes.find((n) => n.nodeId === 'find_existing')).toMatchObject({
            runs: 0, skipped: 3, status: 'skipped',
        });
        expect(summary.gates[0]).toMatchObject({ nodeId: 'gate', targetNodeId: 'find_existing', skipped: 3 });
    });

    it('`summary_json` DOES separate them — the discriminator the description documents', async () => {
        const healthy = (await run('healthy', { findOne: { id: 'nudge_prior' } })).summary;
        const deadGate = (await run('dead_gate')).summary;

        // Same run-level verdict…
        expect([tripsRunLevelFilter(healthy), tripsRunLevelFilter(deadGate)]).toEqual([true, true]);
        // …opposite per-node verdict. This pair is the whole point of the fold.
        expect(skipsAreAccountedFor(healthy, 'find_existing')).toBe(true);
        expect(skipsAreAccountedFor(deadGate, 'find_existing')).toBe(false);
    });

    it('catches the OTHER dead gate: the lookup ran and found nothing to justify the skips', async () => {
        // The subtler #4347 shape — the gate's condition is simply wrong, so the
        // lookup runs, finds nothing, and the gate closes anyway. `runs > 0` is
        // therefore not enough on its own; the description says the lookup must
        // have FOUND something, and this is the run that proves the clause earns
        // its place.
        const { summary } = await run('healthy', { findOne: null });

        expect(summary).toMatchObject({ selected: 3, acted: 0, skipped: 3 });
        expect(tripsRunLevelFilter(summary)).toBe(true);
        expect(summary.nodes.find((n) => n.nodeId === 'find_existing')).toMatchObject({ runs: 3, selected: 0 });
        expect(skipsAreAccountedFor(summary, 'find_existing')).toBe(false);
    });

    it('stays quiet on a genuinely idle sweep — nothing selected, nothing to explain', async () => {
        const { engine } = sweepEngine([]);
        engine.registerFlow('sweep', idempotentSweepFlow('sweep', 'healthy') as never);
        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);

        expect(tripsRunLevelFilter(res.summary as FlowRunSummary)).toBe(false);
        expect(res.summary).toMatchObject({ selected: 0, acted: 0, skipped: 0, gates: [] });
    });
});

// ── Durability ──────────────────────────────────────────────────────────────

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('run summary durability', () => {
    it('survives a restart via listRuns / getRun', async () => {
        const rows = [1, 2, 3].map((i) => ({ id: `d${i}`, shouldRun: false }));
        const store = new InMemorySuspendedRunStore();
        const { engine } = sweepEngine(rows, makeLogger(), store);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);
        await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        await flush(); // recordTerminal is fire-and-forget

        // Fresh engine, empty in-memory logs, same durable store.
        const fresh = new AutomationEngine(makeLogger(), store);
        const [listed] = await fresh.listRuns('sweep', { limit: 1 });
        expect(listed.summary).toMatchObject({ selected: 3, acted: 0, skipped: 3 });
        const run = await fresh.getRun(listed.id);
        expect(run!.summary!.gates[0]).toMatchObject({ nodeId: 'gate', skipped: 3 });
    });

    it('counts stay EXACT when the step log is compacted past its cap', async () => {
        // The counts are folded before compaction, so a 300-iteration sweep does
        // not silently shrink to the 200 steps that fit in the history row.
        const rows = Array.from({ length: 300 }, (_, i) => ({ id: `d${i}`, shouldRun: true }));
        const store = new InMemorySuspendedRunStore();
        const { engine } = sweepEngine(rows, makeLogger(), store);
        engine.registerFlow('sweep', sweepFlow('sweep') as never);
        await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        await flush();

        const fresh = new AutomationEngine(makeLogger(), store);
        const [listed] = await fresh.listRuns('sweep', { limit: 1 });
        expect(listed.steps.length).toBeLessThanOrEqual(200); // compacted…
        expect(listed.summary).toMatchObject({ selected: 300, acted: 300 }); // …counts are not
    });

    it('writes the counts as QUERYABLE columns on sys_automation_run', async () => {
        // `selected_count > 0 AND acted_count = 0` has to be a filter an operator
        // can alert on, not a value buried inside a JSON blob.
        const rows: any[] = [];
        const engine: any = {
            async find() { return []; },
            async insert(_obj: string, row: any) { rows.push(row); return row; },
            async update() { return 1; },
            async delete() { return 1; },
        };
        const store = new ObjectStoreSuspendedRunStore(engine);
        const record: RunRecord = {
            runId: 'r1', flowName: 'sweep', status: 'completed', startedAt: AT,
            summary: {
                selected: 30, acted: 0, skipped: 30,
                nodes: [{ nodeId: 'q', nodeType: 'get_record', status: 'success', runs: 1, failures: 0, skipped: 0, selected: 30 }],
                gates: [{ nodeId: 'gate', targetNodeId: 'nudge', skipped: 30 }],
            },
        };
        await store.recordTerminal(record);

        expect(rows).toHaveLength(1);
        expect(rows[0].selected_count).toBe(30);
        expect(rows[0].acted_count).toBe(0);
        expect(rows[0].skipped_count).toBe(30);
        expect(JSON.parse(rows[0].summary_json).gates[0].nodeId).toBe('gate');
    });

    it('leaves the count columns NULL — never 0 — when no summary was computed', async () => {
        // "Not measured" must not read as "measured zero", or every legacy row
        // becomes a false alarm the first time someone writes the query.
        const rows: any[] = [];
        const engine: any = {
            async find() { return []; },
            async insert(_obj: string, row: any) { rows.push(row); return row; },
            async update() { return 1; },
            async delete() { return 1; },
        };
        await new ObjectStoreSuspendedRunStore(engine).recordTerminal({
            runId: 'r1', flowName: 'sweep', status: 'completed', startedAt: AT,
        });
        expect(rows[0].selected_count).toBeNull();
        expect(rows[0].acted_count).toBeNull();
        expect(rows[0].summary_json).toBeNull();
    });
});

// ── Executor-reported metrics ───────────────────────────────────────────────

describe('node executors report what they touched', () => {
    const flowOf = (nodes: any[], edges: any[]) => ({
        name: 'f', label: 'f', type: 'autolaunched', runAs: 'system', nodes, edges,
    });

    it('update_record reports the row COUNT a bulk write returned', async () => {
        const logger = makeLogger();
        const data: any = {
            async find() { return []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async insert(_o: string, f: any) { return { id: 'x', ...f }; },
            async update() { return 7; }, // driver.updateMany contract: Promise<number>
            async delete() { return 0; },
        };
        const engine = new AutomationEngine(logger);
        registerCrudNodes(engine, { logger, getService: (n: string) => (n === 'data' ? data : undefined) } as never);
        engine.registerFlow('f', flowOf(
            [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'u', type: 'update_record', label: 'U', config: { objectName: 'deal', filter: { stalled: true }, fields: { nudged: true } } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            [{ id: 'e1', source: 'start', target: 'u' }, { id: 'e2', source: 'u', target: 'end' }],
        ) as never);

        const res = await engine.execute('f', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.summary).toMatchObject({ acted: 7, selected: 0 });
    });

    it('delete_record reports 0 when the driver reports nothing deleted', async () => {
        const logger = makeLogger();
        const data: any = {
            async find() { return []; },
            async findOne() { return null; },
            // #5197 — the double's delete opens with the PRODUCER's own dispatch
            // decision, so a sweep this fixture accepts is one `ObjectQL.delete`
            // accepts. It used to answer `false` to anything, which is how the
            // shape below stayed green here while #5225's real purge flow died
            // on it every run.
            async delete(_object: string, options: any) {
                assertEngineDeleteDispatch(options);
                return 0; // driver.deleteMany contract: Promise<number> — nothing matched
            },
        };
        const engine = new AutomationEngine(logger);
        registerCrudNodes(engine, { logger, getService: (n: string) => (n === 'data' ? data : undefined) } as never);
        engine.registerFlow('f', flowOf(
            [
                { id: 'start', type: 'start', label: 'S' },
                // `multi: true` is what makes a PREDICATE delete reach the driver
                // at all (#5393); without it the engine refuses the call, which
                // `builtin/crud-bulk-intent.test.ts` pins on the executor side.
                // Here the subject is the counter, so the sweep declares intent
                // and the driver reports that it matched nothing.
                { id: 'd', type: 'delete_record', label: 'D', config: { objectName: 'deal', filter: { stale: true }, multi: true } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            [{ id: 'e1', source: 'start', target: 'd' }, { id: 'e2', source: 'd', target: 'end' }],
        ) as never);

        const res = await engine.execute('f', { event: 'schedule', startedBySystem: true } as AutomationContext);
        // `acted: 0` alone does NOT say the sweep deleted nothing — it is equally
        // what a REFUSED delete leaves behind, so the counter has to be read
        // together with the outcome or the case passes for the empty reason
        // (measured: with the fake pinned and `multi` dropped, the run fails and
        // this assertion alone still went green).
        expect(res.success).toBe(true);
        expect(res.summary!.acted).toBe(0);
        expect(res.summary!.nodes.find((n) => n.nodeId === 'd')).toMatchObject({
            nodeType: 'delete_record', runs: 1, failures: 0, acted: 0,
        });
    });

    it('notify counts DELIVERED notifications as acted — a nudge sweep acts by notifying', async () => {
        const logger = makeLogger();
        const messaging: any = { async emit() { return { notificationId: 'n1', delivered: 4, failed: 0 }; } };
        const engine = new AutomationEngine(logger);
        registerNotifyNode(engine, { logger, getService: (n: string) => (n === 'messaging' ? messaging : undefined) } as never);
        engine.registerFlow('f', flowOf(
            [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'n', type: 'notify', label: 'N', config: { recipients: ['u1'], title: 'Stalled deal' } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            [{ id: 'e1', source: 'start', target: 'n' }, { id: 'e2', source: 'n', target: 'end' }],
        ) as never);

        const res = await engine.execute('f', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.summary!.acted).toBe(4);
    });

    it('notify with NO messaging service reports acted 0 — green, but inert', async () => {
        const logger = makeLogger();
        const engine = new AutomationEngine(logger);
        registerNotifyNode(engine, { logger, getService: () => undefined } as never);
        engine.registerFlow('f', flowOf(
            [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'n', type: 'notify', label: 'N', config: { recipients: ['u1'], title: 'Stalled deal' } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            [{ id: 'e1', source: 'start', target: 'n' }, { id: 'e2', source: 'n', target: 'end' }],
        ) as never);

        const res = await engine.execute('f', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.success).toBe(true);
        expect(res.summary!.acted).toBe(0);
    });

    it('subflow rolls its child run up, so a parent that delegates is not read as inert', async () => {
        const logger = makeLogger();
        const written: any[] = [];
        const data: any = {
            async find() { return []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async insert(o: string, f: any) { const r = { id: `${o}_1`, ...f }; written.push(r); return r; },
        };
        const ctx: any = { logger, getService: (n: string) => (n === 'data' ? data : undefined) };
        const engine = new AutomationEngine(logger);
        registerCrudNodes(engine, ctx);
        registerSubflowNode(engine, ctx);

        engine.registerFlow('child', flowOf(
            [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'w', type: 'create_record', label: 'W', config: { objectName: 'nudge', fields: { note: 'x' } } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            [{ id: 'e1', source: 'start', target: 'w' }, { id: 'e2', source: 'w', target: 'end' }],
        ) as never);
        engine.registerFlow('parent', {
            name: 'parent', label: 'parent', type: 'autolaunched', runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child' } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
        } as never);

        const res = await engine.execute('parent', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(written).toHaveLength(1);
        // Without the roll-up the parent would report `acted: 0` — a healthy
        // run indistinguishable from a broken one, which is the whole bug.
        expect(res.summary!.acted).toBe(1);
    });
});

describe('map rolls its per-item child runs up', () => {
    // `map` is a sweep construct ("process each row"), so a map whose items all
    // write while the parent reports `acted: 0` would make the detector fire on
    // healthy runs — worse than no signal, because it trains people to ignore it.
    it('counts every item its per-item flow wrote', async () => {
        const logger = makeLogger();
        const written: any[] = [];
        const data: any = {
            async find() { return []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async insert(o: string, f: any) { const r = { id: `${o}_${written.length + 1}`, ...f }; written.push(r); return r; },
        };
        const ctx: any = { logger, getService: (n: string) => (n === 'data' ? data : undefined) };
        const engine = new AutomationEngine(logger, new InMemorySuspendedRunStore());
        registerCrudNodes(engine, ctx);
        registerMapNode(engine, ctx);

        engine.registerFlow('per_item', {
            name: 'per_item', label: 'per_item', type: 'autolaunched', runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'w', type: 'create_record', label: 'W', config: { objectName: 'nudge', fields: { note: 'x' } } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'w' }, { id: 'e2', source: 'w', target: 'end' }],
        } as never);
        engine.registerFlow('sweep', {
            name: 'sweep', label: 'sweep', type: 'autolaunched', runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                {
                    id: 'each', type: 'map', label: 'Each',
                    config: { collection: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], flowName: 'per_item', iteratorVariable: 'row' },
                },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'each' }, { id: 'e2', source: 'each', target: 'end' }],
        } as never);

        const res = await engine.execute('sweep', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(res.success).toBe(true);
        expect(written).toHaveLength(3);
        expect(res.summary!.acted).toBe(3);
    });
});

// ── Children that pause ─────────────────────────────────────────────────────

describe('a child run that PAUSED still counts toward its parent', () => {
    // The synchronous roll-up rides on NodeExecutionResult.metrics, which a
    // paused child cannot use: the parent's step for the node was written at
    // suspend time, before the child had done anything. The engine credits the
    // child's totals to that step when it bubbles back.

    function makeEngine() {
        const logger = makeLogger();
        const written: any[] = [];
        const data: any = {
            async find() { return []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                              assertEngineFindOnePredicate(object, query); return null; },
            async insert(o: string, f: any) { const r = { id: `${o}_${written.length + 1}`, ...f }; written.push(r); return r; },
        };
        const ctx: any = { logger, getService: (n: string) => (n === 'data' ? data : undefined) };
        const engine = new AutomationEngine(logger, new InMemorySuspendedRunStore());
        registerCrudNodes(engine, ctx);
        registerSubflowNode(engine, ctx);
        engine.registerNodeExecutor({
            type: 'hold',
            descriptor: HOLD_DESCRIPTOR,
            async execute() { return { success: true, suspend: true, correlation: 'held' }; },
        } as NodeExecutor);
        // A child that pauses, then writes a row once resumed.
        engine.registerFlow('child', {
            name: 'child', label: 'child', type: 'autolaunched', runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'hold', type: 'hold', label: 'H' },
                { id: 'w', type: 'create_record', label: 'W', config: { objectName: 'nudge', fields: { note: 'x' } } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'hold' },
                { id: 'e2', source: 'hold', target: 'w' },
                { id: 'e3', source: 'w', target: 'end' },
            ],
        } as never);
        engine.registerFlow('parent', {
            name: 'parent', label: 'parent', type: 'autolaunched', runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child' } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
        } as never);
        return { engine, written };
    }

    it('credits the child when resuming the CHILD bubbles up to the parent', async () => {
        const { engine, written } = makeEngine();
        const paused = await engine.execute('parent', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(paused.status).toBe('paused');

        // Resume the child directly (what an approval service / wait timer does).
        const [childRun] = await engine.listRuns('child', { limit: 1 });
        const done = await engine.resume(childRun.id);
        expect(done.success).toBe(true);
        expect(written).toHaveLength(1);

        const parent = await engine.getRun(paused.runId!);
        expect(parent!.status).toBe('completed');
        expect(parent!.summary!.acted).toBe(1);
    });

    it('credits the child when resuming the PARENT delegates down', async () => {
        const { engine, written } = makeEngine();
        const paused = await engine.execute('parent', { event: 'schedule', startedBySystem: true } as AutomationContext);
        expect(paused.status).toBe('paused');

        // Resume the parent (what a UI holding the launch run id does).
        const done = await engine.resume(paused.runId!);
        expect(done.success).toBe(true);
        expect(written).toHaveLength(1);
        expect(done.summary!.acted).toBe(1);
    });
});

// ── The third answer: effects the platform cannot count ─────────────────────

describe('uncountable effects (#4354 follow-up)', () => {
    // `acted: 0` and "we cannot tell" are different facts. Collapsing them
    // either way breaks the detector: understating fires it on healthy runs
    // until operators tune it out; overstating makes it never fire at all.

    it('counts an unmeasured execution without touching acted', () => {
        const s = summarizeRun([
            step({ nodeId: 'q', nodeType: 'get_record', metrics: { selected: 5 } }),
            step({ nodeId: 'push', nodeType: 'connector_action', metrics: { unmeasuredEffect: true } }),
        ]);
        expect(s).toMatchObject({ selected: 5, acted: 0, unmeasured: 1 });
        expect(s.nodes.find((n) => n.nodeId === 'push')).toMatchObject({ runs: 1, unmeasured: 1 });
    });

    it('counts once per EXECUTION, so a connector call in a 30-item loop shows 30', () => {
        const s = summarizeRun(
            Array.from({ length: 30 }, (_, i) =>
                step({ nodeId: 'push', nodeType: 'connector_action', metrics: { unmeasuredEffect: true }, parentNodeId: 'each', iteration: i }),
            ),
        );
        expect(s.unmeasured).toBe(30);
        expect(s.nodes).toHaveLength(1);
    });

    it('leaves unmeasured at 0 for a run with nothing uncountable', () => {
        expect(summarizeRun([step({ nodeId: 'w', nodeType: 'create_record', metrics: { acted: 1 } })]).unmeasured).toBe(0);
    });

    it('names itself on the log line ONLY when non-zero', () => {
        const clean = formatRunSummaryLine(
            { flowName: 'f', runId: 'r', status: 'completed' },
            summarizeRun([step({ nodeId: 'w', nodeType: 'create_record', metrics: { acted: 1 } })]),
        );
        expect(clean).not.toContain('unmeasured');

        const murky = formatRunSummaryLine(
            { flowName: 'f', runId: 'r', status: 'completed' },
            summarizeRun([
                step({ nodeId: 'q', nodeType: 'get_record', metrics: { selected: 9 } }),
                step({ nodeId: 'push', nodeType: 'connector_action', metrics: { unmeasuredEffect: true } }),
            ]),
        );
        // The line an operator greps for `acted=0` must carry the qualifier that
        // says the zero is incomplete.
        expect(murky).toContain('selected=9 acted=0 skipped=0 failed=0 unmeasured=1');
    });

    it('an http node reports by METHOD — the one case the platform CAN count', async () => {
        const calls: string[] = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (_url: string, init: any) => {
            calls.push(init.method);
            return { ok: init.method !== 'PUT', status: init.method === 'PUT' ? 500 : 200, async json() { return {}; }, async text() { return ''; } };
        }) as never;
        try {
            for (const [method, expected] of [
                ['GET', { acted: 0, unmeasured: 0 }],
                ['POST', { acted: 1, unmeasured: 0 }],
                ['PUT', { acted: 0, unmeasured: 1 }], // rejected → unknown, not zero
            ] as const) {
                const logger = makeLogger();
                const engine = new AutomationEngine(logger);
                registerHttpNodes(engine, { logger, getService: () => undefined } as never, { egress: stubbedFetchEgress() });
                engine.registerFlow('f', {
                    name: 'f', label: 'f', type: 'autolaunched',
                    nodes: [
                        { id: 'start', type: 'start', label: 'S' },
                        { id: 'call', type: 'http', label: 'C', config: { url: 'https://example.test/x', method } },
                        { id: 'end', type: 'end', label: 'E' },
                    ],
                    edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
                } as never);
                const res = await engine.execute('f', {} as AutomationContext);
                expect(res.summary, `method ${method}`).toMatchObject(expected);
            }
        } finally {
            globalThis.fetch = realFetch;
        }
        expect(calls).toEqual(['GET', 'POST', 'PUT']);
    });

    it('a connector_action that declares no effect is unmeasured (#4395: still the default)', async () => {
        const logger = makeLogger();
        const engine = new AutomationEngine(logger);
        registerConnectorNodes(engine, { logger, getService: () => undefined } as never);
        engine.registerConnector(
            { name: 'crm', label: 'CRM', type: 'saas', actions: [{ key: 'push', label: 'Push' }] } as never,
            { push: async () => ({ id: 'ext_1' }) },
        );
        engine.registerFlow('f', {
            name: 'f', label: 'f', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'push', type: 'connector_action', label: 'P', connectorConfig: { connectorId: 'crm', actionId: 'push', input: {} } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'push' }, { id: 'e2', source: 'push', target: 'end' }],
        } as never);

        const res = await engine.execute('f', {} as AutomationContext);
        expect(res.success).toBe(true);
        // NOT acted:1 — the platform cannot know whether `push` wrote anything.
        expect(res.summary).toMatchObject({ acted: 0, unmeasured: 1 });
    });

    it('a connector_action that DECLARES its effect is counted (#4395)', async () => {
        // The same flow as above, with the one difference #4395 introduces:
        // the action says what it does upstream, so the run stops reporting
        // "cannot count" and reports the count. This is the whole point — a
        // connector-driven sweep can now both prove it worked (`acted`) and be
        // flagged when it stops (`acted: 0` with `unmeasured: 0` matches the
        // broken-sweep query, which a blanket `unmeasuredEffect` never could).
        for (const [effect, expected] of [
            ['write', { acted: 1, unmeasured: 0 }],
            ['read', { acted: 0, unmeasured: 0 }],
        ] as const) {
            const logger = makeLogger();
            const engine = new AutomationEngine(logger);
            registerConnectorNodes(engine, { logger, getService: () => undefined } as never);
            engine.registerConnector(
                { name: 'crm', label: 'CRM', type: 'saas', actions: [{ key: 'push', label: 'Push', effect }] } as never,
                { push: async () => ({ id: 'ext_1' }) },
            );
            engine.registerFlow('f', {
                name: 'f', label: 'f', type: 'autolaunched',
                nodes: [
                    { id: 'start', type: 'start', label: 'S' },
                    { id: 'push', type: 'connector_action', label: 'P', connectorConfig: { connectorId: 'crm', actionId: 'push', input: {} } },
                    { id: 'end', type: 'end', label: 'E' },
                ],
                edges: [{ id: 'e1', source: 'start', target: 'push' }, { id: 'e2', source: 'push', target: 'end' }],
            } as never);

            const res = await engine.execute('f', {} as AutomationContext);
            expect(res.success, `effect ${effect}`).toBe(true);
            expect(res.summary, `effect ${effect}`).toMatchObject(expected);
        }
    });

    it('propagates through a subflow roll-up, so the parent knows its acted is incomplete', async () => {
        const logger = makeLogger();
        const engine = new AutomationEngine(logger);
        const ctx: any = { logger, getService: () => undefined };
        registerConnectorNodes(engine, ctx);
        registerSubflowNode(engine, ctx);
        engine.registerConnector(
            { name: 'crm', label: 'CRM', type: 'saas', actions: [{ key: 'push', label: 'Push' }] } as never,
            { push: async () => ({ id: 'ext_1' }) },
        );
        engine.registerFlow('child', {
            name: 'child', label: 'child', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'push', type: 'connector_action', label: 'P', connectorConfig: { connectorId: 'crm', actionId: 'push', input: {} } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'push' }, { id: 'e2', source: 'push', target: 'end' }],
        } as never);
        engine.registerFlow('parent', {
            name: 'parent', label: 'parent', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child' } },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
        } as never);

        const res = await engine.execute('parent', {} as AutomationContext);
        expect(res.summary).toMatchObject({ acted: 0, unmeasured: 1 });
    });

    /**
     * ONE engine double for the three `recordTerminal` pins in this describe,
     * rather than one apiece. `check:engine-double-contract` counts unguarded
     * doubles PER FILE against a shrink-only baseline, so three copies of the
     * same four members would have been three new ledger rows for one fact —
     * and the gate's own advice is to reuse the double the file already has.
     */
    function recordingRunStore(): { store: ObjectStoreSuspendedRunStore; rows: any[] } {
        const rows: any[] = [];
        const engine: any = {
            async find() { return []; },
            async insert(_o: string, row: any) { rows.push(row); return row; },
            async update() { return 1; },
            async delete() { return 1; },
        };
        return { store: new ObjectStoreSuspendedRunStore(engine), rows };
    }

    it('persists as a queryable column, null when never tracked', async () => {
        const { store, rows } = recordingRunStore();
        await store.recordTerminal({
            runId: 'r1', flowName: 'f', status: 'completed', startedAt: AT,
            summary: { selected: 9, acted: 0, skipped: 0, unmeasured: 3, nodes: [], gates: [] },
        });
        await store.recordTerminal({ runId: 'r2', flowName: 'f', status: 'completed', startedAt: AT });

        expect(rows[0].unmeasured_count).toBe(3);
        expect(rows[1].unmeasured_count).toBeNull(); // not measured ≠ measured zero
    });

    // #14456 — the run-level failure count rides in `summary_json` with the
    // rest of the fold. It gets no column of its own here: `selected/acted/
    // skipped/unmeasured` are columns because the broken-sweep FILTER queries
    // them, and a contained failure is read from the run row, not alerted on
    // by that filter.
    it('carries the #14456 failure count through the persisted summary, absent when never tracked', async () => {
        const { store, rows } = recordingRunStore();
        await store.recordTerminal({
            runId: 'r1', flowName: 'f', status: 'completed', startedAt: AT,
            summary: summarizeRun([
                step({ nodeId: 'q', nodeType: 'get_record', metrics: { selected: 5 } }),
                step({ nodeId: 'notify', nodeType: 'notify', status: 'failure' }),
            ]),
        });
        // A row written before the count existed — no `failed`, and nothing
        // may invent one for it.
        await store.recordTerminal({
            runId: 'r2', flowName: 'f', status: 'completed', startedAt: AT,
            summary: { selected: 5, acted: 9, skipped: 0, unmeasured: 0, nodes: [], gates: [] },
        });

        expect(JSON.parse(rows[0].summary_json).failed).toBe(1);
        expect('failed' in JSON.parse(rows[1].summary_json)).toBe(false);
    });

    it('keeps the failure count when the detail is dropped for size', async () => {
        const { store, rows } = recordingRunStore();
        // A pathological flow: enough nodes to blow the 16 KiB summary cap, so
        // the per-node `failures` this count folds is exactly what gets
        // dropped. The total has to survive the drop or the compacted row goes
        // from "some rows failed" to silence.
        const many = Array.from({ length: 600 }, (_, i) =>
            step({ nodeId: `n_${i}_padding_to_blow_the_summary_cap`, nodeType: 'assignment', status: i % 3 === 0 ? 'failure' : 'success' }),
        );
        await store.recordTerminal({
            runId: 'r3', flowName: 'f', status: 'completed', startedAt: AT, summary: summarizeRun(many),
        });

        const stored = JSON.parse(rows[0].summary_json);
        expect(stored.detailOmitted).toBe(true);
        expect(stored.nodes).toEqual([]);
        expect(stored.failed).toBe(200);
    });
});

// ── The engine's own contract with executors ────────────────────────────────

describe('engine ↔ executor metrics plumbing', () => {
    it('copies an executor\'s metrics onto its step, and no further', async () => {
        const logger = makeLogger();
        const engine = new AutomationEngine(logger);
        engine.registerNodeExecutor({
            type: 'counter',
            async execute() { return { success: true, metrics: { selected: 5, acted: 2 } }; },
        } as NodeExecutor);
        engine.registerNodeExecutor({
            type: 'quiet',
            async execute() { return { success: true }; },
        } as NodeExecutor);
        engine.registerFlow('f', {
            name: 'f', label: 'f', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'S' },
                { id: 'c', type: 'counter', label: 'C' },
                { id: 'q', type: 'quiet', label: 'Q' },
                { id: 'end', type: 'end', label: 'E' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'c' },
                { id: 'e2', source: 'c', target: 'q' },
                { id: 'e3', source: 'q', target: 'end' },
            ],
        } as never);

        const res = await engine.execute('f', {} as AutomationContext);
        expect(res.summary).toMatchObject({ selected: 5, acted: 2 });
        const run = (await engine.listRuns('f'))[0];
        expect(run.steps.find((s) => s.nodeId === 'c')!.metrics).toEqual({ selected: 5, acted: 2 });
        expect(run.steps.find((s) => s.nodeId === 'q')!.metrics).toBeUndefined();
    });
});
