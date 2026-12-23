// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] Whose row a synced row is: two packages and the environment
 * each hold a mapping named `orders_pull` on one target, and each pull stamps,
 * marks and clears its own rows only; a row with no `_sync_source_package`, last
 * written before the column existed, is attributed by its run record or by
 * nobody.
 *
 * End to end through `pullConnectorSource` on a real engine: the target and
 * `sys_sync_run` on SQLite, the source a connector action answering a full set
 * (`paging: { style: 'none' }`), so every pull marks by absence.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, markSyncPullWrite } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { ConnectorPullError } from './pull-refusal.js';
import { SysSyncRun } from './sys-sync-run.object.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { syncSourceOf } from './sync-source-identity.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

type Rec = Record<string, unknown>;

const NAME = 'orders_pull';
const JOB = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
/** Before every run of this file, so an absence mark reaches the row. */
const LONG_AGO = '2020-01-01T00:00:00.000Z';

const TARGET = {
    name: 'order_copy', label: 'Order (synced)', managedBy: 'synced',
    fields: {
        external_no: { name: 'external_no', label: 'External no', type: 'text' },
        amount: { name: 'amount', label: 'Amount', type: 'number' },
    },
};

/** Who holds the mapping: a package id, or the environment. Each reads an action of its own. */
type Holder = 'com.acme.a' | 'com.acme.b' | '_env';

const mappingOf = (holder: Holder): Rec => ({
    name: NAME, targetObject: 'order_copy', mode: 'upsert', upsertKey: ['external_no'],
    fieldMapping: [{ source: 'no', target: 'external_no' }, { source: 'amount', target: 'amount' }],
    connectorSource: { connector: 'erp', action: holder, paging: { style: 'none' } },
});

interface Harness {
    ql: ObjectQL;
    deps: ConnectorPullDeps;
    /** What each holder's source sends. */
    sends: Record<Holder, string[]>;
    pull(holder: Holder): Promise<{ marked: number; cleared: number }>;
}

let driver: SqlDriver | undefined;
afterEach(async () => {
    await driver?.disconnect?.();
    driver = undefined;
});

async function harness(over: { ledger?: boolean } = {}): Promise<Harness> {
    const ql = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    ql.registerDriver(driver, true);
    await ql.init();
    ql.registry.registerObject(TARGET as never);
    ql.registry.registerObject(SysSyncRun as never);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const sends: Harness['sends'] = { 'com.acme.a': [], 'com.acme.b': [], _env: [] };
    const deps: ConnectorPullDeps = {
        protocol: {
            async getMetaItem({ type, name }) {
                if (type === 'object' && name === 'order_copy') return { type, name, item: TARGET };
                return type === 'mapping' && name === NAME ? { type, name, item: mappingOf('_env') } : undefined;
            },
            async findData({ object, query, context }) {
                const { object: _omit, count: _count, ...rest } = (query ?? {}) as EngineQueryOptions & { object?: string; count?: unknown };
                return { object, records: await ql.find(object, { ...rest, context: context as EngineQueryOptions['context'] }) };
            },
            async createData({ object, data, context }) {
                return ql.insert(object, data, { context: context as never });
            },
            async updateData({ object, id, data, context }) {
                return ql.update(object, data, { where: { id }, context: context as never });
            },
        },
        registry: {
            resolveConnectorAction: (_connector: string, action: string) => async () => ({
                status: 200, ok: true, body: sends[action as Holder].map((no) => ({ no, amount: 1 })),
            }),
            getConnectorOrigin: () => 'declarative',
            getConnectorDegradedReason: () => undefined,
            getConnectorDescriptors: () => [],
        } as never,
        providerOf: () => 'rest',
        logger: { debug() {}, info() {}, warn() {}, error() {} } as never,
        mappingByPackage: (_name, packageId) => ({
            status: 'resolved', item: mappingOf(packageId as Holder), holder: { kind: 'package', packageId },
        }) as never,
        ...(over.ledger === false ? {} : { runs: new ObjectStoreSyncRunLedger(ql as never) }),
    };
    return {
        ql, deps, sends,
        async pull(holder) {
            const result = await pullConnectorSource(deps, {
                mapping: NAME, context: JOB, ...(holder === '_env' ? {} : { callerPackageId: holder }),
            });
            expect(result.summary.errors, JSON.stringify(result.summary.results)).toBe(0);
            expect(result.deletes?.note).toBe('judged');
            return { marked: result.deletes!.marked, cleared: result.deletes!.cleared };
        },
    };
}

