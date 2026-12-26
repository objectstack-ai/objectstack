// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] A pull somebody starts (`./sync-pull-start.ts`): the real pull
 * over ObjectQL and SQLite, its source held open so that "answered while it
 * goes on" is a fact of the test. The datasource arm's own case is in
 * `./datasource-pull.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { appAuthoredSystemContext, appAutomationElevationOf, LiteKernel } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { DEFAULT_ORGANIZATION_ID as ORG, installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { testLeases } from './sync-lease.testkit.js';
import { SyncPullStarter } from './sync-pull-start.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SysSyncRun } from './sys-sync-run.object.js';

type Rec = Record<string, any>;

const SYSTEM = { isSystem: true };
const TARGET = {
    name: 'order_copy', label: 'Order (synced)', managedBy: 'synced',
    fields: { external_no: { name: 'external_no', label: 'External no', type: 'text' } },
};
const MAPPING = {
    name: 'orders', targetObject: TARGET.name, mode: 'upsert', upsertKey: ['external_no'],
    fieldMapping: [{ source: 'no', target: 'external_no' }],
    connectorSource: { connector: 'erp', action: 'list', paging: { style: 'none' }, deletePolicy: 'ignore' },
};

let driver: SqlDriver | undefined;
afterEach(async () => {
    await driver?.disconnect();
    driver = undefined;
});

/** A source that answers when told to. */
function source() {
    let settle!: { answer: (rows: Rec[]) => void; fail: (error: Error) => void };
    const rows = new Promise<Rec[]>((resolve, reject) => { settle = { answer: resolve, fail: reject }; });
    return { ...settle, read: () => rows };
}

async function rig(over: { mapping?: Rec; declared?: boolean; drainMs?: number; keepsRuns?: boolean } = {}) {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const ql: any = new ObjectQL();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [TARGET, SysSyncRun]) ql.registry.registerObject(object);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const erp = source();
    const reads = vi.fn(erp.read);
    const warnings: string[] = [];
    /** The context each row write of a pull arrives with. */
    const wrote: unknown[] = [];
    const logger = { debug() {}, info() {}, warn: (message: string) => { warnings.push(message); }, error() {} } as never;
    const items: Rec = { mapping: { orders: over.mapping ?? MAPPING }, object: { order_copy: TARGET } };
    const deps: ConnectorPullDeps = {
        protocol: {
            async getMetaItem({ type, name }) {
                const item = items[type]?.[name];
                return item ? { type, name, item } : undefined;
            },
            async findData({ object, query, context }) {
                const { object: _object, count: _count, ...rest } = (query ?? {}) as Rec;
                return { object, records: await ql.find(object, { ...rest, context }) };
            },
            async createData({ object, data, context }) { wrote.push(context); return ql.insert(object, data, { context }); },
            async updateData({ object, id, data, context }) { return ql.update(object, data, { where: { id }, context }); },
        },
        registry: {
            resolveConnectorAction: () => async () => ({ ok: true, status: 200, body: await reads() }),
            getConnectorOrigin: () => 'declarative', getConnectorDegradedReason: () => undefined,
            getConnectorDescriptors: () => [{
                name: 'erp', actions: [{
                    key: 'list',
                    ...(over.declared ? { outputSchema: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { other: { type: 'string' } } } } } : {}),
                }],
            }],
        } as never,
        providerOf: () => (over.declared ? 'openapi' : 'rest'), logger, runs: new ObjectStoreSyncRunLedger(ql), leases: testLeases(),
    };
    const starter = new SyncPullStarter({
        pull: (request) => pullConnectorSource(deps, request), keepsRuns: () => over.keepsRuns ?? true, logger: () => logger,
        ...(over.drainMs === undefined ? {} : { drainMs: over.drainMs }),
    });
    return {
        starter, erp, reads, warnings, wrote,
        start: (request: Rec = {}) => starter.start({ mapping: 'orders', context: { ...SYSTEM, tenantId: ORG } as never, trigger: 'manual', requestedBy: 'usr_1', ...request }),
        rows: async () => ((await ql.find(TARGET.name, { context: SYSTEM })) as Rec[]).length,
        runs: async () => (await ql.find(SYNC_RUN_OBJECT, { context: SYSTEM })) as Rec[],
    };
}

describe('SyncPullStarter', () => {
    it('answers the run while the source is still being read, and the run ends on its row', async () => {
        const h = await rig();
        const { runId } = await h.start();
        expect(await h.runs()).toMatchObject([{ id: runId, status: 'running', trigger: 'manual', requested_by: 'usr_1', organization_id: ORG, job_run_id: null }]);
        expect(await h.rows()).toBe(0);
        h.erp.answer([{ no: 'A-1' }, { no: 'A-2' }]);
        await h.starter.stop();
        expect(await h.runs()).toMatchObject([{ id: runId, status: 'completed', created_count: 2 }]);
        expect(await h.rows()).toBe(2);
        expect(h.warnings).toEqual([]);
    });

    it('hands the pull the context the start was given: each row is written as the job it was started for', async () => {
        const h = await rig();
        await h.start({ context: appAuthoredSystemContext('job', { tenantId: ORG }) });
        h.erp.answer([{ no: 'A-1' }]);
        await h.starter.stop();
        expect(await h.rows()).toBe(1);
        expect(h.wrote).toHaveLength(1);
        expect(h.wrote[0]).toMatchObject({ isSystem: true, tenantId: ORG });
        expect(appAutomationElevationOf(h.wrote[0] as never)).toBe('job');
    });

    it('refuses a second start of the mapping, naming the run that is going on', async () => {
        const h = await rig();
        const { runId } = await h.start();
        await expect(h.start()).rejects.toMatchObject({ status: 409, reason: 'pull_running', runId });
        h.erp.answer([]);
        await h.starter.stop();
        expect(await h.runs()).toHaveLength(1);
    });

    it.each([
        ['a mapping that is not there', { request: { mapping: 'gone' } }, { status: 404, reason: 'mapping_not_found' }],
        ['a mapping that names no source', { mapping: { ...MAPPING, connectorSource: undefined } }, { status: 400, reason: 'no_connector_source' }],
        ['a source field its declared answer does not have', { declared: true }, { status: 502, reason: 'source_column_missing' }],
    ])('hands %s to the caller, and reads nothing', async (_what, over: Rec, refusal) => {
        const h = await rig(over);
        await expect(h.start(over.request)).rejects.toMatchObject(refusal);
        expect(h.reads).not.toHaveBeenCalled();
        expect(await h.runs()).toMatchObject([{ status: 'failed', failure_reason: refusal.reason, requested_by: 'usr_1' }]);
    });

    it('a pull that stops after the answer says so on its row, and rejects nowhere', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const h = await rig();
            const { runId } = await h.start();
            h.erp.fail(new Error('connection reset'));
            await h.starter.stop();
            expect(await h.runs()).toMatchObject([{ id: runId, status: 'failed' }]);
            expect(h.warnings.filter((w) => w.startsWith('[Automation] pull of mapping "orders" failed'))).toHaveLength(1);
            await new Promise((resolve) => { setImmediate(resolve); });
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('starts nothing where no run is kept, and nothing once the server stops', async () => {
        const bare = await rig({ keepsRuns: false });
        await expect(bare.start()).rejects.toMatchObject({ status: 503, reason: 'run_record_unavailable' });
        await driver!.disconnect();
        const h = await rig();
        await h.starter.stop();
        await expect(h.start()).rejects.toMatchObject({ status: 503, message: expect.stringContaining('the server is stopping') });
        expect(await h.runs()).toEqual([]);
    });

    it('never leaves its caller waiting for a pull that ends without an answer', async () => {
        const starter = new SyncPullStarter({ pull: async () => undefined, keepsRuns: () => true, logger: () => undefined });
        await expect(starter.start({ mapping: 'orders' })).rejects.toThrow('ended without a run to answer with');
    });

    it('waits for a run only so long when the server stops, and names it', async () => {
        const h = await rig({ drainMs: 20 });
        const { runId } = await h.start();
        const logged = vi.spyOn(h.warnings, 'push');
        await h.starter.stop();
        expect(logged).toHaveBeenCalledWith(expect.stringContaining('the server stops with 1 sync(s)'));
        expect(await h.runs()).toMatchObject([{ id: runId, status: 'running' }]);
        h.erp.answer([]);
        await vi.waitFor(async () => expect(await h.runs()).toMatchObject([{ status: 'completed' }]));
    });
});

describe('the automation service', () => {
    it('a bare engine refuses; the plugin attaches the start, and ends it with itself', async () => {
        await expect(new AutomationEngine({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } } as never)
            .startConnectorSourcePull({ mapping: 'orders' })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        const plugin = new AutomationServicePlugin({ suspendedRunStore: 'memory' });
        const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
        kernel.use(plugin);
        await kernel.bootstrap();
        const stop = vi.spyOn((plugin as any).syncPullStarter as SyncPullStarter, 'stop');
        try {
            // No data engine in this kernel, so no run record: the plugin's own answer, not the bare engine's.
            await expect((kernel.getService('automation') as AutomationEngine).startConnectorSourcePull({ mapping: 'orders' }))
                .rejects.toMatchObject({ status: 503, reason: 'run_record_unavailable' });
        } finally {
            await kernel.shutdown();
        }
        expect(stop).toHaveBeenCalledTimes(1);
    });
});
