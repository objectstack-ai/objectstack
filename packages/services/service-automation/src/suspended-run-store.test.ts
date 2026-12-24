// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';
import type { RunRecord, SuspendedRun } from './engine.js';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
// [#14333] The PRODUCER's own delete-dispatch decision, imported rather than
// re-approximated. `createFakeEngine` below routes its `delete` through it, so
// the double physically cannot accept a call `ObjectQL.delete` refuses — the
// property `scripts/check-engine-double-contract.mjs` exists to hold, and the
// thing that makes the compare-and-set spelling in
// `ObjectStoreSuspendedRunStore.claimSuspension` testable at all: drop
// `multi: true` from it and this fake THROWS, exactly as a running server does.
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

/**
 * The `resumeAuthority: 'any'` declaration every pausing fixture below needs
 * since #5561: these tests continue their pause through the public `resume`
 * door, and a node type that declares nothing is refused there. None of them is
 * about the resume gate (that is `resume-authority-gate.test.ts`), so each
 * states the posture it relies on — as the four pausing built-ins do.
 */
const PAUSE_NODE_DESCRIPTOR = defineActionDescriptor({
    type: 'pause_node', version: '1.0.0', name: 'Pause Node',
    supportsPause: true, resumeAuthority: 'any',
});

function createTestLogger() {
    return { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, child: () => createTestLogger() } as any;
}

/**
 * Minimal in-memory ObjectQL-like engine: rows keyed by id, with `where`
 * equality filtering. Stands in for the `sys_automation_run` table so we can
 * exercise {@link ObjectStoreSuspendedRunStore} (and a restart through it)
 * without a real driver.
 */
function createFakeEngine(
    // [#10101] Optional name → object-definition map. When given, the fake
    // grows the `getSchema` the shared platform-row organization resolver
    // probes for; when omitted (every pre-#10101 caller) the fake has no
    // schema access and the store keeps the acting-context fallback — the
    // documented degradation, exercised below rather than assumed.
    schemas?: Record<string, any>,
): SuspendedRunStoreEngine & { rows: Map<string, any> } {
    const rows = new Map<string, any>();
    // Equality, the `$lt` / `$gt` / `$in` field operators, and `$and` — [#20725] the
    // last two are what a seek walk (`keysetWalk`) sends: `{ $and: [where,
    // { id: { $gt: cursor } }] }`. `$and` is ANDed with its siblings, as a
    // driver does; any other combinator or field operator is REFUSED rather
    // than compared as a value, so a query this double cannot answer turns a
    // suite red instead of green.
    const matches = (row: any, where: any): boolean =>
        !where || Object.entries(where).every(([k, v]) => {
            if (k === '$and') {
                if (!Array.isArray(v)) throw new Error('fake driver: `$and` takes an array');
                return v.every((w) => matches(row, w));
            }
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            if (v !== null && typeof v === 'object') {
                const ops = Object.keys(v as object);
                if (ops.length === 1 && ops[0] === '$lt') return row[k] < (v as any).$lt;
                if (ops.length === 1 && ops[0] === '$gt') return row[k] > (v as any).$gt;
                if (ops.length === 1 && ops[0] === '$in') return (v as any).$in.includes(row[k]);
                throw new Error(`fake driver: unsupported field operator ${ops.join(', ')} on ${k}`);
            }
            return row[k] === v;
        });
    return {
        rows,
        ...(schemas ? { getSchema: (name: string) => schemas[name] } : {}),
        async find(_object, options) {
            const where = options?.where;
            const out = [...rows.values()].filter(r => matches(r, where));
            // [#20725] One ascending key — the seek walk's own order — or a refusal.
            if (options?.orderBy !== undefined) {
                const order = options.orderBy;
                if (!Array.isArray(order) || order.length !== 1 || order[0]?.order !== 'asc') {
                    throw new Error('fake driver: supports exactly one ascending orderBy key');
                }
                const field = String(order[0].field);
                out.sort((a, b) => (String(a[field]) < String(b[field]) ? -1 : String(a[field]) > String(b[field]) ? 1 : 0));
            }
            return typeof options?.limit === 'number' ? out.slice(0, options.limit) : out;
        },
        async insert(_object, data) {
            rows.set(String(data.id), { ...data });
            return data;
        },
        async update(_object, data, options) {
            const id = options?.where?.id ?? data.id;
            const existing = rows.get(String(id)) ?? { id };
            rows.set(String(id), { ...existing, ...data });
            return rows.get(String(id));
        },
        async delete(_object, options) {
            // [#14333] Dispatch through the producer's predicate, never a
            // hand-written approximation of it: `by-id` when a truthy scalar
            // `where.id` is the WHOLE predicate, `multi` when `options.multi`
            // carries the rest of the `where` to the many-row route, and a
            // THROW otherwise — the shape `ObjectQL.delete` refuses. Before
            // this, a `where` of `{ id, node_id }` with no `multi` silently
            // took the by-id branch here and returned `true`, so a store that
            // had lost its condition read as an untestable `'unsupported'`.
            const dispatch = assertEngineDeleteDispatch(options as any);
            if (dispatch.kind === 'multi') {
                const doomed = [...rows.values()].filter(r => matches(r, options?.where));
                for (const r of doomed) rows.delete(String(r.id));
                return doomed.length;
            }
            rows.delete(String(dispatch.id));
            return true;
        },
    };
}

const baseRun = (): SuspendedRun => ({
    runId: 'run_abc',
    flowName: 'approval_flow',
    flowVersion: 3,
    nodeId: 'approve_step',
    variables: { $runId: 'run_abc', pause: { snapshot: { nested: { value: 42 }, arr: [1, 2, 3] } } },
    steps: [{ nodeId: 'start', nodeType: 'start', status: 'success', startedAt: '2026-01-01T00:00:00.000Z' }],
    // [cloud#1395] `tenantId`, NOT `organizationId`. This fixture used to spell
    // it `organizationId` — a key `AutomationContext` does not declare and no
    // producer writes — and `serialize()` carried a matching consumer-side alias
    // limb, so this assertion passed against a path production never takes. The
    // fixture now speaks the declared contract, which is what makes
    // `organization_id: 'org_1'` below evidence about the real writer.
    context: { object: 'crm_deal', userId: 'u1', tenantId: 'org_1', record: { id: 'd1', amount: 100 } } as any,
    startedAt: '2026-01-01T00:00:00.000Z',
    startTime: 1735689600000,
    correlation: 'areq_1',
});

describe('ObjectStoreSuspendedRunStore', () => {
    it('round-trips a suspended run (nested variables, steps, context)', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const run = baseRun();

        await store.save(run);
        // Persisted as a single row with JSON-encoded state columns.
        expect(engine.rows.size).toBe(1);
        const row = engine.rows.get('run_abc');
        expect(row).toMatchObject({
            id: 'run_abc', flow_name: 'approval_flow', flow_version: 3,
            node_id: 'approve_step', status: 'paused', correlation: 'areq_1',
            user_id: 'u1', organization_id: 'org_1',
        });
        expect(typeof row.variables_json).toBe('string');

        const loaded = await store.load('run_abc');
        expect(loaded).not.toBeNull();
        // Beside the run, the organization the row it was read off names.
        expect(loaded).toEqual({ ...run, organizationId: 'org_1' });
    });

    it('[#43126] loads many runs in one find: those that wait, as `load` answers each, and nothing for the other ids', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const ids = Array.from({ length: 501 }, (_, i) => `run_${i}`);
        for (const runId of ids) await store.save({ ...baseRun(), runId });
        engine.rows.get('run_1').status = 'completed';
        expect(await store.load('run_1'), 'an ended run does not wait').toBeNull();

        const find = vi.spyOn(engine, 'find');
        const two = await store.loadMany(['run_0', 'run_1', 'run_2', 'run_unknown']);
        expect(find).toHaveBeenCalledTimes(1);
        expect(two).toEqual([await store.load('run_0'), await store.load('run_2')]);

        find.mockClear();
        expect((await store.loadMany(ids)).map((run) => run.runId)).toEqual(ids.filter((id) => id !== 'run_1'));
        expect(find, 'every id is asked for, 500 to a statement').toHaveBeenCalledTimes(2);

        find.mockRejectedValue(new Error('store down'));
        await expect(store.loadMany(['run_0'])).rejects.toThrow('store down');
    });

    it('upserts on re-save rather than duplicating', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save(baseRun());
        await store.save({ ...baseRun(), nodeId: 'second_step' });
        expect(engine.rows.size).toBe(1);
        expect((await store.load('run_abc'))?.nodeId).toBe('second_step');
    });

    it('deletes and lists paused runs', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save(baseRun());
        await store.save({ ...baseRun(), runId: 'run_def' });
        expect(await store.list()).toHaveLength(2);

        await store.delete('run_abc');
        expect(await store.load('run_abc')).toBeNull();
        const remaining = await store.list();
        expect(remaining.map(r => r.runId)).toEqual(['run_def']);
    });

    it('drives a suspend → restart → resume through the DB-backed store', async () => {
        const engine = createFakeEngine();
        const ran: string[] = [];

        function build() {
            const e = new AutomationEngine(createTestLogger(), new ObjectStoreSuspendedRunStore(engine, createTestLogger()));
            e.registerNodeExecutor({
                type: 'pause_node',
                descriptor: PAUSE_NODE_DESCRIPTOR,
                async execute() { return { success: true, suspend: true, correlation: 'areq_1' }; },
            });
            e.registerNodeExecutor({
                type: 'branch_node',
                async execute(node) { ran.push(node.id); return { success: true }; },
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

        const paused = await build().execute('approval_flow');
        expect(paused.status).toBe('paused');
        expect(engine.rows.size).toBe(1); // durably stored

        // Fresh engine over the same backing table — the run survives.
        const resumed = await build().resume(paused.runId!, { branchLabel: 'reject' });
        expect(resumed.success).toBe(true);
        expect(ran).toContain('rejected');
        expect(ran).not.toContain('approved');
        // The live suspended row is removed on terminal completion; a durable
        // terminal run-history row is kept in its place (run observability).
        await new Promise((r) => setTimeout(r, 0)); // recordTerminal is fire-and-forget
        const finalRows = [...engine.rows.values()];
        expect(finalRows.filter((r) => r.status === 'paused')).toHaveLength(0);
        expect(finalRows).toHaveLength(1);
        expect(finalRows[0].status).toBe('completed');
    });
});

/** A flow that parks at `pause_node`, over an optional store. */
function pausableEngine(store?: any, logger = createTestLogger()) {
    const e = new AutomationEngine(logger, store);
    e.registerNodeExecutor({
        type: 'pause_node',
        descriptor: PAUSE_NODE_DESCRIPTOR,
        async execute() { return { success: true, suspend: true, correlation: 'areq_1' }; },
    });
    e.registerFlow('approval_flow', {
        name: 'approval_flow', label: 'Approval Flow', type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'pause', type: 'pause_node', label: 'Approval' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'pause' },
            { id: 'e2', source: 'pause', target: 'end' },
        ],
    } as never);
    return e;
}

