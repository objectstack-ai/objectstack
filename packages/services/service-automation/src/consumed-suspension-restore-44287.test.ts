// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A restore does not re-arm a run another process is resuming right now.
 *
 * ## The defect
 *
 * `restoreOneConsumedSuspension` refused `RESUME_IN_PROGRESS` off `resuming`, a
 * set in one engine. A run that stranded once keeps its failed history row, with
 * the consumed pause on it, while it is restored and resumed again. So while
 * that resume runs in one process, another process reads "no pause stored" and
 * "a consumed pause to put back", which is also what a stranded run looks like,
 * and parks the pause again. The resume then ends the run and the pause outlives
 * it: the next resume runs every node after the pause a second time.
 *
 * ## The remedy pinned here
 *
 * The resuming engine already keeps a mark for the run in the cluster KV
 * (./advancing-run-registry.ts). The restore reads it, and refuses with the
 * `RESUME_IN_PROGRESS` it answers for a resume in its own process.
 *
 * ## Two engines, one database file, one KV
 *
 * Each "process" is its own `ObjectKernel` with its own `ObjectQL` and its own
 * `SqlDriver` connection to ONE better-sqlite3 file. The KV both engines share
 * is one `MemoryKV`, standing for the cluster KV of a multi-process driver.
 * ⛔ No other database and no networked KV is measured by this file.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, afterEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext, IKV } from '@objectstack/spec/contracts';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MemoryKV } from '@objectstack/service-cluster';

import { ADVANCING_RUN_KEY_PREFIX, shareAdvancingRuns } from './advancing-run-registry.js';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';

const TABLE = 'sys_automation_run';
const SYSTEM = { isSystem: true };
const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } } as never;

/** start → pause (suspends) → after → end. */
const FLOW = {
    name: 'strand_flow', label: 'strand_flow', type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'pause', type: 'pause_here', label: 'Pause' },
        { id: 'after', type: 'after_pause', label: 'After' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'pause' },
        { id: 'e2', source: 'pause', target: 'after' },
        { id: 'e3', source: 'after', target: 'end' },
    ],
};

/** `tenantId`: the durable row is refused without an organization. */
const CTX = { event: 'test', tenantId: 'org_1', record: { id: 'rec_1' } } as unknown as AutomationContext;

interface Replica {
    engine: AutomationEngine;
    store: ObjectStoreSuspendedRunStore;
    ql: ObjectQL;
    /** What the node after the pause does here; it throws until a case says otherwise. */
    after: () => Promise<void>;
    /** How many times the node after the pause ran here. */
    ran: number;
}

const throws = async (): Promise<void> => { throw new Error('downstream node blew up'); };
const passes = async (): Promise<void> => {};

/** A resume held inside the node after the pause: `reached` once it is there, `open` lets it go on to `then`. */
function heldAfterPause(then: () => Promise<void>): { after: () => Promise<void>; reached: Promise<void>; open: () => void } {
    let open!: () => void;
    let atNode!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const reached = new Promise<void>((r) => { atNode = r; });
    return { reached, open: () => open(), after: async () => { atNode(); await gate; await then(); } };
}

