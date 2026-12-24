// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2, D4] Two sync runs at the same moment (`./sync-lease.ts`).
 *
 * Every pull here is the real one over ObjectQL and SQLite, and two of them are
 * started together. "Two servers" are two `SyncLeases` on one lock and one
 * database: nothing else of a server takes part in keeping two runs apart.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MemoryLock } from '@objectstack/service-cluster';
import type { ILock } from '@objectstack/spec/contracts';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationServicePlugin } from './plugin.js';
import { SYNC_LEASE_MS, SYNC_WRITE_WAIT_MS, SyncLeaseLostError, SyncLeases, SyncWriteBusyError, syncRunLeaseKey, syncWriteLeaseKey } from './sync-lease.js';
import { testLeases } from './sync-lease.testkit.js';
import { SyncPurger } from './sync-purge.js';
import { ObjectStoreSyncRunLedger, closeInterruptedSyncRuns, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SysSyncRun } from './sys-sync-run.object.js';

type Rec = Record<string, any>;

const SYSTEM = { isSystem: true };
const ORG = DEFAULT_ORGANIZATION_ID;
const TARGET = {
    name: 'order_copy', label: 'Order (synced)', managedBy: 'synced',
    fields: {
        external_no: { name: 'external_no', label: 'External no', type: 'text' },
        amount: { name: 'amount', label: 'Amount', type: 'number' },
        changed_at: { name: 'changed_at', label: 'Changed at', type: 'datetime' },
    },
};
/** Two mappings into one object, as an incremental one beside a full one are. */
const MAPPING = (name: string, over: Rec = {}) => ({
    name, targetObject: TARGET.name, mode: 'upsert', upsertKey: ['external_no'],
    fieldMapping: [{ source: 'no', target: 'external_no' }, { source: 'amount', target: 'amount' }, { source: 'at', target: 'changed_at' }],
    connectorSource: { connector: 'erp', action: 'list', deletePolicy: 'ignore', ...over },
});
const MAPPINGS: Rec = {
    hourly: MAPPING('hourly', { watermark: { field: 'at', param: 'since' } }),
    paged: MAPPING('paged', { watermark: { field: 'at', param: 'since' }, paging: { style: 'page', param: 'page', start: 1 } }),
    nightly: MAPPING('nightly', { paging: { style: 'none' }, deletePolicy: 'mark' }),
};
const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const ROWS = 20;
const records = (amount = 1) => Array.from({ length: ROWS }, (_, i) => ({ no: `K-${i}`, amount, at: at(i + amount * 100) }));

let driver: SqlDriver | undefined;
afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await driver?.disconnect();
    driver = undefined;
});