/** Every copied row: the holder it names, and whether it is marked deleted. The mapping's name is the same on all. */
async function rows(ql: ObjectQL): Promise<Record<string, [holder: unknown, marked: boolean]>> {
    const found = await ql.find('order_copy', { orderBy: [{ field: 'external_no', order: 'asc' }], context: JOB as never });
    expect(new Set(found.map((r: Rec) => r._sync_source))).toEqual(new Set([NAME]));
    return Object.fromEntries(found.map((r: Rec) => [r.external_no, [r._sync_source_package, r._sync_deleted_at != null]]));
}

/** A row as a pull stamped it before the column: the mapping's name, no package, and the run that wrote it. */
async function oldRow(ql: ObjectQL, no: string, runId: string | null): Promise<void> {
    await ql.insert('order_copy', {
        external_no: no, amount: 1, _sync_source: NAME, _sync_external_id: no, _sync_pulled_at: LONG_AGO, _sync_run_id: runId,
    }, { context: markSyncPullWrite(JOB) as never });
}

/** The run record of a pull that ended. */
async function runRecord(ql: ObjectQL, id: string, over: Rec): Promise<void> {
    await ql.insert(SYNC_RUN_OBJECT, {
        id, organization_id: DEFAULT_ORGANIZATION_ID, mapping: NAME, status: 'completed', started_at: LONG_AGO,
        mapping_package: null, target_object: 'order_copy', holds_position: false, ...over,
    }, { context: { isSystem: true } as never });
}

describe('[ADR-0153 D4] syncSourceOf', () => {
    it('keeps the name as it is, and names the holder beside it: the package, or the environment', () => {
        expect(syncSourceOf(NAME, 'com.acme.a')).toEqual({ mapping: NAME, package: 'com.acme.a' });
        expect(syncSourceOf(NAME)).toEqual({ mapping: NAME, package: '_env' });
    });
});

describe('[ADR-0153 D3, D4] one mapping name, three holders, one target', () => {
    it('each full pull marks and clears its own rows only, run after run', async () => {
        const h = await harness();
        h.sends['com.acme.a'] = ['A-1', 'A-2'];
        h.sends['com.acme.b'] = ['B-1'];
        h.sends._env = ['E-1'];
        for (let round = 0; round < 2; round++) {
            for (const holder of ['com.acme.a', 'com.acme.b', '_env'] as const) {
                expect(await h.pull(holder), `${holder}, round ${round}`).toEqual({ marked: 0, cleared: 0 });
            }
        }
        expect(await rows(h.ql)).toEqual({
            'A-1': ['com.acme.a', false],
            'A-2': ['com.acme.a', false],
            'B-1': ['com.acme.b', false],
            'E-1': ['_env', false],
        });

        h.sends['com.acme.a'] = ['A-1'];
        expect(await h.pull('com.acme.b')).toEqual({ marked: 0, cleared: 0 });
        expect(await h.pull('_env')).toEqual({ marked: 0, cleared: 0 });
        expect(await h.pull('com.acme.a')).toEqual({ marked: 1, cleared: 0 });
        expect((await rows(h.ql))['A-2']).toEqual(['com.acme.a', true]);
        h.sends['com.acme.a'] = ['A-1', 'A-2'];
        expect(await h.pull('com.acme.a')).toEqual({ marked: 0, cleared: 1 });
    });
});