/**
 * Resume failure classification (#4420).
 *
 * A caller that persists its own decision BEFORE resuming — approvals does,
 * necessarily — cannot act on a bare `success: false`. "This run is gone for
 * good" and "the store is down, try again" need opposite remedies, and a
 * duplicate resume is not a failure at all. All three used to read the same,
 * and the approvals bridge answered every one of them with HTTP 200.
 */
describe('resume failure codes', () => {
    it('reports RUN_NOT_FOUND for a run that does not exist', async () => {
        const result = await pausableEngine().resume('run_never_existed');
        expect(result.success).toBe(false);
        expect(result.code).toBe('RUN_NOT_FOUND');
    });

    it('reports STORE_UNAVAILABLE — not RUN_NOT_FOUND — when the store cannot be read', async () => {
        const table = createFakeEngine();
        const paused = await pausableEngine(new ObjectStoreSuspendedRunStore(table, createTestLogger()))
            .execute('approval_flow');

        // A second process: nothing cached, and the table is unreachable. The
        // run is perfectly alive — reading this as "gone" is what lets a caller
        // strand it permanently over a transient outage.
        const broken = createFakeEngine();
        broken.find = async () => { throw new Error('connection refused'); };
        const result = await pausableEngine(new ObjectStoreSuspendedRunStore(broken, createTestLogger()))
            .resume(paused.runId!);

        expect(result.success).toBe(false);
        expect(result.code).toBe('STORE_UNAVAILABLE');
        expect(result.error).toMatch(/retry once the store is available/);
        // The suspension is not consumed, so the legitimate resume still lands.
        expect(table.rows.get(paused.runId!)?.status).toBe('paused');
    });

    it('reports RESUME_IN_PROGRESS for a concurrent duplicate resume', async () => {
        const e = pausableEngine();
        let release: () => void = () => {};
        const gate = new Promise<void>((r) => { release = r; });
        e.registerNodeExecutor({
            type: 'slow_node',
            async execute() { await gate; return { success: true }; },
        });
        e.registerFlow('slow_flow', {
            name: 'slow_flow', label: 'Slow Flow', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'pause', type: 'pause_node', label: 'Approval' },
                { id: 'slow', type: 'slow_node', label: 'Slow' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'pause' },
                { id: 'e2', source: 'pause', target: 'slow' },
                { id: 'e3', source: 'slow', target: 'end' },
            ],
        } as never);
        const paused = await e.execute('slow_flow');

        const first = e.resume(paused.runId!);
        const duplicate = await e.resume(paused.runId!);
        expect(duplicate.success).toBe(false);
        expect(duplicate.code).toBe('RESUME_IN_PROGRESS');

        release();
        expect((await first).success).toBe(true);
    });

    it('logs a failed durable write at ERROR — a pause kept only in memory is data loss in waiting', async () => {
        const lines: { level: string; msg: string; meta?: Record<string, unknown> }[] = [];
        const logger: any = {
            info: (m: any) => lines.push({ level: 'info', msg: String(m) }),
            warn: (m: any, meta?: any) => lines.push({ level: 'warn', msg: String(m), meta }),
            error: (m: any, _err?: any, meta?: any) => lines.push({ level: 'error', msg: String(m), meta }),
            debug: () => {},
            child() { return logger; },
        };
        const broken = createFakeEngine();
        broken.insert = async () => { throw new Error('no such table: sys_automation_run'); };
        const paused = await pausableEngine(new ObjectStoreSuspendedRunStore(broken, logger), logger)
            .execute('approval_flow');

        expect(paused.status).toBe('paused'); // the run still pauses…
        const rec = lines.find(l => l.level === 'error' && /NOT be resumable after a restart/.test(l.msg));
        expect(rec).toBeTruthy();
        // #6499 — the driver's own text rides the STRUCTURED slot, never the
        // message (whose line count must stay ours).
        expect(rec!.msg).not.toMatch(/no such table/);
        expect(String(rec!.meta?.error)).toMatch(/no such table: sys_automation_run/);
    });
});

/**
 * `hasSuspendedRun` — the read approvals pre-flights a decision with, so a
 * decision is never recorded against a run that can no longer advance.
 */