async function rig() {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const ql: any = new ObjectQL();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [TARGET, SysSyncRun]) ql.registry.registerObject(object);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const lock = new MemoryLock();
    const state = { records: records() as Rec[], reads: 0, onRead: async () => {}, onWrite: async () => {} };
    const warnings: string[] = [];
    const logger = { debug() {}, info() {}, warn: (message: string) => { warnings.push(message); }, error() {} } as never;
    /** One server over the shared database: its own leases, on the shared lock unless told otherwise. */
    const server = (leases: SyncLeases | undefined = testLeases(lock, { unstatedOrganization: async () => ORG })) => {
        const deps: ConnectorPullDeps = {
            protocol: {
                async getMetaItem({ type, name }) {
                    const item = ({ mapping: MAPPINGS, object: { order_copy: TARGET } } as Rec)[type]?.[name];
                    return item ? { type, name, item } : undefined;
                },
                async findData({ object, query, context }) {
                    const { object: _object, count: _count, ...rest } = (query ?? {}) as Rec;
                    return { object, records: await ql.find(object, { ...rest, context }) };
                },
                async createData({ object, data, context }) { await state.onWrite(); return ql.insert(object, data, { context }); },
                async updateData({ object, id, data, context }) { await state.onWrite(); return ql.update(object, data, { where: { id }, context }); },
            },
            registry: {
                resolveConnectorAction: () => async () => {
                    state.reads++;
                    await state.onRead();
                    return { ok: true, status: 200, body: state.records };
                },
                getConnectorOrigin: () => 'declarative', getConnectorDegradedReason: () => undefined,
                getConnectorDescriptors: () => [{ name: 'erp', actions: [{ key: 'list' }] }],
            } as never,
            providerOf: () => 'rest', logger, runs: new ObjectStoreSyncRunLedger(ql), ...(leases ? { leases } : {}),
        };
        return {
            pull: (mapping: string, context: Rec = SYSTEM) => pullConnectorSource(deps, { mapping, context: context as never }),
            purger: new SyncPurger(() => ({ engine: ql, logger, mappingByPackage: () => undefined, leases: leases! })),
        };
    };
    return {
        ql, lock, state, warnings, server,
        keys: async () => ((await ql.find(TARGET.name, { context: SYSTEM })) as Rec[]).map((r) => r.external_no).sort(),
        runs: async () => (await ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'asc' }], context: SYSTEM })) as Rec[],
    };
}
const EACH_ONCE = records().map((r) => r.no).sort();
/** A lock key as this file's one organization spells it. */
const runKey = (mapping: string) => syncRunLeaseKey({ kind: 'mapping', mapping, organizationId: ORG });
const gate = () => { let open!: () => void; const passed = new Promise<void>((resolve) => { open = resolve; }); return { open, passed }; };

describe('two pulls of one mapping', () => {
    it.each(['one server', 'two servers'])('on %s: the second is skipped, names the run in the way and leaves no record', async (servers) => {
        const h = await rig();
        const a = h.server();
        const b = servers === 'one server' ? a : h.server();
        const [first, second] = await Promise.allSettled([a.pull('hourly'), b.pull('hourly')]);
        const [done, refused] = first.status === 'fulfilled' ? [first, second] : [second, first];
        expect(done).toMatchObject({ status: 'fulfilled', value: { summary: { created: ROWS } } });
        expect(refused).toMatchObject({ status: 'rejected', reason: { code: 'RESOURCE_CONFLICT', status: 409, reason: 'pull_running' } });
        expect(await h.keys()).toEqual(EACH_ONCE);
        expect((await h.runs()).map((r) => r.status)).toEqual(['completed']);
        expect(h.state.reads).toBe(1);
        // The next one runs, and updates what the first wrote.
        h.state.records = records(2);
        expect((await b.pull('hourly')).summary).toMatchObject({ created: 0, updated: ROWS, errors: 0 });
    });

    it('names the run in the way, in the refusal and in the one line logged', async () => {
        const h = await rig();
        const s = h.server();
        const reading = gate(), answer = gate();
        h.state.onRead = async () => { h.state.onRead = async () => {}; reading.open(); await answer.passed; };
        const first = s.pull('hourly');
        await reading.passed;
        const [{ id }] = await h.runs();
        await expect(s.pull('hourly')).rejects.toMatchObject({ reason: 'pull_running', runId: id, message: expect.stringContaining(id) });
        expect((await h.runs()).map((r) => [r.id, r.holds_position])).toEqual([[id, false]]);
        // The organization the engine files an unstated one under is the same key.
        await expect(s.pull('hourly', { isSystem: true, tenantId: ORG })).rejects.toMatchObject({ runId: id });
        expect(h.warnings.filter((w) => w.includes('was skipped'))).toHaveLength(2);
        // Another organization's pull is another key.
        await expect(s.pull('hourly', { isSystem: true, tenantId: 'org_other' }).catch((e) => e.reason)).resolves.not.toBe('pull_running');
        answer.open();
        await first;
    });

    it('a server that died keeps the mapping for the lease\'s life and no longer', async () => {
        const h = await rig();
        const dead = await h.lock.acquire(runKey('hourly'), { ttlMs: 60 });
        expect(dead).not.toBeNull();
        await expect(h.server().pull('hourly')).rejects.toMatchObject({ reason: 'pull_running' });
        await vi.waitFor(async () => expect((await h.server().pull('hourly')).summary.created).toBe(ROWS));
    });
});