describe('[ADR-0153 D4] a row with no package', () => {
    const LEFT = { 'OLD-A': [null, false], 'OLD-E': [null, false], 'OLD-GONE': [null, false], 'OLD-NONE': [null, false], 'OLD-UNSAID': [null, false] };

    /** One old row per kind of evidence, and no holder's source sends any of them. */
    async function withOldRows(over: { ledger?: boolean } = {}): Promise<Harness> {
        const h = await harness(over);
        await runRecord(h.ql, 'run_a', { mapping_package: 'com.acme.a' });
        await runRecord(h.ql, 'run_env', {});
        // Stopped before it said what it reads: no target, so its empty package says nothing.
        await runRecord(h.ql, 'run_unsaid', { status: 'failed', target_object: null });
        await oldRow(h.ql, 'OLD-A', 'run_a');
        await oldRow(h.ql, 'OLD-E', 'run_env');
        await oldRow(h.ql, 'OLD-UNSAID', 'run_unsaid');
        await oldRow(h.ql, 'OLD-GONE', 'run_swept');
        await oldRow(h.ql, 'OLD-NONE', null);
        for (const holder of ['com.acme.a', 'com.acme.b', '_env'] as const) h.sends[holder] = [`NEW-${holder}`];
        return h;
    }
    const old = async (h: Harness) => Object.fromEntries(Object.entries(await rows(h.ql)).filter(([no]) => no.startsWith('OLD-')));

    it('is marked by the holder its run record names, which stamps its package on it', async () => {
        const h = await withOldRows();
        expect(await h.pull('com.acme.a')).toEqual({ marked: 1, cleared: 0 });
        expect(await old(h)).toEqual({ ...LEFT, 'OLD-A': ['com.acme.a', true] });
    });

    it('a package of the same name that did not write it leaves it alone', async () => {
        const h = await withOldRows();
        expect(await h.pull('com.acme.b')).toEqual({ marked: 0, cleared: 0 });
        expect(await old(h)).toEqual(LEFT);
    });

    it("the environment's mapping takes its own only: not a package's, nor one no run record names", async () => {
        const h = await withOldRows();
        expect(await h.pull('_env')).toEqual({ marked: 1, cleared: 0 });
        expect(await old(h)).toEqual({ ...LEFT, 'OLD-E': ['_env', true] });
    });

    it('a run of another organization, or of another mapping, names no holder here', async () => {
        const h = await harness();
        await runRecord(h.ql, 'run_other_org', { mapping_package: 'com.acme.a', organization_id: 'org_other' });
        await runRecord(h.ql, 'run_other_name', { mapping_package: 'com.acme.a', mapping: 'other_pull' });
        await runRecord(h.ql, 'run_a', { mapping_package: 'com.acme.a' });
        const own = await h.deps.runs!.ownRuns!(
            { mapping: NAME, mappingPackage: 'com.acme.a', organizationId: DEFAULT_ORGANIZATION_ID },
            ['run_other_org', 'run_other_name', 'run_a', 'run_swept'],
        );
        expect([...own]).toEqual(['run_a']);
    });

    it('a table made before the column gains it by the schema sync, and its rows read as rows with no package', async () => {
        const h = await harness();
        await runRecord(h.ql, 'run_a', { mapping_package: 'com.acme.a' });
        await oldRow(h.ql, 'OLD-A', 'run_a');
        const columns = async () => (await driver!.execute("select name from pragma_table_info('order_copy')") as Rec[]).map((c) => c.name);
        await driver!.execute('alter table order_copy drop column _sync_source_package');
        expect(await columns()).not.toContain('_sync_source_package');

        await h.ql.syncSchemas();
        expect(await columns()).toContain('_sync_source_package');
        expect(await old(h)).toEqual({ 'OLD-A': [null, false] });
        h.sends['com.acme.a'] = ['NEW-A'];
        expect(await h.pull('com.acme.a')).toEqual({ marked: 1, cleared: 0 });
        expect(await old(h)).toEqual({ 'OLD-A': ['com.acme.a', true] });
    });

    it('takes the package of the holder whose pull reads it again', async () => {
        const h = await withOldRows();
        h.sends['com.acme.b'] = ['OLD-GONE'];
        expect(await h.pull('com.acme.b')).toEqual({ marked: 0, cleared: 0 });
        expect(await old(h)).toEqual({ ...LEFT, 'OLD-GONE': ['com.acme.b', false] });
    });

    it.each(['no run ledger', 'a run ledger that cannot say who ran a run'])('with %s, belongs to nobody', async (kind) => {
        const h = await withOldRows({ ledger: kind !== 'no run ledger' });
        if (h.deps.runs) (h.deps.runs as { ownRuns?: unknown }).ownRuns = undefined;
        expect(await h.pull('com.acme.a')).toEqual({ marked: 0, cleared: 0 });
        expect(await old(h)).toEqual(LEFT);
    });

    it('whose run records cannot be read stops the pull before it marks anything (503 run_record_unavailable)', async () => {
        const h = await withOldRows();
        h.deps.runs!.ownRuns = async () => { throw new Error('store detail'); };
        const err = await h.pull('com.acme.a').then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(ConnectorPullError);
        expect([(err as ConnectorPullError).code, (err as ConnectorPullError).status, (err as ConnectorPullError).reason])
            .toEqual(['SERVICE_UNAVAILABLE', 503, 'run_record_unavailable']);
        expect((err as Error).message).not.toContain('store detail');
        expect(await old(h)).toEqual(LEFT);
    });
});