describe('hasSuspendedRun', () => {
    it('sees a run suspended in this process', async () => {
        const e = pausableEngine();
        const paused = await e.execute('approval_flow');
        expect(await e.hasSuspendedRun(paused.runId!)).toBe(true);
        expect(await e.hasSuspendedRun('run_other')).toBe(false);
    });

    it('sees a run suspended by a PREVIOUS process, off the durable store', async () => {
        const table = createFakeEngine();
        const paused = await pausableEngine(new ObjectStoreSuspendedRunStore(table, createTestLogger()))
            .execute('approval_flow');

        // No execution-log entry exists in this process, yet the run is alive
        // and resumable — and both reads now say so. `getRun` used to answer
        // `null` here, and this line asserted that as the CONTRAST between the
        // two methods; #8050 measured the same `null` as the defect (it is what
        // made run-detail 404 for a healthy parked run) and gave `getRun` the
        // durable paused fallback `hasSuspendedRun` always had. The assertion is
        // inverted rather than deleted, so the pair stays pinned together.
        const cold = pausableEngine(new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        expect(await cold.hasSuspendedRun(paused.runId!)).toBe(true);
        expect((await cold.getRun(paused.runId!))?.status).toBe('paused');
    });

    it('throws rather than answering false when the store is unreadable', async () => {
        const broken = createFakeEngine();
        broken.find = async () => { throw new Error('connection refused'); };
        const e = pausableEngine(new ObjectStoreSuspendedRunStore(broken, createTestLogger()));

        // "Unknown" must not collapse into "gone" — a caller that treats an
        // outage as a dead run rejects every decision in the tenant.
        await expect(e.hasSuspendedRun('run_x')).rejects.toThrow(/connection refused/);

        // The distinction between the two reads that #8050 did NOT erase, and
        // the one that carries the safety property: this method backs a WRITE
        // decision, so an outage must read as "unknown"; `getRun` is an
        // observability read and still degrades to null with a warning. Now
        // that they agree on a healthy store, the place they must keep
        // disagreeing is worth its own assertion.
        await expect(e.getRun('run_x')).resolves.toBeNull();
    });

    it('answers false with no store and nothing in memory', async () => {
        expect(await pausableEngine().hasSuspendedRun('run_x')).toBe(false);
    });
});

const terminalRecord = (n: number, overrides: Partial<RunRecord> = {}): RunRecord => ({
    runId: `r${n}`,
    flowName: 'busy_flow',
    status: 'completed',
    startedAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`,
    durationMs: 5,
    steps: [{ nodeId: 'start', nodeType: 'start', status: 'success', startedAt: '2026-01-01T00:00:00.000Z' }],
    ...overrides,
});

describe('ObjectStoreSuspendedRunStore — run-history retention + durable detail (#2585)', () => {
    it('persists terminal steps and round-trips them through loadTerminal', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const record = terminalRecord(1, {
            status: 'failed',
            error: 'kaboom',
            finishedAt: '2026-01-01T00:01:00.000Z',
            nodeId: 'boom',
            steps: [
                { nodeId: 'start', nodeType: 'start', status: 'success', startedAt: '2026-01-01T00:00:01.000Z' },
                { nodeId: 'boom', nodeType: 'script', status: 'failure', startedAt: '2026-01-01T00:00:02.000Z', error: { code: 'X', message: 'kaboom' } },
            ],
        });
        await store.recordTerminal(record);

        const row = engine.rows.get('run_r1');
        expect(typeof row.steps_json).toBe('string');
        expect(row.finished_at).toBe('2026-01-01T00:01:00.000Z');

        const loaded = await store.loadTerminal('r1');
        expect(loaded).not.toBeNull();
        expect(loaded!.status).toBe('failed');
        expect(loaded!.error).toBe('kaboom');
        expect(loaded!.finishedAt).toBe('2026-01-01T00:01:00.000Z');
        expect(loaded!.steps).toEqual(record.steps);
    });

    it('loadTerminal returns null for unknown ids and never matches a paused row', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save(baseRun()); // paused row, id 'run_abc'
        expect(await store.loadTerminal('nope')).toBeNull();
        // A raw runId of 'abc' would look up history id 'run_abc' — the paused
        // row's id. It must NOT be served as terminal history.
        expect(await store.loadTerminal('abc')).toBeNull();
    });

    it('caps terminal history per flow at write time, leaving other flows and paused rows alone', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 3 });
        await store.save(baseRun()); // a live pause must survive every prune
        for (let n = 1; n <= 5; n++) await store.recordTerminal(terminalRecord(n));
        await store.recordTerminal(terminalRecord(9, { runId: 'other1', flowName: 'other_flow' }));

        const busy = await store.listHistory('busy_flow', 10);
        expect(busy.map((r) => r.runId)).toEqual(['r5', 'r4', 'r3']); // newest 3 kept
        expect(await store.listHistory('other_flow', 10)).toHaveLength(1);
        expect(await store.load('run_abc')).not.toBeNull(); // pause untouched
    });

    it('a re-emitted terminal (upsert) does not trigger the overflow prune path', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 3 });
        for (let n = 1; n <= 3; n++) await store.recordTerminal(terminalRecord(n));
        await store.recordTerminal(terminalRecord(2)); // update in place
        expect(await store.listHistory('busy_flow', 10)).toHaveLength(3);
    });

    it('[#38303] a row a sibling prune already deleted is skipped, not warned, and the rest of the overflow is still pruned', async () => {
        const engine = createFakeEngine();
        // Five terminal rows written with the cap off, so nothing is pruned yet.
        const seed = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 0 });
        for (let n = 1; n <= 5; n++) await seed.recordTerminal(terminalRecord(n));

        // The real by-id delete answers RECORD_NOT_FOUND for a row that is gone.
        const fakeDelete = engine.delete!.bind(engine);
        engine.delete = async (object, options) => {
            const id = (options as any)?.where?.id;
            if (typeof id === 'string' && !engine.rows.has(id)) {
                throw Object.assign(new Error(`Record ${id} not found in ${object}`), { code: 'RECORD_NOT_FOUND', status: 404 });
            }
            return fakeDelete(object, options);
        };
        // A sibling terminal write's prune read the same overflow and deleted
        // `run_r2` between this prune's read and its delete.
        const fakeFind = engine.find.bind(engine);
        engine.find = async (object, options) => {
            const out = await fakeFind(object, options);
            if ((options as any)?.where?.flow_name === 'busy_flow') engine.rows.delete('run_r2');
            return out;
        };

        const logger = createTestLogger();
        const warn = vi.fn();
        logger.warn = warn;
        const store = new ObjectStoreSuspendedRunStore(engine, logger, { maxTerminalRunsPerFlow: 3 });
        await store.recordTerminal(terminalRecord(6));

        expect(warn).not.toHaveBeenCalled();
        // r3 and r1 are pruned too: the missing r2 did not stop the loop.
        expect((await seed.listHistory('busy_flow', 10)).map((r) => r.runId)).toEqual(['r6', 'r5', 'r4']);
    });

    it('[#38303] terminal writes of one flow that finish together run one prune, not one per write over the same overflow', async () => {
        const engine = createFakeEngine();
        const seed = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 0 });
        for (let n = 1; n <= 10; n++) await seed.recordTerminal(terminalRecord(n));

        let deletes = 0;
        let notFound = 0;
        const fakeDelete = engine.delete!.bind(engine);
        engine.delete = async (object, options) => {
            deletes += 1;
            const id = (options as any)?.where?.id;
            if (typeof id === 'string' && !engine.rows.has(id)) {
                notFound += 1;
                throw Object.assign(new Error(`Record ${id} not found in ${object}`), { code: 'RECORD_NOT_FOUND', status: 404 });
            }
            return fakeDelete(object, options);
        };
        const logger = createTestLogger();
        const warn = vi.fn();
        logger.warn = warn;
        const store = new ObjectStoreSuspendedRunStore(engine, logger, { maxTerminalRunsPerFlow: 3 });
        // Twenty runs of one flow finish together, as a bulk import's do.
        await Promise.all(Array.from({ length: 20 }, (_, i) => store.recordTerminal(terminalRecord(11 + i))));

        expect((await seed.listHistory('busy_flow', 100)).map((r) => r.runId)).toEqual(['r30', 'r29', 'r28']);
        // 27 rows over the cap, each deleted once: no write repeats a sibling's delete.
        expect(notFound).toBe(0);
        expect(deletes).toBe(27);
        expect(warn).not.toHaveBeenCalled();
    });

    it('[#38303] a prune delete failing for any other reason still reaches the warn', async () => {
        const engine = createFakeEngine();
        const seed = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 0 });
        for (let n = 1; n <= 4; n++) await seed.recordTerminal(terminalRecord(n));
        engine.delete = async () => {
            throw Object.assign(new Error('connection reset'), { code: 'DRIVER_ERROR' });
        };
        const logger = createTestLogger();
        const warn = vi.fn();
        logger.warn = warn;
        const store = new ObjectStoreSuspendedRunStore(engine, logger, { maxTerminalRunsPerFlow: 3 });
        await store.recordTerminal(terminalRecord(5));
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain('overflow prune failed');
    });

    it('bounds steps_json bytes by dropping the oldest steps first', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const bigMessage = 'x'.repeat(30 * 1024);
        await store.recordTerminal(terminalRecord(1, {
            steps: [
                { nodeId: 'old1', nodeType: 'script', status: 'failure', startedAt: 't', error: { code: 'E', message: bigMessage } },
                { nodeId: 'old2', nodeType: 'script', status: 'failure', startedAt: 't', error: { code: 'E', message: bigMessage } },
                { nodeId: 'old3', nodeType: 'script', status: 'failure', startedAt: 't', error: { code: 'E', message: bigMessage } },
                { nodeId: 'last', nodeType: 'script', status: 'failure', startedAt: 't', error: { code: 'E', message: 'the real reason' } },
            ],
        }));
        const row = engine.rows.get('run_r1');
        expect(row.steps_json.length).toBeLessThanOrEqual(64 * 1024);
        const kept = (await store.loadTerminal('r1'))!.steps!;
        expect(kept.length).toBeLessThan(4);
        expect(kept[kept.length - 1].nodeId).toBe('last'); // the tail survives
    });
});

// ─── What a terminal row does NOT say (#15336) ───────────────────────────────

/**
 * [#15336] Two declaration-truth residues of #13909 / #13937, each pinned by
 * the SHAPE that falsifies the sentence rather than by the sentence.
 *
 *  1. ⭐ `variables_json`'s presence discriminator holds ONE WAY. The object
 *     declared presence and "this run had a pause its resume consumed" as
 *     equivalent; the reverse fails for a run that stranded, was restored and
 *     then finished. `recordTerminal` upserts the SAME `run_<id>` row with all
 *     four snapshot columns explicitly NULL — deliberately, so "restorable"
 *     cannot outlive the condition — which leaves that row byte-identical, in
 *     those columns, to the row of a run that never paused at all. The second
 *     test measures that indistinguishability directly, so the claim is not
 *     "the column is null" but "no reader can recover the difference".
 *  2. ⭐ A snapshot rebuilt FROM A ROW does not carry the step log as of the
 *     pause. `steps` are the one field `deserializeConsumedSuspension` takes
 *     from the row's own `steps_json` rather than from the snapshot, and that
 *     column holds the WHOLE run's compacted log — the failed attempt
 *     included. Only the engine's process-local journal trims back to the step
 *     count at the pause, and that trimmed array is never persisted.
 *
 * ⛔ Neither is a behaviour change: both shapes are the ruled design (a
 * restored run MUST clear what it carried; the terminal row's step log MUST
 * keep the failure). What was wrong was the text, and these pins are what stop
 * the corrected text from decaying back.
 */
describe('ObjectStoreSuspendedRunStore — what a terminal row does NOT say (#15336)', () => {
    /** The pause a strand's resume consumed — two steps, as of the pause. */
    const pauseSnapshot = (): SuspendedRun => ({
        runId: 'strandy',
        flowName: 'busy_flow',
        nodeId: 'hold',
        nodeType: 'hold',
        variables: { approved: true },
        steps: [
            { nodeId: 'start', nodeType: 'start', status: 'success', startedAt: '2026-01-01T00:00:01.000Z' },
            { nodeId: 'hold', nodeType: 'hold', status: 'success', startedAt: '2026-01-01T00:00:02.000Z' },
        ],
        context: { object: 'crm_deal', tenantId: 'org_1' } as any,
        startedAt: '2026-01-01T00:00:00.000Z',
        startTime: 1735689600000,
        correlation: 'areq_9',
    });

    /** The step log `recordLog` hands the store: the pause's steps AND the
     *  failed attempt that ran after the resume consumed it. */
    const wholeRunSteps = (): RunRecord['steps'] => [
        ...pauseSnapshot().steps,
        {
            nodeId: 'tail', nodeType: 'script', status: 'failure',
            startedAt: '2026-01-01T00:00:03.000Z',
            error: { code: 'TAIL_FAILED', message: 'tail exploded' },
        },
    ];

    /** The strand: a resume consumed the pause, then a downstream node threw. */
    const strandRecord = (): RunRecord => ({
        runId: 'strandy',
        flowName: 'busy_flow',
        status: 'failed',
        startedAt: '2026-01-01T00:00:00.000Z',
        error: 'tail exploded',
        // The PAUSE node, not the node that threw (#13937).
        nodeId: 'hold',
        steps: wholeRunSteps(),
        consumedSuspension: pauseSnapshot(),
    });

    it('writes the snapshot on the strand, then CLEARS all four columns when the restored run finishes', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        await store.recordTerminal(strandRecord());
        const stranded = engine.rows.get('run_strandy');
        // Positive control for the nulls below: the row really did carry a
        // restorable snapshot, in all four columns, before the second write.
        expect(typeof stranded.variables_json).toBe('string');
        expect(stranded.node_type).toBe('hold');
        expect(stranded.correlation).toBe('areq_9');
        expect((await store.loadTerminal('strandy'))!.consumedSuspension).toBeDefined();

        // …an operator restores it, the run resumes and this time it finishes.
        await store.recordTerminal({
            runId: 'strandy',
            flowName: 'busy_flow',
            status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z',
            steps: wholeRunSteps(),
        });

        // The SAME row — an upsert, not a second history row.
        expect(engine.rows.size).toBe(1);
        const finished = engine.rows.get('run_strandy');
        expect(finished.variables_json).toBeNull();
        expect(finished.context_json).toBeNull();
        expect(finished.screen_json).toBeNull();
        expect(finished.node_type).toBeNull();
        expect(finished.correlation).toBeNull();

        const reread = (await store.loadTerminal('strandy'))!;
        expect(reread.status).toBe('completed');
        expect(reread.consumedSuspension).toBeUndefined();
        // Not the drop notice either: the snapshot was not too big, it is gone
        // because the run that carried it moved on.
        expect(reread.consumedSuspensionDropped).toBeUndefined();
    });

    it('⛔ leaves that row indistinguishable from a run that NEVER paused — the direction the column cannot answer', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        // A run that stranded, was restored, and finished.
        await store.recordTerminal(strandRecord());
        await store.recordTerminal({
            runId: 'strandy', flowName: 'busy_flow', status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z', steps: wholeRunSteps(),
        });
        // A run that never paused at all, same flow, same shape of log.
        await store.recordTerminal({
            runId: 'plain', flowName: 'busy_flow', status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z', steps: wholeRunSteps(),
        });

        const columns = (id: string) => {
            const row = engine.rows.get(id);
            return {
                variables_json: row.variables_json, context_json: row.context_json,
                screen_json: row.screen_json, node_type: row.node_type, correlation: row.correlation,
            };
        };
        // The whole finding, in one assertion: the row of a run that DID have a
        // consumed suspension and the row of one that never had any are equal
        // across every column the discriminator is read from.
        expect(columns('run_strandy')).toEqual(columns('run_plain'));
        // Firing control — the same comparison DOES separate them while the
        // snapshot is still on the row, so the equality above is a measurement
        // and not a comparison of two things this helper cannot see.
        const engine2 = createFakeEngine();
        const store2 = new ObjectStoreSuspendedRunStore(engine2, createTestLogger());
        await store2.recordTerminal(strandRecord());
        await store2.recordTerminal({
            runId: 'plain', flowName: 'busy_flow', status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z', steps: wholeRunSteps(),
        });
        const columns2 = (id: string) => {
            const row = engine2.rows.get(id);
            return {
                variables_json: row.variables_json, context_json: row.context_json,
                screen_json: row.screen_json, node_type: row.node_type, correlation: row.correlation,
            };
        };
        expect(columns2('run_strandy')).not.toEqual(columns2('run_plain'));
    });

    it('rebuilds a row snapshot with the WHOLE run\'s step log — ⛔ not the steps as of the pause', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(strandRecord());

        const rebuilt = (await store.loadTerminal('strandy'))!.consumedSuspension!;
        // Positive control: the rebuild IS the snapshot's — every field that
        // comes from the four snapshot columns round-trips.
        expect(rebuilt.nodeId).toBe('hold');
        expect(rebuilt.nodeType).toBe('hold');
        expect(rebuilt.correlation).toBe('areq_9');
        expect(rebuilt.variables).toEqual({ approved: true });

        // `steps` alone do not: they are the terminal row's log, so the failed
        // attempt the pause never saw comes back inside the "snapshot".
        expect(rebuilt.steps).toEqual(wholeRunSteps());
        expect(rebuilt.steps).not.toEqual(pauseSnapshot().steps);
        expect(rebuilt.steps.map((s) => s.nodeId)).toContain('tail');
    });
});

// ─── Trigger attribution columns (#7533) ─────────────────────────────────────
//
// The defect was information dropped ON THE WAY TO THE ROW, so these assertions
// read the persisted CELL (`engine.rows.get(...)`) and not just what
// `loadTerminal` hands back — a mapper that never wrote the column but happened
// to reconstruct the value would pass the second and fail the first. They live
// in this file, against this file's fake engine, deliberately: it is the double
// that owns the `sys_automation_run` row shape.
describe('ObjectStoreSuspendedRunStore — trigger attribution columns (#7533)', () => {
    it('writes trigger kind, object and record id as COLUMNS on a terminal row', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(1, {
            triggerType: 'record-after-update',
            triggerObject: 'crm_deal',
            triggerRecordId: 'deal_42',
        }));

        // The persisted cells — what an operator's `WHERE trigger_record_id =`
        // actually filters on. Buried in a JSON blob these would be readable
        // and unqueryable, which is the distinction #4354 drew for the count
        // columns two groups up.
        const row = engine.rows.get('run_r1');
        expect(row.trigger_type).toBe('record-after-update');
        expect(row.trigger_object).toBe('crm_deal');
        expect(row.trigger_record_id).toBe('deal_42');
    });

    it('round-trips them back through loadTerminal', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(2, {
            triggerType: 'schedule',
        }));

        const back = (await store.loadTerminal('r2'))!;
        expect(back.triggerType).toBe('schedule');
        // Absent stays absent — never coerced to '' on the way out.
        expect(back.triggerObject).toBeUndefined();
        expect(back.triggerRecordId).toBeUndefined();
    });

    it('writes NULL — not empty string — for a record-less trigger kind', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(3, { triggerType: 'schedule' }));

        const row = engine.rows.get('run_r3');
        expect(row.trigger_type).toBe('schedule');
        expect(row.trigger_record_id).toBeNull();
        expect(row.trigger_object).toBeNull();
    });

    it('a pre-#7533 record (no trigger fields) writes nulls and reads back undefined', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(4));

        expect(engine.rows.get('run_r4').trigger_type).toBeNull();
        const back = (await store.loadTerminal('r4'))!;
        expect(back.triggerType).toBeUndefined();
    });

    it('a PAUSED row carries the columns too, from the run context', async () => {
        // A suspended run is a `sys_automation_run` row as well. Leaving these
        // null on paused rows would make "which runs did this record provoke?"
        // answer for finished runs and silently omit the in-flight ones — a
        // partial answer that reads as a complete one.
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const run = baseRun();
        run.context = {
            event: 'record-after-create', object: 'crm_deal',
            record: { id: 'd1', amount: 100 }, userId: 'u1',
        } as never;

        await store.save(run);

        const row = engine.rows.get('run_abc');
        expect(row.status).toBe('paused');
        expect(row.trigger_type).toBe('record-after-create');
        expect(row.trigger_object).toBe('crm_deal');
        expect(row.trigger_record_id).toBe('d1');
    });

    it('the columns let the runs of a flow be filtered by the record that caused them', async () => {
        // The reverse-correlation read, exercised through the engine's own
        // `find` rather than asserted as a shape: two runs of one flow, two
        // records, one filter.
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(5, {
            triggerType: 'record-after-update', triggerObject: 'crm_deal', triggerRecordId: 'deal_A',
        }));
        await store.recordTerminal(terminalRecord(6, {
            triggerType: 'record-after-update', triggerObject: 'crm_deal', triggerRecordId: 'deal_B',
        }));

        const hits = await engine.find('sys_automation_run', {
            where: { trigger_object: 'crm_deal', trigger_record_id: 'deal_B' },
        });
        expect(hits).toHaveLength(1);
        expect(hits[0].id).toBe('run_r6');
    });
});

// ─── Organization attribution on the row (cloud#1395, fixed by #10101) ───────
//
// The finding this group started as was measured from UNDER the wall, on a
// walled single-database HotCRM SaaS boot (cloud#1338's
// `verify-hotcrm-saas.mjs`, check `a4`): `sys_automation_run` carried
// `organization_id = NULL` on 31 of 31 rows while every one of them described
// a record owned by a specific customer — on a boot where `sys_audit_log`
// (1669 rows) was correctly attributed. That negative control is the whole
// reason it was a defect and not "platform tables do not carry an
// organization". #10101 promoted the audit writer's subject-first resolution
// to the shared platform-row resolver (`@objectstack/metadata-core`, the
// cloud#1395 Option A ruling) and this store now stamps through it; the
// assertions below specify that behaviour, fallback directions included.
//
// These assertions read the persisted CELL for the same reason the #7533 group
// above does: the column is what a wall filters on, and what an inbox query
// filters by. A value that round-trips through the mapper but never reaches the
// cell is invisible to both.
describe('ObjectStoreSuspendedRunStore — organization attribution (cloud#1395)', () => {
    it('takes the organization from the DECLARED `tenantId`, and reads no other spelling', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        await store.save({ ...baseRun(), context: { object: 'crm_deal', tenantId: 'org_1' } as any });
        expect(engine.rows.get('run_abc').organization_id).toBe('org_1');
    });

    it('⛔ does NOT read a `context.organizationId` — the key is undeclared and has no producer', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        // `AutomationContext` declares `tenantId` and not `organizationId`, and
        // no trigger surface writes the latter. A consumer-side alias for it
        // would be a second de-facto contract (PD #12) — and was worse than
        // inert here, because the only test covering this column fed it, so the
        // column's sole coverage exercised a path production cannot reach.
        // Falsifiability: restore the alias limb in `serialize()` and this goes
        // red, which is the point of asserting the ABSENCE rather than trusting
        // the removal.
        await store.save({ ...baseRun(), context: { object: 'crm_deal', organizationId: 'org_1' } as any });
        expect(engine.rows.get('run_abc').organization_id).toBeNull();
    });

    // PROMOTED (#10101) — this was the cloud#1395 PINNED DEFECT ('a tenant-less
    // trigger context persists organization_id = NULL beside a record that HAS
    // an organization'), rewritten per its own instruction the moment the write
    // side was fixed: the assertion now specifies the ruled behaviour. Its
    // sibling pins — cloud's `hotcrm-multitenant.acceptance.ts` suite and check
    // `a4` in `verify-hotcrm-saas.mjs` — carry the same promote-never-repair
    // instruction and follow at the next `.objectstack-sha` bump (tracked on
    // cloud#1395).
    it('PROMOTED (was the cloud#1395 pin): a tenant-less trigger context resolves organization_id from the SUBJECT record', async () => {
        const engine = createFakeEngine({
            crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        // The shape a schedule / time-relative / api trigger produces: a real
        // triggering record, carrying its own `organization_id`, and no tenant
        // on the context — every run those triggers produce, by construction.
        await store.save({
            ...baseRun(),
            context: { object: 'crm_deal', record: { id: 'd1', organization_id: 'org_1' } } as any,
        });

        const row = engine.rows.get('run_abc');
        expect(row.trigger_record_id, 'the row names the record it is about').toBe('d1');
        // …and now stores that record's organization. Both halves asserted
        // together: the value alone would be satisfiable by a row that
        // describes nothing.
        expect(row.organization_id, 'the cloud#1395 Option A ruling: subject first').toBe('org_1');
    });

    it('the SUBJECT record beats the acting tenant when both are present (actor context is the fallback, never the primary)', async () => {
        const engine = createFakeEngine({
            crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        // A member of A and B, active in B, whose flow touches an A record —
        // the `group`-posture shape where actor-first measurably misfiles.
        await store.save({
            ...baseRun(),
            context: {
                object: 'crm_deal', tenantId: 'org_actor',
                record: { id: 'd1', organization_id: 'org_subject' },
            } as any,
        });
        expect(engine.rows.get('run_abc').organization_id).toBe('org_subject');
    });

    it('the acting-context fallback still stands: no record, no org column, or no schema access each keep tenantId', async () => {
        // ① trigger carries no record (a plain scheduled sweep has no ONE
        // subject — fabricating one stays vetoed, cloud#1395 Option C)
        const noRecord = createFakeEngine({ crm_deal: { fields: { id: {}, organization_id: {} } } });
        await new ObjectStoreSuspendedRunStore(noRecord, createTestLogger()).save({
            ...baseRun(), context: { object: 'crm_deal', tenantId: 'org_1' } as any,
        });
        expect(noRecord.rows.get('run_abc').organization_id).toBe('org_1');

        // ② the object has no organization of its own (single-tenant shape)
        const noColumn = createFakeEngine({ crm_deal: { fields: { id: {}, amount: {} } } });
        await new ObjectStoreSuspendedRunStore(noColumn, createTestLogger()).save({
            ...baseRun(),
            context: { object: 'crm_deal', tenantId: 'org_1', record: { id: 'd1', amount: 100 } } as any,
        });
        expect(noColumn.rows.get('run_abc').organization_id).toBe('org_1');

        // ③ an engine double with no getSchema at all (the pre-#10101 fake
        // shape) — the resolver degrades to null and the fallback answers
        const noSchema = createFakeEngine();
        await new ObjectStoreSuspendedRunStore(noSchema, createTestLogger()).save({
            ...baseRun(),
            context: { object: 'crm_deal', tenantId: 'org_1', record: { id: 'd1', organization_id: 'org_2' } } as any,
        });
        expect(noSchema.rows.get('run_abc').organization_id).toBe('org_1');
    });

    it('tenant-less AND subject-less stays NULL — Option C (fabricating an acting org) remains vetoed', async () => {
        const engine = createFakeEngine({ crm_deal: { fields: { id: {}, organization_id: {} } } });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save({ ...baseRun(), context: { object: 'crm_deal' } as any });
        expect(engine.rows.get('run_abc').organization_id).toBeNull();
    });

    it('⛔ pins the sys_api_key divergence: the stamp column is the DECLARED active_organization_id, not the wall', async () => {
        // The credential table: unwalled by necessity (`enabled: false`,
        // #8287) while its rows are still ABOUT one organization under
        // `tenancy.organizationField` (commit 7901b2dd2). A flow triggered by an api-key
        // record must file its run under the org the key authenticates into —
        // limb 0 of the shared resolver, winning over the ADR-0066 opt-out.
        const engine = createFakeEngine({
            sys_api_key: {
                tenancy: { enabled: false, organizationField: 'active_organization_id' },
                fields: { id: {}, name: {}, user_id: {}, active_organization_id: {}, revoked: {} },
            },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save({
            ...baseRun(),
            context: {
                object: 'sys_api_key',
                record: { id: 'key1', name: 'ci', active_organization_id: 'org_key' },
            } as any,
        });
        expect(engine.rows.get('run_abc').organization_id).toBe('org_key');
    });

    it('recordTerminal resolves the SUBJECT organization from the trigger-record snapshot, with the acting tenant as fallback', async () => {
        const engine = createFakeEngine({
            crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        // Subject resolvable → subject org, even beside an acting tenant.
        await store.recordTerminal({
            runId: 'r1', flowName: 'f', status: 'completed', startedAt: '2026-01-01T00:00:00.000Z',
            organizationId: 'org_actor',
            triggerType: 'record-after-update', triggerObject: 'crm_deal', triggerRecordId: 'd1',
            triggerRecord: { id: 'd1', organization_id: 'org_subject' },
        } as RunRecord);
        expect(engine.rows.get('run_r1').organization_id).toBe('org_subject');

        // No snapshot (a plain scheduled sweep) → the acting-context fallback.
        await store.recordTerminal({
            runId: 'r2', flowName: 'f', status: 'completed', startedAt: '2026-01-01T00:00:00.000Z',
            organizationId: 'org_actor', triggerType: 'schedule',
        } as RunRecord);
        expect(engine.rows.get('run_r2').organization_id).toBe('org_actor');

        // Neither → NULL, never a fabricated value.
        await store.recordTerminal({
            runId: 'r3', flowName: 'f', status: 'completed', startedAt: '2026-01-01T00:00:00.000Z',
            triggerType: 'schedule',
        } as RunRecord);
        expect(engine.rows.get('run_r3').organization_id).toBeNull();
    });

    it('end to end: a tenant-less engine run lands a terminal history row carrying the SUBJECT organization', async () => {
        // Pins the engine → store handoff itself (`recordLog` copying the
        // context's trigger-record snapshot and acting tenant onto the
        // RunRecord), not just the store's resolution over a hand-built record.
        const engine = createFakeEngine({
            crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const e = new AutomationEngine(createTestLogger(), store);
        e.registerFlow('attr_flow', {
            name: 'attr_flow', label: 'Attribution Flow', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
        });
        const result = await e.execute('attr_flow', {
            // the schedule / time-relative shape: a subject record, no tenant
            object: 'crm_deal', event: 'record-after-update',
            record: { id: 'd9', organization_id: 'org_1', amount: 5 },
        } as any);
        expect(result.success).toBe(true);
        // recordTerminal is fire-and-forget off the terminal recordLog — give
        // the microtask queue one turn to land the row.
        await new Promise((r) => setImmediate(r));
        const terminal = [...engine.rows.values()].find((r) => r.status === 'completed');
        expect(terminal, 'a terminal history row landed').toBeTruthy();
        expect(terminal.trigger_record_id).toBe('d9');
        expect(terminal.organization_id).toBe('org_1');
    });

    it('a run’s paused row and its terminal row agree by construction (same inputs, same precedence)', async () => {
        const engine = createFakeEngine({
            crm_deal: { fields: { id: {}, amount: {}, organization_id: {} } },
        });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        const context = { object: 'crm_deal', record: { id: 'd1', organization_id: 'org_1' } };

        await store.save({ ...baseRun(), context: context as any });
        await store.recordTerminal({
            runId: 'abc2', flowName: 'approval_flow', status: 'completed',
            startedAt: '2026-01-01T00:00:00.000Z',
            triggerType: 'record-after-update', triggerObject: context.object,
            triggerRecordId: 'd1', triggerRecord: context.record,
        } as RunRecord);

        expect(engine.rows.get('run_abc').organization_id).toBe('org_1');
        expect(engine.rows.get('run_abc2').organization_id).toBe('org_1');
    });
});

/**
 * [#14333] The PRODUCTION conditional advance — `ObjectStoreSuspendedRunStore`,
 * against the counting `multi` fake engine above.
 *
 * ## Why this suite exists
 *
 * The engine-side pin (`concurrent-replica-resume-race.test.ts`) drives two
 * `AutomationEngine`s over one `InMemorySuspendedRunStore`, which proves the
 * engine asks the store and honours the answer. It says NOTHING about the store
 * every production deployment actually runs. Measured, on the branch before
 * this suite existed: deleting `multi: true` from `claimSuspension`'s one
 * `delete` call left every test green — while against a running server that
 * spelling is the dispatch `reject` verdict, which throws, which `claimAdvance`
 * turns into `STORE_UNAVAILABLE` on EVERY resume. A one-token regression that
 * refuses every production resume must not be able to pass.
 *
 * So the spelling is asserted through the producer's own predicate
 * (`assertEngineDeleteDispatch`, wired into `createFakeEngine` above and read
 * directly below), not by matching a literal token: a test that greps for
 * `multi: true` pins the characters, this pins the DECISION `ObjectQL.delete`
 * will make about the same options bag.
 */
describe('#14333 ObjectStoreSuspendedRunStore.claimSuspension — the production conditional advance', () => {
    /** A paused row for `run_abc`, parked at `approve_step` / `areq_1`. */
    const parkRun = async (store: ObjectStoreSuspendedRunStore, over: Partial<SuspendedRun> = {}) => {
        await store.save({ ...baseRun(), ...over });
    };

    it('spells the compare-and-set the way ObjectQL dispatches to deleteMany, not the by-id route', async () => {
        const engine = createFakeEngine();
        const seen: any[] = [];
        const spy = { ...engine, async delete(object: string, options: any) {
            seen.push(options);
            return engine.delete!(object, options);
        } } as SuspendedRunStoreEngine & { rows: Map<string, any> };
        const store = new ObjectStoreSuspendedRunStore(spy, createTestLogger());
        await parkRun(store);

        expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step', correlation: 'areq_1' }))
            .toBe('claimed');

        // [#15832] TWO calls now, and the first one is not a claim: the
        // capability probe runs once per store instance BEFORE anything is
        // consumed. `suspended-run-claim-probe.test.ts` owns what it is and
        // what it may cost; here it is only skipped past so this case keeps
        // asserting the same thing it always did about the CLAIM.
        expect(seen).toHaveLength(2);
        const claim = seen[1];
        // The condition really is carried: id AND the parking, not id alone.
        expect(claim.where).toEqual({ id: 'run_abc', node_id: 'approve_step', correlation: 'areq_1' });
        // THE decision, taken by the producer's predicate over the very options
        // bag the store built. `by-id` would bind only the primary key and
        // silently discard the condition; `reject` is what a missing `multi`
        // produces, and it THROWS in a running server.
        expect(assertEngineDeleteDispatch(claim)).toEqual({ kind: 'multi' });
        // …and it actually removed the row.
        expect(engine.rows.has('run_abc')).toBe(false);
    });

    it('omits `correlation` from the condition when the caller has none, and still takes the multi route', async () => {
        const engine = createFakeEngine();
        const seen: any[] = [];
        const spy = { ...engine, async delete(object: string, options: any) {
            seen.push(options);
            return engine.delete!(object, options);
        } } as SuspendedRunStoreEngine & { rows: Map<string, any> };
        const store = new ObjectStoreSuspendedRunStore(spy, createTestLogger());
        await parkRun(store, { correlation: undefined });

        expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step' })).toBe('claimed');
        // [#15832] `seen[0]` is the one-time capability probe; the claim is next.
        expect(seen[1].where).toEqual({ id: 'run_abc', node_id: 'approve_step' });
        expect(assertEngineDeleteDispatch(seen[1])).toEqual({ kind: 'multi' });
    });

    it('maps the affected-row COUNT to the outcome: 1 is claimed, 0 is lost', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await parkRun(store);

        // One row matches the whole condition.
        expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step', correlation: 'areq_1' }))
            .toBe('claimed');
        // The row is gone, so the second claim matches nothing.
        expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step', correlation: 'areq_1' }))
            .toBe('lost');
    });

    it('a row that MOVED to another node is lost, not claimed — the row still exists', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await parkRun(store, { nodeId: 'second_step', correlation: 'areq_2' });

        // A replica still holding the earlier parking claims against it.
        expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step', correlation: 'areq_1' }))
            .toBe('lost');
        // ⛔ And the winner's parking is intact: an existence-only consume would
        // have deleted the row that another replica is standing on.
        expect(engine.rows.has('run_abc')).toBe(true);
        expect(engine.rows.get('run_abc').node_id).toBe('second_step');
    });

    it('a row re-parked at the SAME node with a new correlation is lost (the map re-entry shape)', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await parkRun(store, { nodeId: 'items', correlation: 'map:child_2' });

        expect(await store.claimSuspension('run_abc', { nodeId: 'items', correlation: 'map:child_1' }))
            .toBe('lost');
        expect(engine.rows.has('run_abc')).toBe(true);
        expect(engine.rows.get('run_abc').correlation).toBe('map:child_2');
    });

    it('an engine with no delete() answers unsupported, and says so ONCE per store', async () => {
        const engine = createFakeEngine();
        const noDelete = { find: engine.find, insert: engine.insert, update: engine.update } as SuspendedRunStoreEngine;
        const lines: string[] = [];
        const store = new ObjectStoreSuspendedRunStore(noDelete, { warn: (m: string) => lines.push(m) } as any);

        for (let i = 0; i < 3; i++) {
            expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step' })).toBe('unsupported');
        }
        // Once per STORE, not once per call: the composition cannot express the
        // condition for the life of the process, so repeating it every resume
        // is repetition of a permanent fact.
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('no cross-replica advance guarantee');
        expect(lines[0]).toContain('engine has no delete()');
    });

    it('a multi-row result that is not a COUNT answers unsupported, and says so ONCE per store', async () => {
        const engine = createFakeEngine();
        // A driver whose many-row delete resolves something other than a number:
        // "did I win?" has no answer to read, so the store must not guess.
        const nonCounting = { ...engine, async delete() { return true; } } as SuspendedRunStoreEngine;
        const lines: string[] = [];
        const store = new ObjectStoreSuspendedRunStore(nonCounting, { warn: (m: string) => lines.push(m) } as any);

        for (let i = 0; i < 3; i++) {
            expect(await store.claimSuspension('run_abc', { nodeId: 'approve_step' })).toBe('unsupported');
        }
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('not an affected-row count');
        expect(lines[0]).toContain('no cross-replica advance guarantee');
    });

    // ── End to end: two engines over ONE ObjectStoreSuspendedRunStore ────────
    //
    // The engine-side pin runs over the in-memory store. This is the same race
    // driven through the store production actually uses, so the predicate
    // spelling, the count mapping and the engine's fold are exercised together.

    const RACE_FLOW = {
        name: 'expense_approval',
        label: 'Expense approval',
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'lv1', type: 'approval_level', label: 'Department head' },
            { id: 'notify', type: 'notify_action', label: 'Notify finance' },
            { id: 'lv2', type: 'approval_level', label: 'General manager' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'lv1' },
            { id: 'e2', source: 'lv1', target: 'notify' },
            { id: 'e3', source: 'notify', target: 'lv2' },
            { id: 'e4', source: 'lv2', target: 'end' },
        ],
    } as any;

    function raceReplica(store: ObjectStoreSuspendedRunStore, opened: string[], fired: string[]) {
        const engine = new AutomationEngine(createTestLogger(), store);
        engine.registerNodeExecutor({
            type: 'approval_level',
            descriptor: defineActionDescriptor({
                type: 'approval_level', version: '1.0.0', name: 'Approval level',
                supportsPause: true, resumeAuthority: 'service',
            }),
            async execute(node) {
                opened.push(node.id);
                return { success: true, suspend: true, correlation: `req_${node.id}` };
            },
        });
        engine.registerNodeExecutor({
            type: 'notify_action',
            descriptor: defineActionDescriptor({ type: 'notify_action', version: '1.0.0', name: 'Notify' }),
            async execute(node) { fired.push(node.id); return { success: true }; },
        });
        engine.registerFlow('expense_approval', RACE_FLOW);
        return engine;
    }

    it('two engines over ONE durable store advance a raced run exactly once', async () => {
        const dataEngine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(dataEngine, createTestLogger());
        const opened: string[] = [];
        const fired: string[] = [];
        const a = raceReplica(store, opened, fired);
        const b = raceReplica(store, opened, fired);

        const runId = (await a.execute('expense_approval')).runId!;
        expect(opened).toEqual(['lv1']);

        const both = await Promise.all([
            a.resume(runId, { [RESUME_AUTHORITY_SERVICE]: true } as any),
            b.resume(runId, { [RESUME_AUTHORITY_SERVICE]: true } as any),
        ]);

        // The observable effect, through the production store: one advance.
        expect(fired).toEqual(['notify']);
        expect(opened).toEqual(['lv1', 'lv2']);
        expect(both.filter((r) => r.success)).toHaveLength(1);
        const loser = both.find((r) => !r.success)!;
        expect(loser.code).toBe('RESUME_IN_PROGRESS');
        expect(loser.status).toBeUndefined();
        // The winner's new parking survived the loser's claim.
        expect(dataEngine.rows.get(runId).node_id).toBe('lv2');
    });

    it('a claim that THROWS refuses the resume as STORE_UNAVAILABLE and says only what it knows', async () => {
        const dataEngine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(dataEngine, createTestLogger());
        const opened: string[] = [];
        const fired: string[] = [];
        const engine = raceReplica(store, opened, fired);
        const runId = (await engine.execute('expense_approval')).runId!;

        (store as any).claimSuspension = async () => { throw new Error('sqlite: database is locked'); };
        const refused = await engine.resume(runId, { [RESUME_AUTHORITY_SERVICE]: true } as any);

        expect(refused.success).toBe(false);
        // Unknown, never "gone for good" (#4420) — the same call is expected to
        // work once the store recovers.
        expect(refused.code).toBe('STORE_UNAVAILABLE');
        expect(refused.status).toBeUndefined();
        // ⛔ It must NOT assert the suspension was not consumed: a throw can
        // arrive after a committed delete. It states what it knows and hands
        // the ambiguity to a retry.
        expect(refused.error).toContain('this resume did NOT continue the run');
        expect(refused.error).toContain('UNKNOWN');
        expect(refused.error).not.toContain('the suspension was NOT consumed');
        // Nothing ran, and the run is still parked for that retry.
        expect(fired).toEqual([]);
        expect(opened).toEqual(['lv1']);
        expect(dataEngine.rows.get(runId).node_id).toBe('lv1');
    });
});

/**
 * #15223 — the persisted terminal-status distinction.
 *
 * `RunRecord.status` declared two members (`'completed' | 'failed'`) while
 * `recordLog`'s own terminal predicate admitted four and `ExecutionStatus`
 * (`@objectstack/spec`) declared them all. Both ends of this store folded to
 * match the narrower declaration — the write mapped everything that was not
 * `completed` to `failed`, the read mapped everything that was not `failed`
 * to `completed` — so a cancelled run's distinction was not merely unshown:
 * it was **destroyed at write time**, and no later fix could recover it for a
 * row already stored.
 *
 * ⭐ The property, and the reason every assertion below reads through a
 * SECOND store over the same rows: the defect is invisible in-process.
 * `getRun` prefers the in-memory ring entry, which has always said
 * `cancelled`; only a restart (or a ring eviction) makes the row answer. An
 * in-process assertion cannot see this and would have stayed green throughout.
 *
 * The three surfaces a restart moved, pinned here together because the fold
 * lived at one site and surfaced at all three: `getRun`, `listRuns` (including
 * its wire-exposed `?status=` filter, #7359) and `listHistory`.
 */
describe('ObjectStoreSuspendedRunStore — the persisted terminal status distinction (#15223)', () => {
    /** Land the fire-and-forget `recordTerminal` off the terminal `recordLog`. */
    const settle = () => new Promise((r) => setImmediate(r));

    it('⭐ a CANCELLED run still reads `cancelled` from a process that never saw the cancel', async () => {
        const table = createFakeEngine();
        const freshStore = () => new ObjectStoreSuspendedRunStore(table, createTestLogger());

        // Replica A parks the run, then an operator ends it deliberately
        // (`cancelRun`, ADR-0044).
        const a = pausableEngine(freshStore());
        const paused = await a.execute('approval_flow');
        const runId = paused.runId!;
        expect(await a.cancelRun(runId, 'submitter withdrew')).toBe(true);
        await settle();

        // In-process this has always worked — it is the ring entry answering.
        expect((await a.getRun(runId))?.status).toBe('cancelled');

        // ⭐ The ROW, which is the whole of what a restart leaves behind. This
        // said `failed` before the write-side fold was removed, and nothing
        // downstream could have recovered the cancellation from it.
        expect(table.rows.get(`run_${runId}`)?.status).toBe('cancelled');

        // ⭐ …and a fresh process over the same rows — empty ring, new store —
        // now answers what the operator actually did, on both read surfaces.
        const b = pausableEngine(freshStore());
        expect((await b.getRun(runId))?.status).toBe('cancelled');
        expect((await b.listRuns('approval_flow')).find(r => r.id === runId)?.status).toBe('cancelled');

        // The wire's `?status=` filter (#7359) reads the same resolved status,
        // so it stops answering the opposite of the truth: the cancelled run
        // used to be what `?status=failed` returned and `?status=cancelled`
        // could not return at all.
        expect((await b.listRuns('approval_flow', { status: 'cancelled' })).map(r => r.id)).toEqual([runId]);
        expect(await b.listRuns('approval_flow', { status: 'failed' })).toEqual([]);
    });

    it('all four terminal members round-trip through the ROW — and none is filtered out of the history', async () => {
        const table = createFakeEngine();
        const writer = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        // `timed_out` has no engine path producing it today, so the store's own
        // contract is where it can be measured at all — which is exactly why
        // the vocabulary is declared once and asserted here rather than
        // inferred from whatever the engine happens to emit.
        const members = ['completed', 'failed', 'cancelled', 'timed_out'] as const;
        for (const [i, status] of members.entries()) {
            await writer.recordTerminal(terminalRecord(i + 1, { status, flowName: 'four_flow' }));
        }

        // The stored bytes carry the distinction — one row per member.
        expect(members.map(s => [...table.rows.values()].filter(r => r.status === s).length)).toEqual([1, 1, 1, 1]);

        // A FRESH store over the same rows reads each one back unchanged. The
        // read-side fold made this collapse to `completed` for two of them.
        const reader = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        for (const [i, status] of members.entries()) {
            expect((await reader.loadTerminal(`r${i + 1}`))?.status).toBe(status);
        }

        // ⛔ And the list-side gate admits all four. This filter used to spell
        // its own two-member list — a SECOND copy of the vocabulary — so
        // widening only the writer would have replaced a wrong status with a
        // missing row, which is worse: a cancelled run would have vanished
        // from the Runs list entirely.
        const history = await reader.listHistory('four_flow', 10);
        expect(history.map(r => r.status).sort()).toEqual([...members].sort());
    });

    it('the refusal ladder answers RUN_CANCELLED to a replica that never saw the cancel', async () => {
        // The reading triage asked for, and it is only half the story — see the
        // companion pin in `stranded-run-status.test.ts`, where a replica
        // holding its OWN stale `failed` ring entry still answers
        // `NO_CONSUMED_SUSPENSION`. ⛔ The ladder is deliberately unchanged
        // here; what moved is the row it reads.
        const table = createFakeEngine();
        const a = pausableEngine(new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        const paused = await a.execute('approval_flow');
        const runId = paused.runId!;
        expect(await a.cancelRun(runId, 'submitter withdrew')).toBe(true);
        await settle();

        const b = pausableEngine(new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        const refused = await b.restoreConsumedSuspension(runId);
        expect(refused.restored).toBe(false);
        // Was `NO_CONSUMED_SUSPENSION` — honest, but everything the folded row
        // could support. The row can support the real reason now.
        expect(refused.refusal).toBe('RUN_CANCELLED');
    });
});

// ─── The refusal column (#15788) ─────────────────────────────────────────────
//
// Same discipline as the trigger-attribution group above: assert the persisted
// CELL as well as what `loadTerminal` hands back, because a mapper that never
// wrote the column but happened to reconstruct the value would pass the second
// and fail the first — and the whole point of the column is that an operator
// can filter on it.
//
// ⛔ `refusal_message` is its own column and NOT a second use of `error`. A
// refusal is a successful evaluation that said no (#14945 ruling 2′); text
// found in `error` tells every reader — an operator, the Runs surface, a sweep
// filtering `error IS NOT NULL` — that the run broke.
describe('ObjectStoreSuspendedRunStore — the refused terminal and its message (#15788)', () => {
    const REFUSAL = 'Refused: Acme Corp is a confirmed duplicate';

    it('writes `refused` and the rendered message as COLUMNS, leaving `error` null', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        await store.recordTerminal(terminalRecord(1, { status: 'refused', refusalMessage: REFUSAL }));

        const row = engine.rows.get('run_r1');
        expect(row.status).toBe('refused');
        expect(row.refusal_message).toBe(REFUSAL);
        expect(row.error).toBeNull();
    });

    it('round-trips both back through loadTerminal', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(2, { status: 'refused', refusalMessage: REFUSAL }));

        const back = (await store.loadTerminal('r2'))!;
        expect(back.status).toBe('refused');
        expect(back.refusalMessage).toBe(REFUSAL);
        expect(back.error).toBeUndefined();
    });

    it('a `refused` row is history, not a live suspension — it reaches listHistory', async () => {
        // The row gate is `isTerminalRunStatus`. Had the engine started writing
        // `refused` without widening that vocabulary, the row would be written
        // and then filtered away on every read — the "widened writer, narrower
        // reader" failure #15223 names.
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(3, { status: 'refused', refusalMessage: REFUSAL }));

        const history = await store.listHistory('busy_flow', 10);
        expect(history.map((r) => r.runId)).toContain('r3');
        expect(history.find((r) => r.runId === 'r3')!.refusalMessage).toBe(REFUSAL);
    });

    it('a NON-refused terminal writes NULL — the upsert clears a refusal it no longer carries', async () => {
        // `recordTerminal` is an upsert on `run_<id>`. A row rewritten by a
        // later terminal write must not inherit the earlier one's refusal.
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        await store.recordTerminal(terminalRecord(4, { status: 'refused', refusalMessage: REFUSAL }));
        expect(engine.rows.get('run_r4').refusal_message).toBe(REFUSAL);

        await store.recordTerminal(terminalRecord(4, { status: 'completed' }));
        expect(engine.rows.get('run_r4').refusal_message).toBeNull();
        expect((await store.loadTerminal('r4'))!.refusalMessage).toBeUndefined();
    });
});

describe('ObjectStoreSuspendedRunStore — the missed terminal (#25235)', () => {
    it('a `missed` row is history: stored as missed with its due and detected instants, and it reaches listHistory', async () => {
        // Same widened-writer / narrower-reader trap as `refused` above: the
        // row gate is `isTerminalRunStatus`, so the vocabulary has to carry it.
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(5, {
            status: 'missed',
            startedAt: '2026-10-22T08:00:00.000Z',
            finishedAt: '2026-10-22T09:30:00.000Z',
            durationMs: undefined,
            steps: [],
        }));

        const row = engine.rows.get('run_r5');
        expect(row.status).toBe('missed');
        expect(row.started_at).toBe('2026-10-22T08:00:00.000Z');
        expect(row.finished_at).toBe('2026-10-22T09:30:00.000Z');
        const history = await store.listHistory('busy_flow', 10);
        expect(history.find((r) => r.runId === 'r5')?.status).toBe('missed');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#20725] The read behind the ADR-0126 §7.3 disable guard is COMPLETE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A guard that decides from a truncated list is not a guard. `list()` is the
 * deployment-wide LISTING and reads one capped page of `paused` rows; the §7.3
 * disable guard asks a narrower question — "does THIS caller hold a parked
 * run?" — so it asks the store for the named flows' runs, every one of them.
 */
describe('#20725 the parked-run read behind the §7.3 disable guard asks for the named callers\' runs — never a capped deployment-wide page', () => {
    /** `count` paused rows of flows OTHER than the ones under test, ahead of them in the table. */
    function seedOtherPausedRows(engine: ReturnType<typeof createFakeEngine>, count: number) {
        for (let i = 0; i < count; i++) {
            const id = `other_${String(i).padStart(5, '0')}`;
            engine.rows.set(id, {
                id, flow_name: `other_flow_${i % 7}`, node_id: 'pause', status: 'paused',
                started_at: '2026-01-01T00:00:00.000Z',
            });
        }
    }

    it('listByFlow answers a named flow\'s paused run that lies beyond the first 1000 paused rows of other flows', async () => {
        const engine = createFakeEngine();
        seedOtherPausedRows(engine, 1000);
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.save({ ...baseRun(), runId: 'run_vendor', flowName: 'vendor_process' });

        const runs = await store.listByFlow(['vendor_process']);

        expect(runs.map((r) => r.runId)).toEqual(['run_vendor']);
        expect(runs[0].flowName).toBe('vendor_process');
    });

    it('listByFlow reads every page of a named flow — 1201 parked runs come back whole, not one page of them', async () => {
        const engine = createFakeEngine();
        seedOtherPausedRows(engine, 1000);
        for (let i = 0; i < 1201; i++) {
            const id = `vendor_${String(i).padStart(5, '0')}`;
            engine.rows.set(id, { id, flow_name: 'vendor_process', node_id: 'pause', status: 'paused', started_at: '2026-01-01T00:00:00.000Z' });
        }
        // A TERMINAL row of the same flow is history, never a parked run.
        engine.rows.set('run_vendor_done', { id: 'run_vendor_done', flow_name: 'vendor_process', status: 'completed' });
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        const runs = await store.listByFlow(['vendor_process', 'nobody_calls_this']);

        expect(runs).toHaveLength(1201);
        expect(new Set(runs.map((r) => r.runId)).size).toBe(1201);
        expect(runs.every((r) => r.flowName === 'vendor_process')).toBe(true);
    });

    it('listByFlow REFUSES rather than answers short when the read cannot advance past a full page', async () => {
        const engine = createFakeEngine();
        // Rows that carry no `id` column: the seek walk has nothing to advance
        // past, so after one full page it cannot say whether more rows remain.
        for (let i = 0; i < 600; i++) {
            engine.rows.set(`keyless_${i}`, { flow_name: 'vendor_process', node_id: 'pause', status: 'paused' });
        }
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());

        await expect(store.listByFlow(['vendor_process'])).rejects.toThrow(/could not be read to their end/);
    });

    it('the disable guard, on a restarted engine over the DB-backed store, refuses naming the caller\'s run parked behind 1000 other runs', async () => {
        const engine = createFakeEngine();
        seedOtherPausedRows(engine, 1000);
        const logger = createTestLogger();
        const nodeCtx = { logger, getService: () => undefined } as any;

        /** One process lifetime over the shared table: a packaged caller that parks, then calls its subflow. */
        function build() {
            const e = withLoaderSetFromPull(new AutomationEngine(logger, new ObjectStoreSuspendedRunStore(engine, logger)));
            e.setFlowActivationStore(new InMemoryFlowActivationStore());
            registerSubflowNode(e, nodeCtx);
            e.registerNodeExecutor({
                type: 'pause_node',
                descriptor: PAUSE_NODE_DESCRIPTOR,
                async execute() { return { success: true, suspend: true, correlation: 'areq_1' }; },
            });
            e.registerFlow('shared_step', {
                name: 'shared_step', label: 'Shared step', type: 'autolaunched', _packageId: 'crm',
                nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
                edges: [{ id: 'e1', source: 'start', target: 'end' }],
            } as never);
            e.registerFlow('vendor_process', {
                name: 'vendor_process', label: 'Vendor process', type: 'autolaunched', _packageId: 'crm',
                nodes: [
                    { id: 'start', type: 'start', label: 'Start' },
                    { id: 'pause', type: 'pause_node', label: 'Approval' },
                    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'shared_step' } },
                    { id: 'end', type: 'end', label: 'End' },
                ],
                edges: [
                    { id: 'e1', source: 'start', target: 'pause' },
                    { id: 'e2', source: 'pause', target: 'call' },
                    { id: 'e3', source: 'call', target: 'end' },
                ],
            } as never);
            return e;
        }

        const parked = await build().execute('vendor_process');
        expect(parked.status).toBe('paused');
        const runId = parked.runId!;
        expect(engine.rows.get(runId)?.status).toBe('paused');

        // The restarted process: an empty hot cache, the run only in the table,
        // behind 1000 paused rows of other flows.
        const restarted = build();
        expect(restarted.listSuspendedRuns()).toEqual([]);
        await restarted.toggleFlow('vendor_process', false);

        const thrown = await restarted.toggleFlow('shared_step', false).then(() => undefined, (e: any) => e);

        expect(thrown, 'disabling shared_step was accepted').toBeDefined();
        expect(thrown.code).toBe('DELETE_RESTRICTED');
        expect(thrown.status).toBe(409);
        expect(thrown.subflowCallers).toEqual(['vendor_process']);
        expect(thrown.message).toContain(`'${runId}'`);
    });
});

// ─── The wait clock on the row (#32284) ──────────────────────────────────────
//
// `ExecutionLog.waitMs` is only as good as the row that carries the clock
// across a restart: a screen flow's user typically answers long after the
// process that parked the run is gone. So these pins drive the REAL engine
// across fresh instances over one table and read the cells, as the
// trigger-attribution and refusal groups above do: a mapper that never wrote a
// column but happened to rebuild the value from memory would pass a
// `loadTerminal` assertion and fail the cell one.
describe('ObjectStoreSuspendedRunStore — the wait clock survives the restart (#32284)', () => {
    const T0 = Date.parse('2026-11-14T09:00:00.000Z');
    const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const settle = () => new Promise((r) => setImmediate(r));

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(T0);
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    /** start → prepare (100 ms) → ask (pause) → apply (40 ms) → confirm (pause) → end, over `table`. */
    function twoPauseEngine(table: ReturnType<typeof createFakeEngine>, options: { failFirstApply?: boolean } = {}) {
        const e = new AutomationEngine(createTestLogger(), new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        e.registerNodeExecutor({
            type: 'pause_node',
            descriptor: PAUSE_NODE_DESCRIPTOR,
            async execute(node) { return { success: true, suspend: true, correlation: `screen:${node.id}` }; },
        });
        let applies = 0;
        e.registerNodeExecutor({
            type: 'work',
            async execute(node) {
                advance(node.id === 'prepare' ? 100 : 40);
                if (node.id === 'apply' && options.failFirstApply && ++applies === 1) {
                    return { success: false, error: 'downstream row was locked' };
                }
                return { success: true };
            },
        });
        e.registerFlow('two_pause_flow', {
            name: 'two_pause_flow', label: 'Two Pause Flow', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'prepare', type: 'work', label: 'Prepare' },
                { id: 'ask', type: 'pause_node', label: 'Ask' },
                { id: 'apply', type: 'work', label: 'Apply' },
                { id: 'confirm', type: 'pause_node', label: 'Confirm' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'prepare' },
                { id: 'e2', source: 'prepare', target: 'ask' },
                { id: 'e3', source: 'ask', target: 'apply' },
                { id: 'e4', source: 'apply', target: 'confirm' },
                { id: 'e5', source: 'confirm', target: 'end' },
            ],
        } as never);
        return e;
    }

    it('writes active_ms on each paused row and the summed wait_ms on the terminal row, read back by a fresh engine', async () => {
        const table = createFakeEngine();
        const runId = (await twoPauseEngine(table).execute('two_pause_flow')).runId!;
        expect(table.rows.get(runId)).toMatchObject({ status: 'paused', node_id: 'ask', active_ms: 100 });

        advance(5_000);
        expect((await twoPauseEngine(table).resume(runId)).status).toBe('paused');
        // The clock written forward: 140 ms executed, 5 s waited.
        expect(table.rows.get(runId)).toMatchObject({ status: 'paused', node_id: 'confirm', active_ms: 140 });

        advance(30_000);
        expect((await twoPauseEngine(table).resume(runId)).success).toBe(true);
        await settle();

        const terminal = [...table.rows.values()].find((r) => r.status === 'completed');
        expect(terminal).toMatchObject({ duration_ms: 35_140, wait_ms: 35_000 });

        // A process that never saw the run answers from the row alone.
        const run = await twoPauseEngine(table).getRun(runId);
        expect(run).toMatchObject({ status: 'completed', durationMs: 35_140, waitMs: 35_000 });
    });

    it('a stranded row keeps the consumed pause\'s clock, so a restore after a restart still sums every pause', async () => {
        const table = createFakeEngine();
        const runId = (await twoPauseEngine(table, { failFirstApply: true }).execute('two_pause_flow')).runId!;

        advance(1_000);
        expect((await twoPauseEngine(table, { failFirstApply: true }).resume(runId)).status).toBe('stranded');
        await settle();
        const stranded = [...table.rows.values()].find((r) => r.status === 'failed');
        // `wait_ms` is the failed record's own; `active_ms` is the consumed pause's.
        expect(stranded).toMatchObject({ duration_ms: 1_140, wait_ms: 1_000, active_ms: 100 });

        advance(500);
        // A fresh process: no journal, only the row — the restore reads the clock from it.
        expect((await twoPauseEngine(table).restoreConsumedSuspension(runId)).restored).toBe(true);
        expect(table.rows.get(runId)).toMatchObject({ status: 'paused', node_id: 'ask', active_ms: 100 });

        advance(2_000);
        expect((await twoPauseEngine(table).resume(runId)).status).toBe('paused');
        advance(10_000);
        expect((await twoPauseEngine(table).resume(runId)).success).toBe(true);
        await settle();
        const run = await twoPauseEngine(table).getRun(runId);
        // Active: prepare 100 + the apply that landed 40. Wait: the first pause
        // as the restore re-armed it (3 540 ms, the failed attempt and the
        // stranded time included) plus the second pause (10 s).
        expect(run).toMatchObject({ status: 'completed', durationMs: 13_680, waitMs: 13_540 });
    });

    it('a row written before the columns existed reads waitMs NOT RECORDED, never 0', async () => {
        const table = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        await store.recordTerminal({
            runId: 'legacy_run', flowName: 'two_pause_flow', status: 'completed',
            startedAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-01T00:00:18.691Z', durationMs: 18_691,
        });
        const row = [...table.rows.values()][0];
        delete row.wait_ms; // the column as an older schema left it: absent
        const reread = await new ObjectStoreSuspendedRunStore(table, createTestLogger()).loadTerminal('legacy_run');
        expect(reread?.durationMs).toBe(18_691);
        expect(reread?.waitMs).toBeUndefined();

        await store.save(baseRun()); // a paused row with no clock
        expect(table.rows.get('run_abc')?.active_ms).toBeNull();
        expect((await store.load('run_abc'))?.activeMs).toBeUndefined();
    });
});

/**
 * [#37705] The terminal history write runs outside every unit of work open
 * when it is asked for. Its caller does not await it, and a record-change
 * flow finishes inside the triggering write's unit: enrolled there, the
 * write's first read took the unit's handle and failed once the unit had
 * committed ("Transaction query already complete"), so the row never landed.
 * The real-driver race is pinned on `ObjectQL.runOutsideOpenUnits` itself
 * (`engine-scoped-transaction-late-write.test.ts`); this pins that EVERY
 * statement of the write, the retention prune included, goes through it.
 */
describe('ObjectStoreSuspendedRunStore — the terminal write runs outside the open units (#37705)', () => {
    function detachingEngine() {
        const engine = createFakeEngine();
        let detached = 0;
        const calls: Array<[string, boolean]> = [];
        const spy = <A extends unknown[], R>(name: string, fn: (...a: A) => R) => (...a: A): R => {
            calls.push([name, detached > 0]);
            return fn(...a);
        };
        const wrapped: SuspendedRunStoreEngine & { rows: Map<string, any> } = {
            ...engine,
            rows: engine.rows,
            find: spy('find', engine.find.bind(engine)),
            insert: spy('insert', engine.insert.bind(engine)),
            update: spy('update', engine.update.bind(engine)),
            delete: spy('delete', engine.delete!.bind(engine)),
            runOutsideOpenUnits<T>(body: () => T): T {
                detached++;
                const out = body();
                // The body is async: it stays "outside" until it settles.
                if (out instanceof Promise) { void out.finally(() => { detached--; }).catch(() => {}); return out; }
                detached--;
                return out;
            },
        };
        return { engine: wrapped, calls };
    }

    it('the insert of a new row, and the prune after it, all run inside runOutsideOpenUnits', async () => {
        const { engine, calls } = detachingEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger(), { maxTerminalRunsPerFlow: 1 });
        await store.recordTerminal(terminalRecord(1));
        await store.recordTerminal(terminalRecord(2));
        expect(engine.rows.has('run_r2')).toBe(true);
        expect(engine.rows.has('run_r1'), 'the prune ran and deleted the overflow').toBe(false);
        expect(calls.map(([name]) => name)).toEqual(expect.arrayContaining(['find', 'insert', 'delete']));
        expect(calls.filter(([, outside]) => !outside), 'a statement ran inside the caller\'s units').toEqual([]);
    });

    it('the update of an existing row runs inside runOutsideOpenUnits', async () => {
        const { engine, calls } = detachingEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(1));
        await store.recordTerminal(terminalRecord(1, { status: 'failed', error: 'again' }));
        expect(engine.rows.get('run_r1')?.status).toBe('failed');
        expect(calls.map(([name]) => name)).toContain('update');
        expect(calls.filter(([, outside]) => !outside), 'a statement ran inside the caller\'s units').toEqual([]);
    });

    it('an engine without runOutsideOpenUnits (a double without units) still gets the row', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(1));
        expect(engine.rows.has('run_r1')).toBe(true);
    });
});

describe('ObjectStoreSuspendedRunStore — a terminal row carries the body the run ran', () => {
    const snapshot = (flowChecksum?: string): SuspendedRun => ({
        runId: 'r1', flowName: 'busy_flow', nodeId: 'hold', variables: {}, steps: [], context: {},
        startedAt: '2026-01-01T00:00:01.000Z', startTime: 0, ...(flowChecksum ? { flowChecksum } : {}),
    });

    it('writes `flow_checksum` on a completed run\'s row and reads it back', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(1, { flowChecksum: 'sha256:ran' }));
        expect(engine.rows.get('run_r1').flow_checksum).toBe('sha256:ran');
        expect((await store.loadTerminal('r1'))!.flowChecksum).toBe('sha256:ran');
    });

    it('a record that carries none writes NULL, so an upsert clears an identity the run no longer has', async () => {
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(terminalRecord(1, { flowChecksum: 'sha256:ran' }));
        await store.recordTerminal(terminalRecord(1));
        expect(engine.rows.get('run_r1').flow_checksum).toBeNull();
        expect((await store.loadTerminal('r1'))!.flowChecksum).toBeUndefined();
    });

    it('a strand\'s row keeps its snapshot\'s pin for a restore, and never answers it as the run\'s identity', async () => {
        // The engine's record of a strand carries no identity (`runRecordFlowChecksum`); the column holds the pause's pin.
        const record = terminalRecord(1, { status: 'failed', consumedSuspension: snapshot('sha256:pinned') });
        const engine = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(engine, createTestLogger());
        await store.recordTerminal(record);
        expect(engine.rows.get('run_r1').flow_checksum).toBe('sha256:pinned');
        const loaded = (await store.loadTerminal('r1'))!;
        expect(loaded.consumedSuspension!.flowChecksum, 'a restore re-arms the pause on its pin').toBe('sha256:pinned');
        expect(loaded.flowChecksum, 'the pin is not the body the run ran').toBeUndefined();

        // The in-memory store answers the same.
        const memory = new InMemorySuspendedRunStore();
        await memory.recordTerminal(record);
        expect((await memory.loadTerminal('r1'))!.flowChecksum).toBeUndefined();
    });

    it('a run that lost its pinned body, parked again on another and then failed: after a restart it names no body', async () => {
        // Over the persistent store: what a second process reads goes through the `flow_checksum` column.
        const rows = createFakeEngine();
        const store = new ObjectStoreSuspendedRunStore(rows, createTestLogger());
        const engineOn = (flow: Record<string, unknown>) => {
            const e = new AutomationEngine(createTestLogger(), store);
            e.registerNodeExecutor({
                type: 'pause_node', descriptor: PAUSE_NODE_DESCRIPTOR,
                async execute() { return { success: true, suspend: true, correlation: 'areq_1' }; },
            });
            e.registerNodeExecutor({ type: 'boom', async execute() { throw new Error('tail exploded'); } } as never);
            e.registerFlow('lost_body', flow as never);
            e.sealNodeTypeVocabulary();
            return e;
        };
        const node = (id: string, type: string) => ({ id, type, label: id });
        const edge = (source: string, target: string) => ({ id: `${source}_${target}`, source, target });
        // A: start -> first -> end. B (another body, the pin A is lost under): start -> first -> second -> boom -> end.
        const A = { name: 'lost_body', label: 'A', type: 'autolaunched',
            nodes: [node('start', 'start'), node('first', 'pause_node'), node('end', 'end')],
            edges: [edge('start', 'first'), edge('first', 'end')] };
        const B = { name: 'lost_body', label: 'B', type: 'autolaunched',
            nodes: [node('start', 'start'), node('first', 'pause_node'), node('second', 'pause_node'), node('boom', 'boom'), node('end', 'end')],
            edges: [edge('start', 'first'), edge('first', 'second'), edge('second', 'boom'), edge('boom', 'end')] };

        const first = engineOn(A);
        const parked = await first.execute('lost_body', {} as never);
        expect(parked.status).toBe('paused');
        const runId = parked.runId!;

        // A restart that holds only B: the resume cannot recover A, runs B, and parks again, pinned to B.
        const second = engineOn(B);
        expect((await second.resume(runId)).status).toBe('paused');
        const bChecksum = second.getFlowBodyChecksum(await second.getFlow('lost_body'));
        expect((await store.load(runId))?.flowChecksum, 'the second pause is pinned to B').toBe(bChecksum);
        const failed = await second.resume(runId);
        expect(failed.success, 'the node after the second pause threw: a strand').toBe(false);
        expect(rows.rows.get(`run_${runId}`).flow_checksum, 'the strand row keeps its pin for a restore').toBe(bChecksum);

        // Another restart, B armed: the run ran A, then B, so it names no body.
        const third = engineOn(B);
        expect(third.getFlowBodyChecksum(await third.getFlow('lost_body'))).toBe(bChecksum);
        expect(await third.getRunFlowChecksum(runId)).toBeUndefined();
    });
});

describe('[ADR-0093 D8.1] suspendedRunOrganization — the organization a paused run is stored under', () => {
    const schemas = { crm_deal: { fields: { organization_id: { type: 'lookup' } } } };
    const pausedWith = async (context: Record<string, unknown>, store?: ObjectStoreSuspendedRunStore) => {
        const engine = pausableEngine(store);
        const { runId } = await engine.execute('approval_flow', context as never);
        return { engine, runId: runId! };
    };

    it('names the organization stamped on the run\'s own row: the record\'s first, then the acting tenant', async () => {
        for (const [context, organizationId] of [
            [{ object: 'crm_deal', userId: 'u1', tenantId: 'org_1', record: { id: 'd1', organization_id: 'org_2' } }, 'org_2'],
            [{ object: 'crm_deal', userId: 'u1', tenantId: 'org_1', record: { id: 'd1' } }, 'org_1'],
            [{ userId: 'u1' }, null],
        ] as const) {
            const table = createFakeEngine(schemas);
            const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
            const { engine, runId } = await pausedWith(context, store);
            expect(await engine.suspendedRunOrganization(runId)).toEqual({ organizationId });
            expect([...table.rows.values()][0].organization_id ?? null).toBe(organizationId);
            // Another replica, and a restart, read the same answer from the store.
            expect(await pausableEngine(store).suspendedRunOrganization(runId)).toEqual({ organizationId });
        }
    });

    it('names the acting tenant where the store stamps none, or there is no store', async () => {
        const { engine, runId } = await pausedWith({ userId: 'u1', tenantId: 'org_1' });
        expect(await engine.suspendedRunOrganization(runId)).toEqual({ organizationId: 'org_1' });
        expect((await engine.resume(runId)).success, 'the read consumed nothing').toBe(true);
    });

    it('answers null for a run that is not suspended, and throws on a store that cannot be read', async () => {
        const store = new ObjectStoreSuspendedRunStore(createFakeEngine(schemas), createTestLogger());
        const { engine, runId } = await pausedWith({ userId: 'u1', tenantId: 'org_1' }, store);
        expect(await engine.suspendedRunOrganization('run_unknown')).toBeNull();
        store.load = async () => { throw new Error('store down'); };
        await expect(pausableEngine(store).suspendedRunOrganization(runId)).rejects.toThrow('store down');
    });
});