describe('two mappings into one object', () => {
    it.each(['one server', 'two servers'])('on %s: both run, and each row exists once', async (servers) => {
        const h = await rig();
        const a = h.server();
        const b = servers === 'one server' ? a : h.server();
        const [hourly, nightly] = await Promise.all([a.pull('hourly'), b.pull('nightly')]);
        expect(hourly.summary.created + nightly.summary.created).toBe(ROWS);
        expect(hourly.summary.updated + nightly.summary.updated).toBe(ROWS);
        expect(hourly.summary.errors + nightly.summary.errors).toBe(0);
        expect(await h.keys()).toEqual(EACH_ONCE);
    });

    it('without the leases both create every row: the tests above see the defect', async () => {
        const h = await rig();
        const bare = h.server(null as never);
        await Promise.all([bare.pull('hourly'), bare.pull('nightly')]);
        expect((await h.keys()).length).toBeGreaterThan(ROWS);
    });

    it('a full pull does not mark a row deleted that the other mapping is writing', async () => {
        const h = await rig();
        const s = h.server();
        await s.pull('nightly');
        // The nightly source loses every row while the hourly one still sends them.
        const writing = gate(), go = gate();
        let writes = 0;
        h.state.onWrite = async () => { if (writes++ === 0) { writing.open(); await go.passed; } };
        const hourly = s.pull('hourly');
        await writing.passed;
        h.state.records = [];
        const nightly = s.pull('nightly');
        await vi.waitFor(() => expect(h.state.reads).toBe(3));
        go.open();
        await Promise.all([hourly, nightly]);
        const marked = (await h.ql.find(TARGET.name, { where: { _sync_deleted_at: { $null: false } }, context: SYSTEM })) as Rec[];
        expect(marked).toEqual([]);
    });
});