describe('a restore while another process resumes the run: two engines, one database file, one KV', () => {
    let dir: string | undefined;
    const kernels: ObjectKernel[] = [];
    const kvs: MemoryKV[] = [];

    afterEach(async () => {
        for (const k of kernels.splice(0)) {
            try { await k.shutdown(); } catch { /* noop */ }
        }
        for (const kv of kvs.splice(0)) await kv.close();
        if (dir) { rmSync(dir, { recursive: true, force: true }); dir = undefined; }
    });

    function sharedKv(): MemoryKV {
        const kv = new MemoryKV();
        kvs.push(kv);
        return kv;
    }

    /** One "process": its own kernel, ObjectQL and driver connection, over the shared file and KV. */
    async function replica(file: string, kv?: IKV): Promise<Replica> {
        const kernel = new ObjectKernel({ logger: { level: 'fatal' } });
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
        await driver.connect();
        ql.registerDriver(driver, true);
        await ql.syncSchemas();
        const store = new ObjectStoreSuspendedRunStore(ql as unknown as SuspendedRunStoreEngine, silent);
        const engine = new AutomationEngine(silent, store);
        if (kv) shareAdvancingRuns(engine, kv);
        const on: Replica = { engine, store, ql, after: throws, ran: 0 };
        engine.registerNodeExecutor({
            type: 'pause_here',
            descriptor: defineActionDescriptor({
                type: 'pause_here', version: '1.0.0', name: 'pause_here', supportsPause: true, resumeAuthority: 'any',
            }),
            async execute() { return { success: true, suspend: true, correlation: 'approval:req_1' }; },
        } as never);
        engine.registerNodeExecutor({
            type: 'after_pause',
            descriptor: defineActionDescriptor({ type: 'after_pause', version: '1.0.0', name: 'after_pause' }),
            async execute() { on.ran++; await on.after(); return { success: true }; },
        } as never);
        engine.registerFlow('strand_flow', FLOW as never);
        return on;
    }

    async function twoReplicas(kv?: IKV): Promise<[Replica, Replica]> {
        dir = mkdtempSync(join(tmpdir(), 'os-restore-vs-resume-'));
        const file = join(dir, 'data.db');
        const a = await replica(file, kv);
        return [a, await replica(file, kv)];
    }

    /** The terminal row is written unawaited; the other replica reads only that row. */
    async function terminalLanded(on: Replica, runId: string, status: string): Promise<void> {
        for (let i = 0; i < 200; i++) {
            const row = await on.store.loadTerminal(runId);
            if (row?.status === status && (status !== 'failed' || row.consumedSuspension)) return;
            await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error(`the terminal row of '${runId}' never read '${status}'`);
    }

    /** The stored rows that hold the run's pause: the row keyed by the bare run id. */
    async function pausesOf(on: Replica, runId: string): Promise<Array<Record<string, unknown>>> {
        const rows = await (on.ql as any).find(TABLE, { where: { id: runId }, context: SYSTEM });
        return Array.isArray(rows) ? rows : [];
    }

    /** A run stranded on `a`, then put back there: parked, with the strand's failed row still in the history. */
    async function strandedAndRestored(a: Replica, b: Replica): Promise<string> {
        const started = await a.engine.execute('strand_flow', CTX);
        expect(started.status).toBe('paused');
        const runId = started.runId as string;
        a.after = throws;
        expect((await a.engine.resume(runId)).success).toBe(false);
        await terminalLanded(b, runId, 'failed');
        expect((await a.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        a.ran = 0;
        return runId;
    }

    it('refuses RESUME_IN_PROGRESS and writes nothing; the run ends once, with no pause left', async () => {
        const [a, b] = await twoReplicas(sharedKv());
        const runId = await strandedAndRestored(a, b);
        const held = heldAfterPause(passes);
        a.after = held.after;
        const resumed = a.engine.resume(runId);
        await held.reached;

        const fromB = await b.engine.restoreConsumedSuspension(runId, { requestedBy: 'ops' });
        const during = await pausesOf(a, runId);
        held.open();
        expect((await resumed).success).toBe(true);
        await terminalLanded(b, runId, 'completed');

        expect(fromB).toMatchObject({ restored: false, runId, refusal: 'RESUME_IN_PROGRESS' });
        expect(fromB.reason).toContain(`'${runId}'`);
        expect(during).toHaveLength(0);
        expect(b.engine.listSuspendedRuns()).toEqual([]);
        // No pause outlives the run, so nothing after it can run a second time.
        expect(await pausesOf(a, runId)).toHaveLength(0);
        b.after = passes;
        expect((await b.engine.resume(runId)).success).toBe(false);
        expect([a.ran, b.ran]).toEqual([1, 0]);
    });

    it('once that resume has ended the run, a restore is judged on the store: RUN_COMPLETED', async () => {
        const [a, b] = await twoReplicas(sharedKv());
        const runId = await strandedAndRestored(a, b);
        a.after = passes;
        expect((await a.engine.resume(runId)).success).toBe(true);
        await terminalLanded(b, runId, 'completed');

        expect((await b.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_COMPLETED');
        expect(await pausesOf(a, runId)).toHaveLength(0);
    });

    it('once that resume has failed again, a restore is judged on the store: restored', async () => {
        const kv = sharedKv();
        const [a, b] = await twoReplicas(kv);
        const runId = await strandedAndRestored(a, b);
        const held = heldAfterPause(throws);
        a.after = held.after;
        const resumed = a.engine.resume(runId);
        await held.reached;
        expect((await b.engine.restoreConsumedSuspension(runId)).refusal).toBe('RESUME_IN_PROGRESS');
        held.open();
        expect((await resumed).success).toBe(false);
        // The resuming engine withdraws its mark in the background.
        await expect.poll(() => kv.get(ADVANCING_RUN_KEY_PREFIX + runId)).toBeUndefined();

        const res = await b.engine.restoreConsumedSuspension(runId);
        expect(res).toMatchObject({ restored: true, nodeId: 'pause' });
        expect(await pausesOf(a, runId)).toHaveLength(1);
        b.after = passes;
        expect((await b.engine.resume(runId)).success).toBe(true);
        expect(await pausesOf(a, runId)).toHaveLength(0);
    });

    it('a KV that cannot be read leaves "is it being resumed" unknown: refused, nothing written', async () => {
        const kv = sharedKv();
        const [a, b] = await twoReplicas(kv);
        const started = await a.engine.execute('strand_flow', CTX);
        const runId = started.runId as string;
        expect((await a.engine.resume(runId)).success).toBe(false);
        await terminalLanded(b, runId, 'failed');

        const get = kv.get.bind(kv);
        kv.get = async () => { throw new Error('kv down'); };
        const refused = await b.engine.restoreConsumedSuspension(runId);
        expect(refused).toMatchObject({ restored: false, runId, refusal: 'STORE_UNAVAILABLE' });
        expect(await pausesOf(a, runId)).toHaveLength(0);

        // Nothing was spent by the refusal: the same call restores once the KV answers.
        kv.get = get;
        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
    });

    it('with no shared KV a restore reads the store alone, as before', async () => {
        const [a, b] = await twoReplicas();
        const started = await a.engine.execute('strand_flow', CTX);
        const runId = started.runId as string;
        expect((await a.engine.resume(runId)).success).toBe(false);
        await terminalLanded(b, runId, 'failed');

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
    });

    it('a single restore, with no resume in flight, answers as before', async () => {
        const [a, b] = await twoReplicas(sharedKv());
        const started = await a.engine.execute('strand_flow', CTX);
        const runId = started.runId as string;
        expect((await a.engine.resume(runId)).success).toBe(false);
        await terminalLanded(b, runId, 'failed');

        expect(await b.engine.restoreConsumedSuspension(runId)).toEqual({
            restored: true,
            runId,
            reason: `Restored the suspension run '${runId}' consumed at node 'pause' — the run is resumable again; ` +
                're-issue the continuation',
            flowName: 'strand_flow',
            nodeId: 'pause',
            consumedAt: expect.any(String),
        });
        b.after = passes;
        expect((await b.engine.resume(runId)).success).toBe(true);
    });
});