describe('a purge and a pull', () => {
    const request = { object: TARGET.name, mapping: 'hourly', package: '_env', organizationId: ORG };

    it('of one mapping: whichever is second is refused and names the first', async () => {
        const h = await rig();
        const [a, b] = [h.server(), h.server()];
        const reading = gate(), answer = gate();
        h.state.onRead = async () => { reading.open(); await answer.passed; };
        const pull = a.pull('hourly');
        await reading.passed;
        const [{ id }] = await h.runs();
        await expect(b.purger.start(request)).rejects.toMatchObject({ status: 409, reason: 'pull_running', message: expect.stringContaining(id) });
        answer.open();
        await pull;

        const removing = gate(), go = gate();
        h.ql.registerHook('beforeDelete', async (ctx: Rec) => { if (ctx.object === TARGET.name) { removing.open(); await go.passed; } });
        const { runId } = await a.purger.start(request);
        await removing.passed;
        const before = await h.runs();
        await expect(b.pull('hourly')).rejects.toMatchObject({ status: 409, reason: 'sync_purge_running', runId });
        // Skipped, it writes no record and moves no read position.
        expect(await h.runs()).toEqual(before);
        await expect(b.purger.start(request)).rejects.toMatchObject({ status: 409, reason: 'purge_running' });
        go.open();
        await a.purger.stop();
        // Given back when the purge ends.
        expect((await b.pull('hourly')).summary.created).toBe(ROWS);
    });

    it('a purge whose run record another server\'s boot closed still keeps the pull out', async () => {
        const h = await rig();
        const [a, b] = [h.server(), h.server()];
        await a.pull('hourly');
        const removing = gate(), go = gate();
        h.ql.registerHook('beforeDelete', async (ctx: Rec) => { if (ctx.object === TARGET.name) { removing.open(); await go.passed; } });
        await a.purger.start(request);
        await removing.passed;
        expect(await closeInterruptedSyncRuns(h.ql, { info() {} } as never)).toBe(1);
        await expect(b.pull('hourly')).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.state.reads).toBe(1);
        go.open();
        await a.purger.stop();
        expect((await b.pull('hourly')).summary.created).toBe(ROWS);
    });

    it('a purge batch waits for another mapping\'s batch into the object', async () => {
        const h = await rig();
        const s = h.server();
        await s.pull('hourly');
        const busy = await h.lock.acquire(syncWriteLeaseKey(TARGET.name, ORG), { ttlMs: 10_000 });
        const { runId } = await s.purger.start(request);
        await new Promise((resolve) => setTimeout(resolve, 120));
        expect(await h.keys()).toEqual(EACH_ONCE);
        await busy!.release();
        await vi.waitFor(async () => expect((await h.runs()).find((r) => r.id === runId)?.status).toBe('completed'));
        expect(await h.keys()).toEqual([]);
    });

    it('a purge that loses its lease between two batches stops, and its record says why', async () => {
        const h = await rig();
        const leases = testLeases(h.lock);
        const s = h.server(leases);
        await h.server().pull('hourly');
        vi.spyOn(leases, 'write').mockRejectedValue(new SyncLeaseLostError('key'));
        const { runId } = await s.purger.start(request);
        await vi.waitFor(async () => expect((await h.runs()).find((r) => r.id === runId)?.status).toBe('failed'));
        const run = (await h.runs()).find((r) => r.id === runId)!;
        expect(run).toMatchObject({ failure_reason: 'sync_lease_unavailable', purged_count: 0, failure: expect.stringContaining('was lost, so the purge stopped there. 0 row(s)') });
        expect(await h.keys()).toEqual(EACH_ONCE);
    });

    it('refused, or unable to start, gives the lease back', async () => {
        const h = await rig();
        const s = h.server();
        const insert = h.ql.insert.bind(h.ql);
        h.ql.insert = async () => { throw new Error('no table'); };
        await expect(s.purger.start(request)).rejects.toMatchObject({ reason: 'run_record_unavailable' });
        h.ql.insert = insert;
        const { runId } = await s.purger.start(request);
        await vi.waitFor(async () => expect((await h.runs()).find((r) => r.id === runId)?.status).toBe('completed'));
    });

    it('a lock that does not answer starts no purge', async () => {
        const h = await rig();
        const s = h.server(testLeases({ acquire: async () => { throw new Error('ECONNREFUSED 10.0.0.7'); } } as unknown as ILock));
        const error = await s.purger.start(request).catch((e: unknown) => e as Rec);
        expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'sync_lease_unavailable' });
        expect((error as Rec).message).not.toContain('ECONNREFUSED');
        expect(await h.runs()).toEqual([]);
    });
});

describe('a lock that fails the run', () => {
    it('does not answer at the start: nothing is read, and the run record says why', async () => {
        const h = await rig();
        const s = h.server(testLeases({ acquire: async () => { throw new Error('ECONNREFUSED 10.0.0.7'); } } as unknown as ILock));
        await expect(s.pull('hourly')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, reason: 'sync_lease_unavailable' });
        expect(h.state.reads).toBe(0);
        const [run] = await h.runs();
        expect(run).toMatchObject({ status: 'failed', failure_reason: 'sync_lease_unavailable' });
        expect(run.failure).not.toContain('ECONNREFUSED');
    });

    it.each([
        ['the run lease, before the first batch', (key: string) => key.endsWith(':run'), 'onRead' as const, 0, 'hourly'],
        ['the run lease, during a batch', (key: string) => key.endsWith(':run'), 'onWrite' as const, ROWS, 'hourly'],
        ['the run lease, after the last batch', (key: string) => key.endsWith(':run'), 'onRead' as const, ROWS, 'paged'],
        ['the write lease, during a batch', (key: string) => key.endsWith(':batch'), 'onWrite' as const, ROWS, 'hourly'],
    ])('loses %s: no further batch, no position, and the run ends failed', async (_what, mine, when, written, mapping) => {
        const h = await rig();
        const lost = new Set<string>();
        const lossy = {
            acquire: async (key: string, opts: never) => {
                const handle = await h.lock.acquire(key, opts);
                return handle && { ...handle, isHeld: () => !lost.has(key) && handle.isHeld(), release: () => handle.release(), renew: (ms?: number) => handle.renew(ms) };
            },
        } as unknown as ILock;
        const spy = vi.spyOn(lossy, 'acquire');
        h.state[when] = async () => {
            // The paged read's second answer is the empty page that ends it, after the last batch.
            if (mapping === 'paged' && h.state.reads === 1) return;
            if (mapping === 'paged') h.state.records = [];
            for (const [key] of spy.mock.calls) if (mine(key)) lost.add(key);
        };
        await expect(h.server(testLeases(lossy)).pull(mapping)).rejects.toMatchObject({ status: 503, reason: 'sync_lease_unavailable', message: expect.stringContaining('was lost') });
        expect((await h.keys()).length).toBe(written);
        expect((await h.runs())[0]).toMatchObject({ status: 'failed', failure_reason: 'sync_lease_unavailable', created_count: written, watermark_committed: null });
    });

    it('waits for another batch only so long, and then writes nothing', async () => {
        const h = await rig();
        const leases = testLeases(h.lock);
        vi.spyOn(leases, 'write').mockRejectedValue(new SyncWriteBusyError('key'));
        await expect(h.server(leases).pull('hourly')).rejects.toMatchObject({
            status: 503, reason: 'sync_lease_unavailable', message: expect.stringContaining('was held for 5 minutes by another pull or purge'),
        });
        expect(await h.keys()).toEqual([]);
        expect((await h.runs())[0]).toMatchObject({ status: 'failed', failure_reason: 'sync_lease_unavailable' });
    });
});

describe('SyncLeases', () => {
    it('spells one key per kind, organization, package and mapping, and none that another could spell', () => {
        const keys = [
            { kind: 'mapping', mapping: 'm' }, { kind: 'mapping', mapping: 'm', organizationId: 'o' },
            { kind: 'mapping', mapping: 'm', mappingPackage: 'o' }, { kind: 'mapping', mapping: 'm', mappingPackage: 'a:b' },
            { kind: 'mapping', mapping: 'b:m', mappingPackage: 'a' }, { kind: 'without_package', mapping: 'm' }, { kind: 'without_source', object: 'm' },
        ].map((scope) => syncRunLeaseKey(scope as never));
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('two environments on one lock do not meet, also with one organization id and with none', async () => {
        const lock = new MemoryLock();
        const held: Array<{ release(): Promise<void> }> = [];
        const wrote: string[] = [];
        for (const environment of ['env_prod', 'env_staging', ' ']) {
            vi.stubEnv('OS_ENVIRONMENT_ID', environment);
            const leases = testLeases(lock);
            for (const organizationId of ['o', undefined]) {
                const run = await leases.run({ kind: 'mapping', mapping: 'm', ...(organizationId ? { organizationId } : {}) });
                expect(run, `${environment}/${organizationId}`).not.toBeNull();
                held.push(run!);
                held.push((await lock.acquire(syncWriteLeaseKey('t', organizationId), { ttlMs: SYNC_LEASE_MS }))!);
                expect(await leases.run({ kind: 'mapping', mapping: 'm', ...(organizationId ? { organizationId } : {}) })).toBeNull();
            }
            await leases.write(held[0] as never, 'other', 'o', async () => { wrote.push(environment); });
        }
        expect(held.every(Boolean)).toBe(true);
        expect(wrote).toHaveLength(3);
        for (const lease of held) await lease.release();
    });

    it('a waiting run is next: a run of many batches does not pass it again and again', async () => {
        const leases = testLeases(new MemoryLock());
        const [big, small] = [(await leases.run({ kind: 'mapping', mapping: 'big' }))!, (await leases.run({ kind: 'mapping', mapping: 'small' }))!];
        const order: string[] = [];
        const batch = (name: string) => leases.write(name === 'big' ? big : small, 't', 'o', async () => {
            order.push(name);
            await new Promise((done) => setTimeout(done, 20));
        });
        const all = (async () => { for (let i = 0; i < 12; i++) await batch('big'); })();
        while (order.length === 0) await new Promise((done) => setTimeout(done, 1));
        await batch('small');
        await all;
        // The one going on when the small run asks, and at most one that already had the turn.
        expect(order.indexOf('small')).toBeLessThanOrEqual(2);
        expect(order).toHaveLength(13);
        await Promise.all([big.release(), small.release()]);
    });

    it('gives up on a busy write lease after its wait, and runs nothing', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
        const lock = new MemoryLock();
        const leases = testLeases(lock);
        const run = (await leases.run({ kind: 'mapping', mapping: 'm' }))!;
        await lock.acquire(syncWriteLeaseKey('t', undefined), { ttlMs: SYNC_WRITE_WAIT_MS * 2 });
        const work = vi.fn(async () => undefined);
        const settled = expect(leases.write(run, 't', undefined, work)).rejects.toBeInstanceOf(SyncWriteBusyError);
        await vi.advanceTimersByTimeAsync(SYNC_WRITE_WAIT_MS + 1000);
        await settled;
        expect(work).not.toHaveBeenCalled();
        await run.release();
    });

    it('holds the write lease until the work has settled, a failed one too', async () => {
        const lock = new MemoryLock();
        const leases = testLeases(lock);
        const run = (await leases.run({ kind: 'mapping', mapping: 'm' }))!;
        const free = async () => { const h = await lock.acquire(syncWriteLeaseKey('t', 'o'), { ttlMs: SYNC_LEASE_MS }); await h?.release(); return h !== null; };
        await leases.write(run, 't', 'o', async () => { expect(await free()).toBe(false); });
        await expect(leases.write(run, 't', 'o', async () => { throw new Error('refused'); })).rejects.toThrow('refused');
        expect(await free()).toBe(true);
        await run.release();
        await expect(leases.write(run, 't', 'o', async () => undefined)).rejects.toBeInstanceOf(SyncLeaseLostError);
        expect(await free()).toBe(true);
    });

    it('an object whose rows belong to no organization has one write lease for all of them', async () => {
        const lock = new MemoryLock();
        const acquire = vi.spyOn(lock, 'acquire');
        const leases = testLeases(lock, { rowsHaveOrganization: (object) => object !== 'shared' });
        const run = (await leases.run({ kind: 'mapping', mapping: 'm' }))!;
        for (const object of ['shared', 'own']) for (const org of ['a', 'b']) await leases.write(run, object, org, async () => undefined);
        expect(new Set(acquire.mock.calls.map(([key]) => key).filter((key) => key.endsWith(':batch'))).size).toBe(3);
        await run.release();
    });
});

describe('the plugin', () => {
    it.each(['the cluster service\'s lock', 'its own lock'])('takes the leases on %s', async (which) => {
        const plugin = new AutomationServicePlugin({ suspendedRunStore: 'memory' });
        const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
        const cluster = new MemoryLock();
        const asked = vi.spyOn(cluster, 'acquire');
        if (which !== 'its own lock') {
            kernel.use({ name: 'cluster', version: '0.0.0', init: async (ctx: Rec) => { ctx.registerService('cluster', { lock: cluster }); } } as never);
        }
        kernel.use(plugin);
        await kernel.bootstrap();
        try {
            const leases = (plugin as any).syncLeases as SyncLeases;
            const held = await leases.run({ kind: 'mapping', mapping: 'm' });
            expect(await leases.run({ kind: 'mapping', mapping: 'm' })).toBeNull();
            await held!.release();
            expect(asked).toHaveBeenCalledTimes(which === 'its own lock' ? 0 : 2);
        } finally {
            await kernel.shutdown();
        }
    });
});
