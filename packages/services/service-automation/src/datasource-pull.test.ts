// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D1, D2, D8] A `mapping` with a `datasourceSource`, pulled through
 * `pullConnectorSource` — the contract method a job's `pull` binds through —
 * end to end on a real engine: the source is a federated SQLite table on an
 * external datasource (the built-in read path) or a plugin driver behind the
 * engine's floor (the floored path), the target a `synced` object on the
 * managed SQLite datasource, and every row written through the import runner.
 *
 * The protocol the pull reads and writes through is the engine's own, adapted
 * the way `connector-pull.integration.test.ts` adapts it. Every refusal asserts
 * the ADR-0112 `code` + `status` and the `reason`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { LifecycleService, ObjectQL, assertEngineDeleteDispatch, markSyncPullWrite, type LifecycleEngineLike, type LifecycleObjectLike } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { pullConnectorSource, type ConnectorPullDeps, type ConnectorPullProtocol } from './connector-pull.js';
import { REFUSED_ROW_SAMPLE } from './datasource-pull.js';
import { ConnectorPullError } from './pull-refusal.js';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SysSyncRun } from './sys-sync-run.object.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT, closeInterruptedSyncRuns } from './sync-run-ledger.js';
import { mappingNameResolver } from './connector-package-scope.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { SyncWriteBusyError } from './sync-lease.js';
import { testLeases } from './sync-lease.testkit.js';

type Rec = Record<string, unknown>;

const SYSTEM = { isSystem: true };

const TARGET = {
    name: 'order_copy',
    label: 'Order (synced)',
    managedBy: 'synced',
    fields: {
        external_no: { name: 'external_no', label: 'External no', type: 'text' },
        amount: { name: 'amount', label: 'Amount', type: 'number' },
        // Not `updated_at`: that is the platform's audit column, stamped on every write.
        source_updated_at: { name: 'source_updated_at', label: 'Updated at (source)', type: 'datetime' },
    },
};

const SOURCE = {
    name: 'erp_order',
    label: 'ERP order',
    datasource: 'erp',
    external: {
        remoteName: 'ERP_ORDERS',
        columnMap: { ORDER_NO: 'id', UPDATED_AT: 'updated_at', AMOUNT: 'amount', ORG: 'organization_id' },
    },
    fields: {
        updated_at: { name: 'updated_at', label: 'Updated at', type: 'datetime' },
        amount: { name: 'amount', label: 'Amount', type: 'number' },
    },
};

const MAPPING = {
    name: 'erp_orders_pull',
    targetObject: 'order_copy',
    mode: 'upsert',
    upsertKey: ['external_no'],
    fieldMapping: [
        { source: 'id', target: 'external_no' },
        { source: 'amount', target: 'amount' },
        { source: 'updated_at', target: 'source_updated_at' },
    ],
    datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, deletePolicy: 'ignore' },
};

const ERP_DEF = { name: 'erp', driver: 'sqlite', schemaMode: 'external' };

const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms).toISOString();

interface Harness {
    ql: ObjectQL;
    /** The managed SQLite driver: the target's, and `sys_sync_run`'s when `runs` is on. */
    main: SqlDriver;
    erp: any;
    meta: { object: Map<string, Rec>; mapping: Map<string, Rec>; datasource: Map<string, Rec> };
    deps: ConnectorPullDeps;
}

let open: Harness | undefined;
afterEach(async () => {
    await open?.erp?.disconnect?.();
    open = undefined;
    delete process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_DATA_MAX_PAGE_SIZE;
});

/** The engine's own protocol, adapted as the connector pull's integration test adapts it; metadata from `meta`. */
function protocolOver(ql: ObjectQL, meta: Harness['meta']): ConnectorPullProtocol {
    return {
        async getMetaItem({ type, name }) {
            const item = (meta as Record<string, Map<string, Rec>>)[type]?.get(name);
            return item ? { type, name, item } : undefined;
        },
        async findData({ object, query, context }) {
            // `count` is the door's own (it decides whether to count beside the page); the engine never sees it.
            const { object: _omit, count: _count, ...rest } = (query ?? {}) as EngineQueryOptions & { object?: string; count?: unknown };
            return { object, records: await ql.find(object, { ...rest, context: context as EngineQueryOptions['context'] }) };
        },
        async createData({ object, data, context }) {
            return ql.insert(object, data, { context: context as never });
        },
        async updateData({ object, id, data, context }) {
            return ql.update(object, data, { where: { id }, context: context as never });
        },
    };
}

/** A managed SQLite target and an external SQLite datasource `erp` holding `ERP_ORDERS`. */
async function harness(
    rows: Array<{ no: string; at: string | null; amount?: number; org?: string }>,
    over: { source?: Rec; target?: Rec; mapping?: Rec; runs?: boolean; logger?: Rec; objects?: Rec[]; keyColumn?: 'text' | 'integer' } = {},
    setup?: (ql: ObjectQL) => void,
): Promise<Harness> {
    const ql = new ObjectQL();
    const main = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    ql.registerDriver(main, true);
    const erp: any = new SqlDriver({
        client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external',
    } as any);
    erp.name = 'erp';
    ql.registerDriver(erp);
    ql.registerDatasourceDef(ERP_DEF as any);
    await ql.init();
    await erp.knex.raw(`create table ERP_ORDERS (ORDER_NO ${over.keyColumn ?? 'text'} primary key, UPDATED_AT text, AMOUNT integer, ORG text)`);
    for (const r of rows) {
        await erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', [r.no, r.at, r.amount ?? 1, r.org ?? DEFAULT_ORGANIZATION_ID]);
    }
    setup?.(ql);
    const source = over.source ?? SOURCE;
    const target = over.target ?? TARGET;
    ql.registry.registerObject(target as any);
    ql.registry.registerObject(source as any);
    // A second target or source, for the cases that need one.
    for (const extra of over.objects ?? []) ql.registry.registerObject(extra as any);
    // [ADR-0153 D7] The run record, as the automation plugin registers it.
    if (over.runs) ql.registry.registerObject(SysSyncRun as any);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const meta = {
        object: new Map<string, Rec>([
            [String(target.name), target as Rec], [String(source.name), source as Rec],
            ...(over.objects ?? []).map((o): [string, Rec] => [String(o.name), o]),
        ]),
        mapping: new Map<string, Rec>([[MAPPING.name, (over.mapping ?? MAPPING) as Rec]]),
        datasource: new Map<string, Rec>([['erp', ERP_DEF]]),
    };
    const silent = { debug() {}, info() {}, warn() {}, error() {} };
    const deps: ConnectorPullDeps = {
        protocol: protocolOver(ql, meta),
        registry: {
            resolveConnectorAction: () => undefined,
            getConnectorOrigin: () => undefined,
            getConnectorDegradedReason: () => undefined,
            getConnectorDescriptors: () => [],
        } as never,
        providerOf: () => undefined,
        logger: (over.logger ?? silent) as never,
        ...(over.runs ? { runs: new ObjectStoreSyncRunLedger(ql as never) } : {}),
    };
    open = { ql, main, erp, meta, deps };
    return open;
}

async function refusalOf(p: Promise<unknown>): Promise<ConnectorPullError> {
    const err = await p.then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ConnectorPullError);
    return err as ConnectorPullError;
}

async function copies(ql: ObjectQL): Promise<Rec[]> {
    const rows = await ql.find('order_copy', { orderBy: [{ field: 'external_no', order: 'asc' }], context: SYSTEM as never });
    return rows.map((r: Rec) => ({ external_no: r.external_no, amount: r.amount, updated_at: r.source_updated_at }));
}

describe('[ADR-0153 D1] a datasourceSource pull, end to end (built-in read path)', () => {
    it('copies every row of the federated object into the synced target, and a second run updates rather than duplicates', async () => {
        const h = await harness([
            { no: 'A-1', at: at(1000), amount: 10 },
            { no: 'A-2', at: at(2000), amount: 20 },
            { no: 'A-3', at: at(3000), amount: 30 },
        ]);
        const first = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(first.source).toBe('datasource');
        if (first.source !== 'datasource') return;
        expect(first.summary.errors, JSON.stringify(first.summary.results)).toBe(0);
        expect({ pulled: first.pulled, created: first.summary.created, readPath: first.readPath, object: first.object, datasource: first.datasource })
            .toEqual({ pulled: 3, created: 3, readPath: 'builtin', object: 'erp_order', datasource: 'erp' });
        expect(first.watermark).toEqual({ field: 'updated_at', from: '2026-01-01T00:00:00.000Z', committed: at(3000) });
        expect(await copies(h.ql)).toEqual([
            { external_no: 'A-1', amount: 10, updated_at: at(1000) },
            { external_no: 'A-2', amount: 20, updated_at: at(2000) },
            { external_no: 'A-3', amount: 30, updated_at: at(3000) },
        ]);

        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 25, UPDATED_AT = ? where ORDER_NO = ?', [at(4000), 'A-2']);
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect({ created: second.summary.created, updated: second.summary.updated }).toEqual({ created: 0, updated: 3 });
        expect((await copies(h.ql)).find((r) => r.external_no === 'A-2')).toEqual({ external_no: 'A-2', amount: 25, updated_at: at(4000) });
    });

    // The build refuses an integer key wider than 15 digits; this source holds wider values than it declares.
    const WIDE_KEYED = { ...SOURCE, fields: { ...SOURCE.fields, id: { name: 'id', label: 'No', type: 'number', scale: 0, precision: 15 } } };
    const NEIGHBOURS = [
        { no: '9007199254740992', at: at(1000), amount: 10 },
        { no: '9007199254740993', at: at(2000), amount: 20 },
    ];

    it('neighbouring 64-bit keys are copied to a text field one row each, digit for digit, on every run', async () => {
        const h = await harness(NEIGHBOURS, { source: WIDE_KEYED, keyColumn: 'integer' });
        for (const counts of [{ created: 2, updated: 0 }, { created: 0, updated: 2 }]) {
            const ran = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
            expect({ created: ran.summary.created, updated: ran.summary.updated }).toEqual(counts);
            expect(await h.main.execute('select external_no, _sync_external_id, amount from order_copy order by amount')).toEqual([
                { external_no: '9007199254740992', _sync_external_id: '9007199254740992', amount: 10 },
                { external_no: '9007199254740993', _sync_external_id: '9007199254740993', amount: 20 },
            ]);
        }
    });

    it.each([
        ['the upsertKey field', {}, { external_no: { name: 'external_no', label: 'External no', type: 'number' } }],
        ['a field beside the upsertKey', {
            fieldMapping: [...MAPPING.fieldMapping, { source: 'id', target: 'external_copy' }],
        }, { external_copy: { name: 'external_copy', label: 'External copy', type: 'number' } }],
    ])('a key past 2^53 copied onto a number field, %s, refuses the run and writes nothing (source_key_not_exact, 400)', async (_name, mapping, fields) => {
        const h = await harness(NEIGHBOURS, {
            source: WIDE_KEYED, keyColumn: 'integer',
            mapping: { ...MAPPING, ...mapping }, target: { ...TARGET, fields: { ...TARGET.fields, ...fields } },
        });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'source_key_not_exact']);
        expect(err.message).toContain(`'${Object.keys(fields)[0]}'`);
        expect(err.message).toContain('9007199254740992');
        expect(await copies(h.ql)).toEqual([]);
    });

    it('CONTROL: a key inside 2^53 is copied onto a number field', async () => {
        const h = await harness([{ no: '9007199254740991', at: at(1000), amount: 10 }], {
            source: WIDE_KEYED, keyColumn: 'integer',
            target: { ...TARGET, fields: { ...TARGET.fields, external_no: { name: 'external_no', label: 'External no', type: 'number' } } },
        });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect((await copies(h.ql)).map((r) => r.external_no)).toEqual([9007199254740991]);
    });

    it('a mapping that names neither source is refused naming both keys (no_connector_source, 400)', async () => {
        const { datasourceSource: _drop, ...bare } = MAPPING;
        const h = await harness([], { mapping: bare });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'no_connector_source']);
        expect(err.message).toContain('datasourceSource');
    });
});

describe('[ADR-0153 D1, D3, D4] the binding is judged again before the first read', () => {
    const cases: Array<[string, { source?: Rec; target?: Rec; mapping?: Rec }, string, number, string]> = [
        ['a target that is not managedBy synced', { target: { ...TARGET, managedBy: undefined } }, 'VALIDATION_ERROR', 400, 'mapping_target_refused'],
        // [#32062, ruling 7989063972] A stored mapping older than the build's and the door's refusal.
        ['a target in another system\'s database', { target: { ...TARGET, external: { remoteName: 'copies' } } }, 'VALIDATION_ERROR', 400, 'mapping_target_refused'],
        ['a source with no external binding', { source: { ...SOURCE, external: undefined } }, 'VALIDATION_ERROR', 400, 'source_binding_invalid'],
        ['a columnMap that maps nothing onto id', {
            source: { ...SOURCE, external: { ...SOURCE.external, columnMap: { UPDATED_AT: 'updated_at', AMOUNT: 'amount' } } },
        }, 'VALIDATION_ERROR', 400, 'source_key_missing'],
        ['a watermark field no window can be halved on', {
            source: { ...SOURCE, fields: { ...SOURCE.fields, updated_at: { name: 'updated_at', type: 'text' } } },
        }, 'VALIDATION_ERROR', 400, 'source_binding_invalid'],
        ['a watermark no fieldMapping entry copies unchanged', {
            mapping: { ...MAPPING, fieldMapping: MAPPING.fieldMapping.filter((e) => e.source !== 'updated_at') },
        }, 'VALIDATION_ERROR', 400, 'watermark_field_unmapped'],
        ['a stored mode other than upsert', { mapping: { ...MAPPING, mode: 'insert' } }, 'VALIDATION_ERROR', 400, 'write_mode_unhonourable'],
        ['a stored mapping with no upsertKey', { mapping: { ...MAPPING, upsertKey: [] } }, 'VALIDATION_ERROR', 400, 'upsert_key_empty'],
    ];
    for (const [name, over, code, status, reason] of cases) {
        it(`${name} is refused ${reason} (${status}) and nothing is read or written`, async () => {
            const h = await harness([{ no: 'A-1', at: at(1) }], over);
            const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
            expect([err.code, err.status, err.reason]).toEqual([code, status, reason]);
            if (over.target === undefined) expect(await copies(h.ql)).toEqual([]);
        });
    }

    it('a source on a managed datasource is refused source_binding_invalid (400): its rows are already local', async () => {
        const h = await harness([{ no: 'A-1', at: at(1) }]);
        h.meta.datasource.set('erp', { ...ERP_DEF, schemaMode: 'managed' });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'source_binding_invalid']);
    });
});

describe('[ADR-0153 D8] whose rows a pull reads under a walled posture', () => {
    const WALLED_SOURCE = {
        ...SOURCE,
        fields: { ...SOURCE.fields, organization_id: { name: 'organization_id', label: 'Organization', type: 'text' } },
    };

    it('a source with its own organization_id is read for the job\'s organization only, on every read', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const h = await harness([
            { no: 'A-1', at: at(1), org: DEFAULT_ORGANIZATION_ID },
            { no: 'B-1', at: at(2), org: 'org_other' },
            { no: 'A-2', at: at(3), org: DEFAULT_ORGANIZATION_ID },
        ], { source: WALLED_SOURCE });
        const sent: unknown[] = [];
        const findData = h.deps.protocol.findData.bind(h.deps.protocol);
        h.deps.protocol.findData = async (req) => { if (req.object === 'erp_order') sent.push(req.query?.where); return findData(req); };
        const result = await pullConnectorSource(h.deps, {
            mapping: MAPPING.name, context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID },
        });
        expect(result.summary.errors, JSON.stringify(result.summary.results)).toBe(0);
        expect((await copies(h.ql)).map((r) => r.external_no)).toEqual(['A-1', 'A-2']);
        expect(sent.length).toBeGreaterThan(0);
        expect(sent.every((w) => JSON.stringify(w).includes(`"organization_id":"${DEFAULT_ORGANIZATION_ID}"`))).toBe(true);
    });

    it('a source that states no organization scope is refused source_organization_scope_unstated (400), nothing read', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const h = await harness([{ no: 'A-1', at: at(1) }]);
        let reads = 0;
        const findData = h.deps.protocol.findData.bind(h.deps.protocol);
        h.deps.protocol.findData = async (req) => { if (req.object === 'erp_order') reads++; return findData(req); };
        const err = await refusalOf(pullConnectorSource(h.deps, {
            mapping: MAPPING.name, context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID },
        }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'source_organization_scope_unstated']);
        expect(reads).toBe(0);
    });

    it('a walled source pulled in no organization is refused job_organization_missing (400)', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const h = await harness([{ no: 'A-1', at: at(1) }], { source: WALLED_SOURCE });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'job_organization_missing']);
    });

    it('a shared source (tenancy disabled) is read whole', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const h = await harness([
            { no: 'A-1', at: at(1), org: DEFAULT_ORGANIZATION_ID },
            { no: 'B-1', at: at(2), org: 'org_other' },
        ], { source: { ...SOURCE, tenancy: { enabled: false } } });
        const result = await pullConnectorSource(h.deps, {
            mapping: MAPPING.name, context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID },
        });
        expect(result.pulled).toBe(2);
        // The rows it writes are the job's organization's, so it still has to name one.
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'job_organization_missing']);
    });

    describe('[ADR-0153 D8] a mapping that gives the row an organization', () => {
        const SHARED = {
            ...SOURCE,
            tenancy: { enabled: false },
            external: { ...SOURCE.external, columnMap: { ...SOURCE.external.columnMap, ORG: 'org' } },
            fields: { ...SOURCE.fields, org: { name: 'org', label: 'Organization', type: 'text' } },
        };
        const NAMING = { ...MAPPING, fieldMapping: [...MAPPING.fieldMapping, { source: 'org', target: 'organization_id' }] };
        const ROWS = [
            { no: 'A-1', at: at(1000), org: DEFAULT_ORGANIZATION_ID },
            { no: 'B-1', at: at(2000), org: 'org_other' },
            { no: 'N-1', at: at(3000), org: '' },
        ];
        const JOB = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
        const placed = async (h: Harness) => Object.fromEntries(
            (await h.ql.find('order_copy', { context: SYSTEM as never })).map((r: Rec) => [r.external_no, r.organization_id]));
        const boot = async (rows = ROWS) => {
            const h = await harness(rows, { source: SHARED, mapping: NAMING, runs: true });
            // As the metadata service serves it: with the injected organization column.
            h.meta.object.set('order_copy', h.ql.registry.getObject('order_copy') as Rec);
            await h.ql.insert('sys_organization', { id: 'org_other', name: 'Other' }, { context: SYSTEM as never });
            return h;
        };

        it('isolated: the job\'s organization, or none, is written; another one is refused ORGANIZATION_MISMATCH and listed', async () => {
            process.env.OS_TENANCY_POSTURE = 'isolated';
            const h = await boot();
            const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
            expect([result.summary.created, result.summary.errors], JSON.stringify(result.summary.results)).toEqual([2, 1]);
            expect(await placed(h)).toEqual({ 'A-1': DEFAULT_ORGANIZATION_ID, 'N-1': DEFAULT_ORGANIZATION_ID });
            const [run] = await h.ql.find(SYNC_RUN_OBJECT, { context: SYSTEM as never }) as Rec[];
            expect(run.status).toBe('degraded');
            expect(run.refused_rows).toEqual([{ key: 'B-1', code: 'ORGANIZATION_MISMATCH', field: 'organization_id' }]);
        });

        it('isolated: an update is judged as a create is, and the refused row keeps its values', async () => {
            process.env.OS_TENANCY_POSTURE = 'isolated';
            const h = await boot([ROWS[0]]);
            await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
            await h.erp.knex.raw("update ERP_ORDERS set ORG = 'org_other', AMOUNT = 77, UPDATED_AT = ?", [at(5000)]);
            const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
            expect([second.summary.updated, second.summary.errors]).toEqual([0, 1]);
            expect(await placed(h)).toEqual({ 'A-1': DEFAULT_ORGANIZATION_ID });
            expect((await copies(h.ql))[0].amount).toBe(1);
        });

        it('isolated: the job\'s organization named by its name is resolved first, and written', async () => {
            process.env.OS_TENANCY_POSTURE = 'isolated';
            const h = await boot([ROWS[0]]);
            const own = await h.ql.findOne('sys_organization', { where: { id: DEFAULT_ORGANIZATION_ID }, context: SYSTEM as never }) as Rec;
            await h.erp.knex.raw('update ERP_ORDERS set ORG = ?', [own.name]);
            const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
            expect(result.summary.errors, JSON.stringify(result.summary.results)).toBe(0);
            expect(await placed(h)).toEqual({ 'A-1': DEFAULT_ORGANIZATION_ID });
        });

        it('CONTROL: single has no such rule', async () => {
            const h = await boot();
            const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
            expect(result.summary.errors, JSON.stringify(result.summary.results)).toBe(0);
            expect(await placed(h)).toMatchObject({ 'A-1': DEFAULT_ORGANIZATION_ID, 'B-1': 'org_other' });
        });
    });
});

describe('[ADR-0153 D1] the floored read path, through the pull', () => {
    /** A plugin driver that pushes nothing down and stops at the limit it is sent (`external-driver-floor.test.ts`'s double). */
    function pluginDriver(rows: Rec[]) {
        return {
            name: 'wh',
            version: '0.0.1',
            supports: { transactionsUnsupported: true },
            async connect() {},
            async disconnect() {},
            async find(_object: string, query: Rec = {}) {
                const page = rows.map((r) => ({ ...r }));
                return typeof query.limit === 'number' ? page.slice(0, query.limit) : page;
            },
            async syncSchema() {},
        };
    }
    const WH_SOURCE = { ...SOURCE, name: 'wh_order', datasource: 'wh', external: { remoteName: 'orders', columnMap: { ORDER_NO: 'id' } } };
    const WH_DEF = { name: 'wh', driver: 'com_vendor_wh', schemaMode: 'external', external: { rowCap: 4 } };

    async function floored(rows: Rec[]) {
        const h = await harness(
            [],
            { source: WH_SOURCE, mapping: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, object: 'wh_order' } } },
            (ql) => {
                ql.registerDriver(pluginDriver(rows) as never);
                ql.registerDatasourceDef(WH_DEF as never);
            },
        );
        h.meta.datasource.set('wh', WH_DEF);
        return h;
    }

    it('a source under the cap is read in one window through the floor and copied', async () => {
        const h = await floored([
            { id: 'W-1', updated_at: at(1), amount: 1 },
            { id: 'W-2', updated_at: at(2), amount: 2 },
        ]);
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.source === 'datasource' && result.readPath).toBe('floored');
        expect((await copies(h.ql)).map((r) => r.external_no)).toEqual(['W-1', 'W-2']);
    });

    it('a driver that pushes no bound, over the cap, is refused sync_bounds_not_pushed (422) through the protocol', async () => {
        const h = await floored(Array.from({ length: 6 }, (_, i) => ({ id: `W-${i}`, updated_at: at(i), amount: i })));
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['EXTERNAL_ROW_CAP_EXCEEDED', 422, 'sync_bounds_not_pushed']);
    });
});

describe('[S2] a pull reports counters, never one result per row read', () => {
    it('a multi-batch pull of refused rows keeps at most the bounded sample of them, numbered in read order', async () => {
        process.env.OS_DATA_MAX_PAGE_SIZE = '3';
        // AMOUNT holds text no number field accepts: every row is refused by the runner.
        const h = await harness([]);
        for (let i = 0; i < 25; i++) {
            await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', [`R-${String(i).padStart(2, '0')}`, at(i), 'not-a-number', DEFAULT_ORGANIZATION_ID]);
        }
        let reads = 0;
        const findData = h.deps.protocol.findData.bind(h.deps.protocol);
        h.deps.protocol.findData = async (req) => { if (req.object === 'erp_order') reads++; return findData(req); };
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(reads).toBeGreaterThan(5);
        expect({ total: result.summary.total, errors: result.summary.errors, created: result.summary.created })
            .toEqual({ total: 25, errors: 25, created: 0 });
        expect(result.summary.results).toHaveLength(REFUSED_ROW_SAMPLE);
        expect(result.summary.results.every((r) => r.ok === false)).toBe(true);
        expect(result.summary.results.map((r) => r.row)).toEqual(Array.from({ length: REFUSED_ROW_SAMPLE }, (_, i) => i + 1));
    });

    it('a multi-batch pull that writes every row carries no per-row results at all', async () => {
        process.env.OS_DATA_MAX_PAGE_SIZE = '3';
        const h = await harness(Array.from({ length: 10 }, (_, i) => ({ no: `G-${i}`, at: at(i), amount: i })));
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect({ total: result.summary.total, created: result.summary.created, errors: result.summary.errors })
            .toEqual({ total: 10, created: 10, errors: 0 });
        expect(result.summary.results).toEqual([]);
    });
});

describe('[S3] through the real data door: no count beside a read, and every read names its limit', () => {
    async function overRealDoor(h: Harness) {
        const door = new ObjectStackProtocolImplementation(h.ql as never) as unknown as ConnectorPullProtocol;
        h.deps.protocol.findData = (req) => door.findData(req);
        const count = vi.spyOn(h.ql, 'count');
        const find = vi.spyOn(h.ql, 'find');
        return { count, find };
    }
    const sourceReads = (find: { mock: { calls: unknown[][] } }, object: string): Array<Record<string, unknown>> =>
        find.mock.calls.filter((c: unknown[]) => c[0] === object).map((c: unknown[]) => c[1] as Record<string, unknown>);

    it('built-in path: pages read through findData run no engine.count, and each names its own limit', async () => {
        process.env.OS_DATA_MAX_PAGE_SIZE = '3';
        const h = await harness(Array.from({ length: 7 }, (_, i) => ({ no: `P-${i}`, at: at(i), amount: i })));
        const { count, find } = await overRealDoor(h);
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.summary.created).toBe(7);
        const reads = sourceReads(find, 'erp_order');
        expect(reads.length).toBeGreaterThan(3);
        expect(reads.every((q) => typeof q.limit === 'number' && q.limit <= 3)).toBe(true);
        // [ADR-0153 D2 invariant 11, D3] The one count of the run is the NULL-watermark count, never one beside a page.
        const counts = count.mock.calls.filter((c: unknown[]) => c[0] === 'erp_order');
        expect(counts).toHaveLength(1);
        expect(JSON.stringify(counts[0][1])).toContain('"$null":true');
    });

    it('floored path: a window read through findData runs no engine.count, so the remote is asked once per window', async () => {
        const rows = [{ id: 'W-1', updated_at: at(1), amount: 1 }, { id: 'W-2', updated_at: at(2), amount: 2 }];
        const remoteFinds: unknown[] = [];
        const h = await harness(
            [],
            { source: { ...SOURCE, name: 'wh_order', datasource: 'wh', external: { remoteName: 'orders', columnMap: { ORDER_NO: 'id' } } },
              mapping: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, object: 'wh_order' } } },
            (ql) => {
                ql.registerDriver({
                    name: 'wh', version: '0.0.1', supports: { transactionsUnsupported: true },
                    async connect() {}, async disconnect() {}, async syncSchema() {},
                    async find(_object: string, query: Rec = {}) {
                        remoteFinds.push(query);
                        const page = rows.map((r) => ({ ...r }));
                        return typeof query.limit === 'number' ? page.slice(0, query.limit) : page;
                    },
                } as never);
                ql.registerDatasourceDef({ name: 'wh', driver: 'com_vendor_wh', schemaMode: 'external', external: { rowCap: 4 } } as never);
            },
        );
        h.meta.datasource.set('wh', { name: 'wh', driver: 'com_vendor_wh', schemaMode: 'external', external: { rowCap: 4 } });
        const { count, find } = await overRealDoor(h);
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.source === 'datasource' && result.readPath).toBe('floored');
        expect(result.summary.created).toBe(2);
        const reads = sourceReads(find, 'wh_order');
        // The window, then [ADR-0153 D2 invariant 11, D3] the NULL-watermark count, read through the floor.
        expect(reads).toHaveLength(2);
        expect(reads.every((q) => q.limit === 4)).toBe(true);
        expect(JSON.stringify(reads[1].where)).toContain('"$null":true');
        expect(count.mock.calls.filter((c: unknown[]) => c[0] === 'wh_order')).toEqual([]);
        // One remote fetch per read: the floor was not asked to count the window a second time.
        expect(remoteFinds).toHaveLength(2);
    });
});

// ── ADR-0153 D7: the run record and the read position ──────────────────

/** A job's context in the Default Organization (single posture): the binder's shape. */
const JOB = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
const START = '2026-01-01T00:00:00.000Z';
const THREE = [
    { no: 'A-1', at: at(1000), amount: 10 },
    { no: 'A-2', at: at(2000), amount: 20 },
    { no: 'A-3', at: at(3000), amount: 30 },
];

/** Every `sys_sync_run` row, oldest first. */
async function runRows(ql: ObjectQL): Promise<Rec[]> {
    return ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'asc' }], context: SYSTEM as never });
}

/** Wrap the protocol's `findData` for the source object: `fail` may throw instead of reading. */
function onSourceReads(h: Harness, fail?: (where: string) => boolean): string[] {
    const seen: string[] = [];
    const inner = h.deps.protocol.findData.bind(h.deps.protocol);
    h.deps.protocol.findData = (async (req: Rec) => {
        if (req.object === 'erp_order') {
            const where = JSON.stringify((req.query as Rec | undefined)?.where ?? {});
            seen.push(where);
            if (fail?.(where)) throw new Error('remote reset the connection (10.0.0.7:5432, user erp_reader)');
        }
        return inner(req as never);
    }) as never;
    return seen;
}

/** The lower bounds a window read carries on `updated_at` (a high-water read is the whole source: it carries none). */
function lowerBounds(where: string): string[] {
    return [...where.matchAll(/"updated_at":\{"\$gte":"([^"]+)"\}/g)].map((m) => m[1]);
}

describe('[ADR-0153 D7] every pull leaves one sys_sync_run row, and says how it ended in one line', () => {
    it('a completed pull: what it read, its counts, the position it committed, and the run holds that position', async () => {
        const info: string[] = [];
        const h = await harness(THREE, { runs: true, logger: { debug() {}, info: (m: string) => { info.push(m); }, warn() {}, error() {} } });
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(result.source === 'datasource' && result.watermark).toEqual({ field: 'updated_at', from: START, committed: at(3000) });

        const rows = await runRows(h.ql);
        expect(rows).toHaveLength(1);
        const r = rows[0];
        expect({
            organization_id: r.organization_id, mapping: r.mapping, source_kind: r.source_kind, source: r.source,
            datasource: r.datasource, read_path: r.read_path, status: r.status, watermark_field: r.watermark_field,
            watermark_from: r.watermark_from, watermark_committed: r.watermark_committed, holds_position: Boolean(r.holds_position),
            counts: [r.read_count, r.created_count, r.updated_count, r.refused_count].map(Number), failure_reason: r.failure_reason ?? null,
        }).toEqual({
            organization_id: DEFAULT_ORGANIZATION_ID, mapping: MAPPING.name, source_kind: 'datasource', source: 'erp_order',
            datasource: 'erp', read_path: 'builtin', status: 'completed', watermark_field: 'updated_at',
            watermark_from: START, watermark_committed: at(3000), holds_position: true,
            counts: [3, 3, 0, 0], failure_reason: null,
        });
        expect(r.ended_at).toBeTruthy();
        expect(r.committed_at).toBeTruthy();

        expect(info.filter((m) => m.startsWith('[Automation] pull of mapping'))).toEqual([
            `[Automation] pull of mapping "${MAPPING.name}" completed: read 3, created 3, updated 0, refused 0; `
            + 'deletes ignored: marked 0, cleared 0; source columns judged; '
            + `read position committed at ${at(3000)} (${SYNC_RUN_OBJECT} ${String(r.id)})`,
        ]);
    });

    it('a pull refused before the mapping is read is a failed run, with the refusal\'s reason and sentence', async () => {
        const { datasourceSource: _drop, ...bare } = MAPPING;
        const warn: string[] = [];
        const h = await harness([], { mapping: bare, runs: true, logger: { debug() {}, info() {}, warn: (m: string) => { warn.push(m); }, error() {} } });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB }));
        const [r] = await runRows(h.ql);
        expect([r.status, r.failure_reason, r.failure, r.source_kind ?? null, r.watermark_committed ?? null, Boolean(r.holds_position)])
            .toEqual(['failed', 'no_connector_source', err.message, null, null, false]);
        expect(warn.filter((m) => m.startsWith('[Automation] pull of mapping'))).toHaveLength(1);
    });
});

describe('[ADR-0153 D7] the run record keeps the job run that drove the pull', () => {
    /** Each run's job run id and trigger, in the order the job runs were numbered. */
    const origins = async (ql: ObjectQL) => (await runRows(ql))
        .map((r) => [r.job_run_id ?? null, r.trigger ?? null])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    it('a pull a job drove: the job run id and the trigger, as the request carries them', async () => {
        const h = await harness(THREE, { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB, jobRunId: 'run_job_1', trigger: 'schedule' });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB, jobRunId: 'run_job_2', trigger: 'manual' });

        expect(await origins(h.ql)).toEqual([['run_job_1', 'schedule'], ['run_job_2', 'manual']]);
    });

    it('a pull refused before the mapping is read keeps them too: they are written when the run opens', async () => {
        const { datasourceSource: _drop, ...bare } = MAPPING;
        const h = await harness([], { mapping: bare, runs: true });
        await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB, jobRunId: 'run_job_3', trigger: 'manual' }));

        const [r] = await runRows(h.ql);
        expect([r.status, r.job_run_id, r.trigger]).toEqual(['failed', 'run_job_3', 'manual']);
    });

    it('a pull somebody started: who, and the run is named once nothing ahead of the first read can refuse it', async () => {
        const h = await harness(THREE, { runs: true });
        const reads = vi.spyOn(h.erp, 'find');
        const seen: Array<[string | undefined, number]> = [];
        const start = (source?: Rec) => {
            if (source) h.meta.mapping.set(MAPPING.name, { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, ...source } });
            return pullConnectorSource(h.deps, {
                mapping: MAPPING.name, context: JOB, trigger: 'manual', requestedBy: 'usr_1',
                onReading: (runId) => { seen.push([runId, reads.mock.calls.length]); },
            });
        };
        await start();
        const [r] = await runRows(h.ql);
        expect([r.requested_by, r.trigger, r.job_run_id ?? null]).toEqual(['usr_1', 'manual', null]);
        expect(seen).toEqual([[r.id, 0]]);
        expect(reads).toHaveBeenCalled();
        // A refused one names none.
        await refusalOf(start({ watermark: { field: 'nope', start: '2026-01-01' } }));
        expect(seen).toHaveLength(1);
    });

    it('a trigger with no job run id (a job service that keeps no run history) is kept alone', async () => {
        const h = await harness(THREE, { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB, trigger: 'schedule' });

        expect(await origins(h.ql)).toEqual([[null, 'schedule']]);
    });

    it('CONTROL: a direct pull, with no job context, leaves both empty', async () => {
        const h = await harness(THREE, { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });

        expect(await origins(h.ql)).toEqual([[null, null]]);
    });

    it('[N2] a trigger outside the record\'s two values, or a job run id longer than its column, is left out and the pull runs', async () => {
        const h = await harness(THREE, { runs: true });
        const result = await pullConnectorSource(h.deps, {
            mapping: MAPPING.name, context: JOB, jobRunId: 'r'.repeat(256), trigger: 'replay' as never,
        });
        expect(result.summary.created).toBe(3);
        expect(await origins(h.ql)).toEqual([[null, null]]);
    });
});

describe('[ADR-0153 D2, D7] a pull reads on from the position the last committed run stored', () => {
    it('a second run after a committed first run reads only from the committed position on', async () => {
        const h = await harness(THREE, { runs: true });
        const first = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(first.source === 'datasource' && first.watermark.committed).toBe(at(3000));

        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 11, UPDATED_AT = ? where ORDER_NO = ?', [at(4000), 'A-1']);
        await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', ['A-4', at(5000), 40, DEFAULT_ORGANIZATION_ID]);
        const reads = onSourceReads(h);
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        if (second.source !== 'datasource') throw new Error('a datasource pull answers the datasource arm');
        expect(second.watermark).toEqual({ field: 'updated_at', from: at(3000), committed: at(5000) });
        // A-2 (2000) lies below the position and is not read again; A-3 shares it, so it is.
        expect({ pulled: second.pulled, created: second.summary.created, updated: second.summary.updated })
            .toEqual({ pulled: 3, created: 1, updated: 2 });
        // Every window read is bounded below at the committed position or above it.
        const windowReads = reads.filter((w) => lowerBounds(w).length > 0);
        expect(windowReads.length).toBeGreaterThan(0);
        expect(windowReads.flatMap(lowerBounds).every((lo) => lo >= at(3000))).toBe(true);
        expect((await copies(h.ql)).find((c) => c.external_no === 'A-1')).toEqual({ external_no: 'A-1', amount: 11, updated_at: at(4000) });

        // The newer run holds the position; the older one let it go.
        expect((await runRows(h.ql)).map((r) => [r.watermark_from, r.watermark_committed, Boolean(r.holds_position)])).toEqual([
            [START, at(3000), false],
            [at(3000), at(5000), true],
        ]);
    });

    it('a run stopped mid-window commits nothing past its last finished window, and the next run reads on from there', async () => {
        // Pages of two rows: window [0 ms, 1000 ms) is read in two pages and
        // committed at 300 ms; the remote fails on the second page of window
        // [1000 ms, 2000 ms), after K-1100 and K-1200 were written.
        process.env.OS_DATA_MAX_PAGE_SIZE = '2';
        const h = await harness([
            { no: 'K-0100', at: at(100) }, { no: 'K-0200', at: at(200) }, { no: 'K-0300', at: at(300) },
            { no: 'K-1100', at: at(1100) }, { no: 'K-1200', at: at(1200) }, { no: 'K-1300', at: at(1300) },
            { no: 'K-8000', at: at(8000) },
        ], { runs: true });
        let failing = true;
        onSourceReads(h, (where) => failing && where.includes(`"$gte":"${at(1000)}"`) && where.includes('"id":{"$gt"'));
        const stopped = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }).then(() => undefined, (e) => e);
        expect(stopped).toBeInstanceOf(Error);
        expect(stopped).not.toBeInstanceOf(ConnectorPullError);

        const [r] = await runRows(h.ql);
        expect([r.status, r.failure_reason, r.watermark_committed, Boolean(r.holds_position), Number(r.read_count), Number(r.created_count)])
            .toEqual(['failed', 'failed', at(300), true, 5, 5]);
        // The driver's own text stays off the record.
        expect(String(r.failure)).not.toContain('10.0.0.7');
        expect(String(r.failure)).not.toContain('erp_reader');
        expect((await copies(h.ql)).map((c) => c.external_no)).toEqual(['K-0100', 'K-0200', 'K-0300', 'K-1100', 'K-1200']);

        failing = false;
        const next = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        if (next.source !== 'datasource') throw new Error('a datasource pull answers the datasource arm');
        expect(next.watermark.from).toBe(at(300));
        // K-0100 and K-0200 lie below the position: not read again.
        expect({ pulled: next.pulled, created: next.summary.created, updated: next.summary.updated })
            .toEqual({ pulled: 5, created: 2, updated: 3 });
        expect((await copies(h.ql)).map((c) => c.external_no))
            .toEqual(['K-0100', 'K-0200', 'K-0300', 'K-1100', 'K-1200', 'K-1300', 'K-8000']);
    });

    it('a run a stopped server left running is closed failed (interrupted) at boot, and its position stands', async () => {
        const h = await harness(THREE, { runs: true });
        const ledger = h.deps.runs!;
        const { id, organizationId } = await ledger.open({ mapping: MAPPING.name }, new Date());
        // Under `single` the engine stamps the Default Organization on a run written with none.
        expect(organizationId).toBe(DEFAULT_ORGANIZATION_ID);
        const scope = { mapping: MAPPING.name, organizationId };
        await ledger.describe(id, {
            sourceKind: 'datasource', source: 'erp_order', datasource: 'erp', readPath: 'builtin', watermarkField: 'updated_at', from: START,
            targetObject: 'order_copy',
        });
        await ledger.commit(id, scope, at(2000));
        // ...and the server stops: the row still reads running.
        const info: string[] = [];
        const logger = { debug() {}, info: (m: string) => { info.push(m); }, warn() {}, error() {} };
        expect(await closeInterruptedSyncRuns(h.ql as never, logger as never)).toBe(1);
        const [r] = await runRows(h.ql);
        expect([r.status, r.failure_reason, r.watermark_committed, Boolean(r.holds_position)]).toEqual(['failed', 'interrupted', at(2000), true]);
        expect(r.ended_at).toBeTruthy();
        expect(info).toHaveLength(1);

        const next = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(next.source === 'datasource' && next.watermark.from).toBe(at(2000));
        expect(next.pulled).toBe(2);
        // The next boot finds nothing left running.
        expect(await closeInterruptedSyncRuns(h.ql as never, logger as never)).toBe(0);
    });

    it('two runs of one mapping committing in turn: the run committed last holds the position, and the next pull starts there', async () => {
        const h = await harness(THREE, { runs: true });
        const ledger = h.deps.runs!;
        const a = await ledger.open({ mapping: MAPPING.name }, new Date());
        const b = await ledger.open({ mapping: MAPPING.name }, new Date());
        const scope = { mapping: MAPPING.name, organizationId: a.organizationId };
        const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
        for (const id of [a.id, b.id]) {
            await ledger.describe(id, { sourceKind: 'datasource', source: 'erp_order', watermarkField: 'updated_at', from: START });
        }
        await ledger.commit(a.id, scope, at(1000));
        await tick();
        await ledger.commit(b.id, scope, at(1500));
        await tick();
        // A finishes another window after B's: A is now the run committed last.
        await ledger.commit(a.id, scope, at(2000));
        const held = (await runRows(h.ql)).filter((r) => Boolean(r.holds_position)).map((r) => r.id);
        expect(held).toEqual([a.id]);
        expect((await ledger.lastCommitted(scope))?.position).toBe(at(2000));
    });

    it('full: true reads from watermark.start on every run, whatever position is stored', async () => {
        const h = await harness(THREE, { runs: true, mapping: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, full: true } } });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(second.source === 'datasource' && second.watermark.from).toBe(START);
        expect(second.pulled).toBe(3);
    });

    it('a stored position from another watermark field is not a position of this read: the run starts at watermark.start', async () => {
        const h = await harness(THREE, { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        const [r] = await runRows(h.ql);
        await h.ql.update(SYNC_RUN_OBJECT, { watermark_field: 'created_on' }, { where: { id: r.id }, context: SYSTEM as never });
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(second.source === 'datasource' && second.watermark.from).toBe(START);
        expect(second.pulled).toBe(3);
    });
});

describe('[ADR-0153 D2] a re-read stretch: a run starts below the committed position, which never moves back', () => {
    const DAY = (n: number): string => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
    const typed = (def: Rec, name: string, field: Rec): Rec => ({ ...def, fields: { ...(def.fields as Rec), [name]: { name, label: name, ...field } } });
    interface Kind {
        over: { source: Rec; target: Rec }; watermark: Rec; stretch: Rec; from: string | number;
        value: (n: number) => string | number; row: (n: number) => { no: string; at: string; amount?: number };
    }
    const no = (n: number) => `K-${String(n).padStart(2, '0')}`;
    const NUMBER = { type: 'number', scale: 0, precision: 15 };
    const KINDS: Array<[string, Kind]> = [
        ['a date-time', {
            over: { source: SOURCE, target: TARGET }, watermark: { field: 'updated_at', start: '2026-01-01' }, stretch: { rereadSeconds: 3 },
            from: at(7000), value: (n) => at(n * 1000), row: (n) => ({ no: no(n), at: at(n * 1000) }),
        }],
        ['a date, in whole days', {
            over: { source: typed(SOURCE, 'updated_at', { type: 'date' }), target: typed(TARGET, 'source_updated_at', { type: 'date' }) },
            watermark: { field: 'updated_at', start: '2026-01-01' }, stretch: { rereadSeconds: 2 * 86_400 + 600 },
            from: DAY(7), value: DAY, row: (n) => ({ no: no(n), at: DAY(n) }),
        }],
        ['a number', {
            over: { source: typed(SOURCE, 'amount', NUMBER), target: typed(TARGET, 'amount', NUMBER) },
            watermark: { field: 'amount', start: 0 }, stretch: { rereadAmount: 3 },
            from: 7, value: (n) => n, row: (n) => ({ no: no(n), at: at(n), amount: n }),
        }],
    ];
    async function onKind(kind: Kind, stretch: Rec, first: number[], more: Rec = {}) {
        const h = await harness(first.map(kind.row), {
            ...kind.over, runs: true,
            mapping: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, watermark: { ...kind.watermark, ...stretch }, ...more } },
        });
        const pull = async () => {
            const res = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
            if (res.source !== 'datasource') throw new Error('a datasource pull answers the datasource arm');
            return res;
        };
        const add = async (n: number) => {
            const r = kind.row(n);
            await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', [r.no, r.at, r.amount ?? 1, DEFAULT_ORGANIZATION_ID]);
        };
        const ids = async () => (await copies(h.ql)).map((c) => c.external_no);
        return { h, pull, add, ids };
    }

    it.each(KINDS)('%s: a row stamped below the position and visible only after the read is found by the next run', async (_name, kind) => {
        const { h, pull, add, ids } = await onKind(kind, kind.stretch, [1, 5, 10]);
        expect((await pull()).watermark.committed).toBe(kind.value(10));
        await add(8);
        const next = await pull();
        // K-10 is read again: it updates its one copy, and K-05 lies past the stretch.
        expect([next.pulled, next.summary.created, next.summary.updated]).toEqual([2, 1, 1]);
        expect(await ids()).toEqual([no(1), no(5), no(8), no(10)]);
        expect(next.watermark).toMatchObject({ from: kind.from, committed: kind.value(10) });
        // The run record says where the read began, and the position is where it was.
        const last = (await runRows(h.ql))[1]!;
        expect([last.watermark_from, last.watermark_committed]).toEqual([String(kind.from), String(kind.value(10))]);
        await pull();
        expect(await ids()).toHaveLength(4);
    });

    it.each(KINDS)('CONTROL: %s: without the setting it is missed, and no run says so', async (_name, kind) => {
        const { h, pull, add, ids } = await onKind(kind, {}, [1, 5, 10]);
        await pull();
        await add(8);
        expect((await pull()).pulled).toBe(1);
        expect(await ids()).toEqual([no(1), no(5), no(10)]);
        expect((await runRows(h.ql)).map((r) => r.status)).toEqual(['completed', 'completed']);
    });

    it('a run that wrote only rows below the position stores nothing: the run that holds it keeps it', async () => {
        const [, kind] = KINDS[0]!;
        const { h, pull, add, ids } = await onKind(kind, { rereadSeconds: 3 }, [5, 10]);
        await pull();
        await h.erp.knex.raw('delete from ERP_ORDERS where ORDER_NO = ?', [no(10)]);
        await add(8);
        const next = await pull();
        expect([next.pulled, next.watermark.committed]).toEqual([1, undefined]);
        expect(await ids()).toEqual([no(5), no(8), no(10)]);
        expect((await runRows(h.ql)).map((r) => [r.watermark_committed, Boolean(r.holds_position)])).toEqual([[at(10_000), true], [null, false]]);
        expect((await pull()).watermark.from).toBe(at(7000));
    });

    it('never below watermark.start', async () => {
        const { pull } = await onKind(KINDS[2]![1], { rereadAmount: 1_000_000 }, [1, 10]);
        await pull();
        expect((await pull()).watermark.from).toBe(0);
    });

    it.each([
        ['both keys', KINDS[2]![1], { rereadSeconds: 5, rereadAmount: 5 }, {}, /states both rereadSeconds and rereadAmount/],
        ['seconds on a number', KINDS[2]![1], { rereadSeconds: 5 }, {}, /source field 'amount', of type 'number'\. Write rereadAmount/],
        ['an amount on a date', KINDS[1]![1], { rereadAmount: 5 }, {}, /source field 'updated_at', of type 'date'\. Write rereadSeconds/],
        ['a stretch beside full: true', KINDS[0]![1], { rereadSeconds: 5 }, { full: true }, /moves nothing beside full: true/],
        ['a value no parse saw', KINDS[0]![1], { rereadSeconds: 0 }, {}, /is 0, and it is a positive whole number/],
    ])('%s refuses the run reread_unhonourable (400) before the source is read', async (_name, kind, stretch, more, sentence) => {
        const { h } = await onKind(kind, stretch, [1], more);
        const reads = onSourceReads(h);
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'reread_unhonourable']);
        expect(err.message).toMatch(sentence);
        expect(reads).toEqual([]);
    });
});

/**
 * [ADR-0153 D7, contract review S1] A mapping is addressed by `(package, name)`
 * (ADR-0150 D3), so the read position is kept per holder package, name and
 * organization, and a stored position is used only by a run that writes the
 * same target. The package cases resolve through the real
 * `mappingNameResolver` over the harness engine's own registry, as a job's
 * pull does when its job names the package that declares it.
 */
describe('[ADR-0153 D7] the read position belongs to one mapping (its package and name) and one target', () => {
    const ALPHA = 'com.acme.alpha';
    const BETA = 'com.acme.beta';
    const CALLER = 'com.acme.caller';
    const TARGET_B = { ...TARGET, name: 'order_copy_b', label: 'Order B (synced)' };
    const SOURCE_B = { ...SOURCE, name: 'erp_order_b', label: 'ERP order B' };

    /** Each package installs its own mapping of one name; the pull resolves by the caller's package. */
    function packaged(h: Harness, byPackage: Record<string, Rec>, deps: Record<string, string[]> = {}): void {
        const registry = h.ql.registry as any;
        for (const id of new Set([...Object.keys(byPackage), ...Object.keys(deps)])) {
            const needs = deps[id] ?? [];
            registry.installPackage({
                id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop(),
                ...(needs.length > 0 ? { dependencies: Object.fromEntries(needs.map((d) => [d, '^1.0.0'])) } : {}),
            }, 'code');
        }
        // A copy each: the registry stamps the item it holds.
        for (const [id, mapping] of Object.entries(byPackage)) registry.registerItem('mapping', { ...mapping }, 'name', id);
        h.deps.mappingByPackage = mappingNameResolver({ getService: <T>() => ({ registry }) as T });
    }
    const pullAs = (h: Harness, callerPackageId: string) =>
        pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM, callerPackageId });
    const fromOf = (r: Awaited<ReturnType<typeof pullConnectorSource>>) => (r.source === 'datasource' ? r.watermark.from : undefined);

    it('two packages\' mappings of one name in one organization keep two positions, each held by its own run', async () => {
        const h = await harness(THREE, { runs: true, objects: [SOURCE_B] });
        packaged(h, {
            [ALPHA]: MAPPING,
            [BETA]: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, object: 'erp_order_b' } },
        });
        expect(fromOf(await pullAs(h, ALPHA))).toBe(START);
        expect(fromOf(await pullAs(h, BETA))).toBe(START);
        // Beta's run committed last; Alpha's next run still starts at Alpha's own position.
        expect(fromOf(await pullAs(h, ALPHA))).toBe(at(3000));
        expect(fromOf(await pullAs(h, BETA))).toBe(at(3000));
        const held = (await runRows(h.ql)).filter((r) => Boolean(r.holds_position)).map((r) => r.mapping_package).sort();
        expect(held).toEqual([ALPHA, BETA]);
    });

    it('a caller reading another package\'s mapping records the holder, not itself, and shares the holder\'s position', async () => {
        const h = await harness(THREE, { runs: true });
        packaged(h, { [BETA]: MAPPING }, { [CALLER]: [BETA] });
        await pullAs(h, BETA);
        const viaCaller = await pullAs(h, CALLER);
        expect(fromOf(viaCaller)).toBe(at(3000));
        const rows = await runRows(h.ql);
        expect(rows.map((r) => r.mapping_package)).toEqual([BETA, BETA]);
        // [D4] The rows too name the holder, never the caller.
        const sources = (await h.ql.find('order_copy', { context: SYSTEM as never })).map((r: Rec) => `${r._sync_source} of ${r._sync_source_package}`);
        expect([...new Set(sources)]).toEqual([`${MAPPING.name} of ${BETA}`]);
    });

    it('a full pull of a package\'s mapping marks that package\'s rows only, not another package\'s of the same name', async () => {
        const h = await harness(THREE, { runs: true });
        const full = { ...MAPPING, datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, full: true } };
        packaged(h, { [ALPHA]: full, [BETA]: full });
        await pullAs(h, BETA);
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        const alpha = await pullAs(h, ALPHA);
        expect(alpha.deletes).toMatchObject({ note: 'judged', marked: 0 });
        // Alpha has read A-1 and A-3 since, so only A-2 is still Beta's.
        const beta = await pullAs(h, BETA);
        expect(beta.deletes).toMatchObject({ note: 'judged', marked: 1 });
        const [gone] = await h.ql.find('order_copy', { where: { external_no: 'A-2' }, context: SYSTEM as never });
        expect([gone!._sync_source, gone!._sync_source_package, gone!._sync_deleted_at != null]).toEqual([MAPPING.name, BETA, true]);
    });

    it('two packages\' mappings of one name read one source into two targets: the second target receives the whole history', async () => {
        const h = await harness(THREE, { runs: true, objects: [TARGET_B] });
        packaged(h, { [ALPHA]: MAPPING, [BETA]: { ...MAPPING, targetObject: 'order_copy_b' } });
        await pullAs(h, ALPHA);
        const second = await pullAs(h, BETA);
        expect(fromOf(second)).toBe(START);
        expect(second.pulled).toBe(3);
        const copiedB = await h.ql.find('order_copy_b', { context: SYSTEM as never });
        expect(copiedB).toHaveLength(3);
    });

    it('a mapping whose targetObject was changed starts its new target from watermark.start', async () => {
        const h = await harness(THREE, { runs: true, objects: [TARGET_B] });
        const first = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(first.source === 'datasource' && first.watermark.committed).toBe(at(3000));
        h.meta.mapping.set(MAPPING.name, { ...MAPPING, targetObject: 'order_copy_b' });
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(fromOf(second)).toBe(START);
        expect(second.pulled).toBe(3);
        expect(await h.ql.find('order_copy_b', { context: SYSTEM as never })).toHaveLength(3);
        expect((await runRows(h.ql)).map((r) => r.target_object)).toEqual(['order_copy', 'order_copy_b']);
    });

    it('a pull naming no package records the package the protocol served the mapping from, never a stored-row marker', async () => {
        for (const [served, recorded] of [['com.acme.gamma', 'com.acme.gamma'], ['sys_metadata', null], ['__runtime__', null]] as const) {
            const h = await harness(THREE, { runs: true });
            const read = h.deps.protocol.getMetaItem.bind(h.deps.protocol);
            h.deps.protocol.getMetaItem = (async (request: { type: string; name: string }) => {
                const answer = await read(request) as Rec | undefined;
                return request.type === 'mapping' && answer ? { ...answer, packageId: served } : answer;
            }) as never;
            await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
            const [r] = await runRows(h.ql);
            expect(r.mapping_package ?? null, served).toBe(recorded);
        }
    });
});

it('[ADR-0153 D2] every batch is written under the target\'s lease, and none without it', async () => {
    process.env.OS_DATA_MAX_PAGE_SIZE = '2';
    const h = await harness(THREE, { runs: true });
    h.deps.leases = testLeases();
    const write = vi.spyOn(h.deps.leases, 'write');
    const { summary } = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
    expect(summary.created).toBe(THREE.length);
    expect(write.mock.calls.length).toBeGreaterThan(1);
    expect(new Set(write.mock.calls.map(([, object]) => object))).toEqual(new Set([MAPPING.targetObject]));

    const busy = await harness(THREE, { runs: true });
    busy.deps.leases = testLeases();
    vi.spyOn(busy.deps.leases, 'write').mockRejectedValue(new SyncWriteBusyError('key'));
    const err = await refusalOf(pullConnectorSource(busy.deps, { mapping: MAPPING.name, context: SYSTEM }));
    expect([err.code, err.status, err.reason]).toEqual(['SERVICE_UNAVAILABLE', 503, 'sync_lease_unavailable']);
    expect(await copies(busy.ql)).toEqual([]);
});

describe('[ADR-0153 D7] a run record that cannot be written stops the pull (run_record_unavailable)', () => {
    it('the run cannot be opened: refused 503 before anything is read', async () => {
        const h = await harness(THREE, { runs: true });
        const reads = onSourceReads(h);
        h.deps.runs!.open = async () => { throw new Error('SQLITE_ERROR: no such table: sys_sync_run'); };
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['SERVICE_UNAVAILABLE', 503, 'run_record_unavailable']);
        expect(err.message).not.toContain('SQLITE_ERROR');
        expect(reads).toEqual([]);
        expect(await copies(h.ql)).toEqual([]);
    });

    it('the position cannot be stored at a window\'s end: refused 503, the windows before stay written and committed', async () => {
        process.env.OS_DATA_MAX_PAGE_SIZE = '2';
        const h = await harness([
            { no: 'K-0100', at: at(100) }, { no: 'K-1100', at: at(1100) }, { no: 'K-8000', at: at(8000) },
        ], { runs: true });
        const ledger = h.deps.runs!;
        const commit = ledger.commit.bind(ledger);
        let commits = 0;
        ledger.commit = async (...args) => {
            commits++;
            if (commits === 2) throw new Error('SQLITE_BUSY: database is locked');
            return commit(...args);
        };
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['SERVICE_UNAVAILABLE', 503, 'run_record_unavailable']);
        expect(err.message).not.toContain('SQLITE_BUSY');
        const [r] = await runRows(h.ql);
        expect([r.status, r.failure_reason, r.watermark_committed]).toEqual(['failed', 'run_record_unavailable', at(100)]);
    });
});

/** `LifecycleEngineLike` over the harness's managed SQLite driver, as the sys_session sweep test builds it. */
function sweepEngine(driver: SqlDriver, objects: LifecycleObjectLike[]): LifecycleEngineLike {
    return {
        registry: { getAllObjects: () => objects },
        getDriverForObject: () => driver,
        async find(object: string, options: any) {
            const query: DriverQuery = { where: options?.where, limit: options?.limit };
            return driver.find(object, query);
        },
        async delete(object: string, options: any) {
            const dispatch = assertEngineDeleteDispatch(options);
            if (dispatch.kind === 'by-id') {
                const id = typeof dispatch.id === 'bigint' ? dispatch.id.toString() : dispatch.id;
                return (await driver.delete(object, id)) ? 1 : 0;
            }
            return driver.deleteMany(object, { where: options?.where } as DriverQuery);
        },
    };
}

describe('[ADR-0153 D2] a refused row the position has passed stays listed (./refused-rows.integration.test.ts)', () => {
    /** An amount over 100 is refused. */
    const CAPPED = { ...TARGET, fields: { ...TARGET.fields, amount: { ...TARGET.fields.amount, max: 100 } } };
    const openRows = async (h: Harness) =>
        (await runRows(h.ql)).filter((r) => r.open_refused_rows != null).map((r) => [Boolean(r.holds_position), ((r.open_refused_rows as Rec).rows as Rec[]).map((o) => o.key)]);

    it('the next run stays degraded until the row is written', async () => {
        const h = await harness([{ no: 'A-1', at: at(1000), amount: 999 }, { no: 'A-2', at: at(9000) }], { runs: true, target: CAPPED });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect([second.pulled, second.summary.errors, second.openRefused]).toEqual([1, 0, { rows: 1, atLeast: false }]);
        expect(await openRows(h)).toEqual([[true, ['A-1']]]);

        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 5, UPDATED_AT = ? where ORDER_NO = ?', [at(10_000), 'A-1']);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect((await runRows(h.ql)).map((r) => r.status)).toEqual(['degraded', 'degraded', 'completed']);
        expect(await openRows(h)).toEqual([]);
    });

    it('a full run that no longer refuses the row clears it, though the source deleted the row', async () => {
        const h = await harness([{ no: 'A-1', at: at(1000), amount: 999 }, { no: 'A-2', at: at(9000) }], { runs: true, target: CAPPED });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw('delete from ERP_ORDERS where ORDER_NO = ?', ['A-1']);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        h.meta.mapping.set(MAPPING.name, { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, full: true } });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect((await runRows(h.ql)).map((r) => r.status)).toEqual(['degraded', 'degraded', 'completed']);
        expect(await openRows(h)).toEqual([]);
    });

    it('a server that stops after a window committed keeps the row that window refused, and the sweep keeps it too', async () => {
        const h = await harness([
            { no: 'A-1', at: at(100), amount: 999 }, { no: 'A-2', at: at(300) }, { no: 'A-3', at: at(8000) },
        ], { runs: true, target: CAPPED });
        // The stop: nothing after the first commit reaches the record, the close included.
        const ledger = h.deps.runs!;
        const commit = ledger.commit.bind(ledger);
        const close = ledger.close.bind(ledger);
        ledger.commit = async (...args) => { await commit(...args); throw new Error('stopped'); };
        ledger.close = async () => {};
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }).catch(() => {});
        ledger.commit = commit;
        ledger.close = close;
        await closeInterruptedSyncRuns(h.ql as never, { debug() {}, info() {}, warn() {}, error() {} } as never);
        expect((await runRows(h.ql)).map((r) => [r.status, r.failure_reason, r.watermark_committed])).toEqual([['failed', 'interrupted', at(300)]]);
        await sweepSyncRuns(h, 31);
        expect(await openRows(h)).toEqual([[true, ['A-1']]]);

        const next = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect([next.summary.errors, next.openRefused]).toEqual([0, { rows: 1, atLeast: false }]);
    });
});

/** One sweep of the run record, `days` from now. */
async function sweepSyncRuns(h: Harness, days: number): Promise<void> {
    const object: LifecycleObjectLike = {
        name: SysSyncRun.name,
        lifecycle: (SysSyncRun as any).lifecycle,
        fields: SysSyncRun.fields as any,
    };
    const silent = { info() {}, warn() {}, debug() {}, error() {} };
    const service = new LifecycleService({
        getEngine: () => sweepEngine(h.main, [object]),
        logger: silent,
        now: () => Date.now() + days * 86_400_000,
        initialDelayMs: 1,
        sweepIntervalMs: 10,
    } as any);
    await service.sweep();
}

describe('[ADR-0153 D7] retention never removes the run that holds a mapping\'s read position', () => {
    it('one sweep past the window: the superseded run goes, the position holder and a running run stay', async () => {
        const h = await harness(THREE, { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', ['A-4', at(5000), 40, DEFAULT_ORGANIZATION_ID]);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.deps.runs!.open({ mapping: MAPPING.name }, new Date());
        expect((await runRows(h.ql)).map((r) => [r.status, Boolean(r.holds_position)])).toEqual([
            ['completed', false], ['completed', true], ['running', false],
        ]);

        await sweepSyncRuns(h, 31);
        expect((await runRows(h.ql)).map((r) => [r.status, r.watermark_committed ?? null, Boolean(r.holds_position)])).toEqual([
            ['completed', at(5000), true], ['running', null, false],
        ]);
    });
});

describe('[ADR-0153 D4] every row a datasource pull writes carries its provenance', () => {
    /** Every copy's provenance columns, by key. */
    async function provenance(ql: ObjectQL): Promise<Rec[]> {
        const rows = await ql.find('order_copy', { orderBy: [{ field: 'external_no', order: 'asc' }], context: SYSTEM as never });
        return rows.map((r: Rec) => ({
            external_no: r.external_no,
            _sync_source: r._sync_source,
            _sync_source_package: r._sync_source_package,
            _sync_external_id: r._sync_external_id,
            _sync_run_id: r._sync_run_id,
            _sync_deleted_at: r._sync_deleted_at ?? null,
            pulledAt: typeof r._sync_pulled_at === 'string' || r._sync_pulled_at instanceof Date,
        }));
    }

    it('stamps the mapping, the source key, the write time and the sys_sync_run row; D3\'s mark stays empty', async () => {
        const h = await harness(THREE.slice(0, 2), { runs: true });
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(result.summary.errors, JSON.stringify(result.summary.results)).toBe(0);
        const [run] = await runRows(h.ql);
        expect(await provenance(h.ql)).toEqual([
            { external_no: 'A-1', _sync_source: MAPPING.name, _sync_source_package: '_env', _sync_external_id: 'A-1', _sync_run_id: run!.id, _sync_deleted_at: null, pulledAt: true },
            { external_no: 'A-2', _sync_source: MAPPING.name, _sync_source_package: '_env', _sync_external_id: 'A-2', _sync_run_id: run!.id, _sync_deleted_at: null, pulledAt: true },
        ]);
    });

    it('a second run restamps the run on the rows it updates', async () => {
        const h = await harness(THREE.slice(0, 1), { runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 11, UPDATED_AT = ? where ORDER_NO = ?', [at(5000), 'A-1']);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        const runs = await runRows(h.ql);
        expect(runs).toHaveLength(2);
        expect((await provenance(h.ql))[0]!._sync_run_id).toBe(runs[1]!.id);
    });

    it('with no ledger the run column is not written (so empty on a row the pull created), and the other stamps still land', async () => {
        const h = await harness(THREE.slice(0, 1));
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(await provenance(h.ql)).toEqual([
            { external_no: 'A-1', _sync_source: MAPPING.name, _sync_source_package: '_env', _sync_external_id: 'A-1', _sync_run_id: null, _sync_deleted_at: null, pulledAt: true },
        ]);
    });

    it('a key of several fields is stamped as a JSON array of their values in upsertKey order', async () => {
        const h = await harness(THREE.slice(0, 1), { mapping: { ...MAPPING, upsertKey: ['amount', 'external_no'] } });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect((await provenance(h.ql))[0]!._sync_external_id).toBe('["10","A-1"]');
    });

    it('a mapping that writes a _sync_ column itself is refused mapping_target_refused (400) and nothing is written', async () => {
        const h = await harness(THREE.slice(0, 1), {
            mapping: { ...MAPPING, fieldMapping: [...MAPPING.fieldMapping, { source: 'updated_at', target: '_sync_deleted_at' }] },
        });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'mapping_target_refused']);
        expect(err.message).toContain('_sync_deleted_at');
        expect(await copies(h.ql)).toEqual([]);
    });

    it('a synced target that withholds every injected column (systemFields: false) is still written, unstamped', async () => {
        const h = await harness(THREE.slice(0, 1), {
            target: { ...TARGET, systemFields: false },
        });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        const rows = await h.ql.find('order_copy', { context: SYSTEM as never });
        expect(rows).toHaveLength(1);
        expect(Object.keys(rows[0] as Rec).filter((k) => k.startsWith('_sync_'))).toEqual([]);
    });
});

describe('[ADR-0153 D3] delete marking on a datasource source', () => {
    /** A full pull under `deletePolicy` absent (reads as 'mark'). */
    const FULL = { ...MAPPING, datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, full: true } };

    /** Each copy's key and whether it carries the mark, by key. */
    async function marks(ql: ObjectQL): Promise<Record<string, boolean>> {
        const rows = await ql.find('order_copy', { orderBy: [{ field: 'external_no', order: 'asc' }], context: SYSTEM as never });
        return Object.fromEntries(rows.map((r: Rec) => [String(r.external_no), r._sync_deleted_at !== null && r._sync_deleted_at !== undefined]));
    }
    async function lastRun(ql: ObjectQL): Promise<Rec> {
        const rows = await runRows(ql);
        return rows[rows.length - 1]!;
    }

    it('a complete full pull marks the row the source no longer has, and a later pull that reads it again clears it', async () => {
        const h = await harness(THREE, { mapping: FULL, runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });

        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(second.source === 'datasource' && second.deletes).toEqual({ note: 'judged', marked: 1, cleared: 0, skippedNullWatermark: 0 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': true, 'A-3': false });
        const run = await lastRun(h.ql);
        expect({ deletes: run.deletes, marked: Number(run.marked_deleted_count), nulls: Number(run.skipped_null_watermark) })
            .toEqual({ deletes: 'judged', marked: 1, nulls: 0 });

        await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', ['A-2', at(2000), 20, DEFAULT_ORGANIZATION_ID]);
        const third = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(third.source === 'datasource' && third.deletes).toMatchObject({ note: 'judged', marked: 0, cleared: 1 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
    });

    const COLUMN_THAT_NEVER_CHANGES: Array<[string, Parameters<typeof harness>[1] & { mapping: Rec }, [string, string][]]> = [
        ['the source\'s own integer key', {
            keyColumn: 'integer',
            source: { ...SOURCE, fields: { ...SOURCE.fields, id: { name: 'id', label: 'No', type: 'number', scale: 0, precision: 9 } } },
            target: { ...TARGET, fields: { ...TARGET.fields, source_id: { name: 'source_id', label: 'Id (source)', type: 'number', scale: 0 } } },
            mapping: {
                ...FULL,
                fieldMapping: [...MAPPING.fieldMapping.slice(0, 2), { source: 'id', target: 'source_id' }],
                datasourceSource: { ...FULL.datasourceSource, watermark: { field: 'id', start: 0 } },
            },
        }, [['1', ''], ['2', ''], ['3', ''], ['0', '']]],
        ['a creation date', {
            source: { ...SOURCE, fields: { ...SOURCE.fields, updated_at: { name: 'updated_at', label: 'Created on', type: 'date' } } },
            target: { ...TARGET, fields: { ...TARGET.fields, source_updated_at: { name: 'source_updated_at', label: 'Created on (source)', type: 'date' } } },
            mapping: FULL,
        }, [['1', '2026-01-02'], ['2', '2026-01-02'], ['3', '2026-01-04'], ['0', '2026-01-01']]],
    ];
    it.each(COLUMN_THAT_NEVER_CHANGES)('a table with no change-time column, windows cut on %s: every full pull finds the changed, new and gone rows', async (_name, over, [one, two, three, added]) => {
        const h = await harness([one, two, three].map(([no, on]) => ({ no: no!, at: on || null, amount: 1 })), { ...over, runs: true });
        const pull = () => pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect((await pull()).summary.created).toBe(3);

        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 99 where ORDER_NO = 3');
        await h.erp.knex.raw('delete from ERP_ORDERS where ORDER_NO = 2');
        await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?)', [added![0], added![1] || null, 7, DEFAULT_ORGANIZATION_ID]);
        const second = await pull();
        expect(second.source === 'datasource' && second.deletes).toMatchObject({ note: 'judged', marked: 1 });
        expect((await copies(h.ql)).map((r) => [r.external_no, r.amount])).toEqual([['0', 7], ['1', 1], ['2', 1], ['3', 99]]);
        expect(await marks(h.ql)).toEqual({ 0: false, 1: false, 2: true, 3: false });

        // Read while it is empty: every row reads as gone, until a run reads them again.
        const kept = await h.erp.knex.raw('select * from ERP_ORDERS');
        await h.erp.knex.raw('delete from ERP_ORDERS');
        await pull();
        expect(await marks(h.ql)).toEqual({ 0: true, 1: true, 2: true, 3: true });
        await h.erp.knex('ERP_ORDERS').insert(kept);
        await pull();
        expect(await marks(h.ql)).toEqual({ 0: false, 1: false, 2: true, 3: false });
    });

    it('floored path: a full read the floor answered under the cap marks the gone row; a NULL count over the cap is recorded as the cap plus one', async () => {
        /** A plugin driver that applies the window's bounds and the NULL predicate, and stops at the limit it is sent. */
        const matches = (row: Rec, where: unknown): boolean => {
            if (!where || typeof where !== 'object') return true;
            return Object.entries(where as Rec).every(([key, cond]) => {
                if (key === '$and') return (cond as unknown[]).every((c) => matches(row, c));
                const v = row[key];
                if (cond === null || typeof cond !== 'object') return v === cond;
                const c = cond as Rec;
                if ('$null' in c) return (v === null || v === undefined) === c.$null;
                if ('$ne' in c) return v !== c.$ne;
                if ('$gte' in c && !(v !== null && v !== undefined && String(v) >= String(c.$gte))) return false;
                if ('$lt' in c && !(v !== null && v !== undefined && String(v) < String(c.$lt))) return false;
                return true;
            });
        };
        let rows: Rec[] = [
            { id: 'W-1', updated_at: at(1), amount: 1 },
            { id: 'W-2', updated_at: at(2), amount: 2 },
            { id: 'W-3', updated_at: at(3), amount: 3 },
        ];
        const WH_DEF = { name: 'wh', driver: 'com_vendor_wh', schemaMode: 'external', external: { rowCap: 4 } };
        const h = await harness(
            [],
            {
                source: { ...SOURCE, name: 'wh_order', datasource: 'wh', external: { remoteName: 'orders', columnMap: { ORDER_NO: 'id' } } },
                mapping: { ...FULL, datasourceSource: { ...FULL.datasourceSource, object: 'wh_order' } },
            },
            (ql) => {
                ql.registerDriver({
                    name: 'wh', version: '0.0.1', supports: { transactionsUnsupported: true },
                    async connect() {}, async disconnect() {}, async syncSchema() {},
                    async find(_object: string, query: Rec = {}) {
                        const hit = rows.filter((r) => matches(r, query.where));
                        const page = typeof query.limit === 'number' ? hit.slice(0, query.limit) : hit;
                        return page.map((r) => ({ ...r }));
                    },
                } as never);
                ql.registerDatasourceDef(WH_DEF as never);
            },
        );
        h.meta.datasource.set('wh', WH_DEF);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        rows = rows.filter((r) => r.id !== 'W-2');
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(second.source === 'datasource' && second.readPath).toBe('floored');
        expect(second.source === 'datasource' && second.deletes).toEqual({ note: 'judged', marked: 1, cleared: 0, skippedNullWatermark: 0 });
        expect(await marks(h.ql)).toEqual({ 'W-1': false, 'W-2': true, 'W-3': false });

        rows = [...rows, ...Array.from({ length: 6 }, (_, i) => ({ id: `N-${i}`, updated_at: null, amount: i }))];
        const third = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(third.source === 'datasource' && third.deletes).toMatchObject({ note: 'unjudged, null watermark', skippedNullWatermark: 5 });
    });

    it('the mark judges only rows the read could have read: a copied watermark below a raised start is left as it was', async () => {
        const h = await harness(THREE, { mapping: FULL });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO in ('A-1', 'A-3')");
        h.meta.mapping.set(MAPPING.name, { ...FULL, datasourceSource: { ...FULL.datasourceSource, watermark: { field: 'updated_at', start: at(2500) } } });
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.source === 'datasource' && result.deletes.marked).toBe(1);
        // A-1 (gone, below the start) and A-2 (still there, below the start) are outside the read; A-3 is inside it and gone.
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': true });
    });

    it('a source row with a NULL watermark makes the run mark nothing, and is counted on the run record', async () => {
        const h = await harness([...THREE, { no: 'N-1', at: null }], { mapping: FULL, runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(result.source === 'datasource' && result.deletes).toEqual({ note: 'unjudged, null watermark', marked: 0, cleared: 0, skippedNullWatermark: 1 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
        const run = await lastRun(h.ql);
        expect({ deletes: run.deletes, nulls: Number(run.skipped_null_watermark) }).toEqual({ deletes: 'unjudged, null watermark', nulls: 1 });
    });

    it('the NULL-watermark count carries the organization predicate: another organization\'s NULL row does not stop the mark', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const walled = { ...SOURCE, fields: { ...SOURCE.fields, organization_id: { name: 'organization_id', label: 'Organization', type: 'text' } } };
        const h = await harness([...THREE, { no: 'B-9', at: null, org: 'org_other' }], { mapping: FULL, source: walled });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(result.source === 'datasource' && result.deletes).toMatchObject({ note: 'judged', marked: 1, skippedNullWatermark: 0 });
    });

    it('a row the runner refused was read, so it is not marked; a row the source deleted beside it is', async () => {
        const h = await harness(THREE, { mapping: FULL });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw("update ERP_ORDERS set AMOUNT = 'not-a-number', UPDATED_AT = ? where ORDER_NO = 'A-1'", [at(4000)]);
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-3'");
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.summary.errors).toBe(1);
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': true });
    });

    it('[review M1] a read row with a blank match key names no target row, so the run marks nothing by absence (unjudged, rows refused)', async () => {
        // upsertKey on a copied column the source can leave empty: the row is read, refused, and stamped with no key.
        const byAmount = { ...FULL, upsertKey: ['amount'] };
        const h = await harness(THREE, { mapping: byAmount, runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        await h.erp.knex.raw("update ERP_ORDERS set AMOUNT = NULL where ORDER_NO = 'A-1'");
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-3'");
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(result.summary.errors).toBe(1);
        expect(result.source === 'datasource' && result.deletes).toEqual({ note: 'unjudged, rows refused', marked: 0, cleared: 0, skippedNullWatermark: 0 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
        const run = await lastRun(h.ql);
        expect({ deletes: run.deletes, marked: Number(run.marked_deleted_count) }).toEqual({ deletes: 'unjudged, rows refused', marked: 0 });
    });

    it('a pull refused part-way marks nothing by absence', async () => {
        const h = await harness(THREE, { mapping: FULL });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        // The open-above window is read after the high-water read; stop the run there.
        onSourceReads(h, (where) => where.includes('"$gte"') && !where.includes('"$lt"'));
        const stopped = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }).then(() => false, () => true);
        expect(stopped).toBe(true);
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-3': false, 'A-2': false });
    });

    it('rows another mapping, or another package\'s mapping of the same name, wrote into the target are not this mapping\'s to mark', async () => {
        const h = await harness(THREE, { mapping: FULL });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.ql.insert('order_copy', { external_no: 'X-1', _sync_source: 'other_mapping', _sync_source_package: '_env', _sync_external_id: 'X-1', _sync_pulled_at: START },
            { context: markSyncPullWrite(SYSTEM) as never });
        await h.ql.insert('order_copy', { external_no: 'X-2', _sync_source: MAPPING.name, _sync_source_package: 'com.acme.b', _sync_external_id: 'X-2', _sync_pulled_at: START },
            { context: markSyncPullWrite(SYSTEM) as never });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': true, 'A-3': false, 'X-1': false, 'X-2': false });
    });

    it('deletePolicy ignore leaves every row as it is', async () => {
        const h = await harness(THREE, { mapping: { ...FULL, datasourceSource: { ...FULL.datasourceSource, deletePolicy: 'ignore' } } });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-2'");
        const result = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
        expect(result.source === 'datasource' && result.deletes).toMatchObject({ note: 'ignored', marked: 0 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
    });

    it.each([
        ['by absence', undefined],
        ['by deletedField', 'amount'],
    ])('a mark that fails part-way (%s) leaves the count of the rows it marked on the failed run', async (_how, deletedField) => {
        const mapping = { ...FULL, datasourceSource: { ...FULL.datasourceSource, ...(deletedField ? { deletedField } : {}) } };
        // One watermark for all, so the source answers them in one batch.
        const h = await harness(THREE.map((r) => ({ ...r, at: at(1000), amount: 0 })), { mapping, runs: true });
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        // Every row is to be marked: gone from the source, or sent with a truthy value.
        await h.erp.knex.raw(deletedField ? 'update ERP_ORDERS set AMOUNT = 5' : "delete from ERP_ORDERS where ORDER_NO <> 'A-1'");
        const update = h.deps.protocol.updateData;
        let marked = 0;
        h.deps.protocol.updateData = async (args) => {
            if ((args.data as Rec)._sync_deleted_at != null && ++marked === 2) throw new Error('the store went away');
            return update(args);
        };
        await expect(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB })).rejects.toThrow('the store went away');
        expect(Object.values(await marks(h.ql)).filter(Boolean)).toHaveLength(1);
        const run = await lastRun(h.ql);
        expect({ status: run.status, read: Number(run.read_count), marked: Number(run.marked_deleted_count) })
            .toEqual({ status: 'failed', read: deletedField ? 3 : 1, marked: 1 });
    });

    it('an incremental source reads deletedField: a truthy value marks the row, a falsy one clears it', async () => {
        const source = {
            ...SOURCE,
            external: { ...SOURCE.external, columnMap: { ...SOURCE.external.columnMap, GONE: 'gone' } },
            fields: { ...SOURCE.fields, gone: { name: 'gone', label: 'Gone', type: 'boolean' } },
        };
        const incremental = { ...MAPPING, datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, deletedField: 'gone' } };
        const h = await harness([], { source, mapping: incremental, runs: true });
        await h.erp.knex.raw('alter table ERP_ORDERS add column GONE integer');
        for (const r of THREE) await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?, 0)', [r.no, r.at, r.amount, DEFAULT_ORGANIZATION_ID]);
        await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });

        await h.erp.knex.raw("update ERP_ORDERS set GONE = 1, UPDATED_AT = ? where ORDER_NO = 'A-2'", [at(5000)]);
        const second = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(second.source === 'datasource' && second.deletes).toMatchObject({ note: 'by deletedField', marked: 1 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': true, 'A-3': false });
        expect((await lastRun(h.ql)).deletes).toBe('by deletedField');

        await h.erp.knex.raw("update ERP_ORDERS set GONE = 0, UPDATED_AT = ? where ORDER_NO = 'A-2'", [at(6000)]);
        const third = await pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        expect(third.source === 'datasource' && third.deletes).toMatchObject({ marked: 0, cleared: 1 });
        expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
    });

    describe('the source loses the column deletedField names', () => {
        const FLAGGED = {
            ...SOURCE,
            external: { ...SOURCE.external, columnMap: { ...SOURCE.external.columnMap, GONE: 'gone' } },
            fields: { ...SOURCE.fields, gone: { name: 'gone', label: 'Gone', type: 'boolean' } },
        };
        const flagged = (over: Rec = {}) => ({
            ...MAPPING, datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' }, deletedField: 'gone', ...over },
        });
        const pull = (h: Harness) => pullConnectorSource(h.deps, { mapping: MAPPING.name, context: JOB });
        /** Three rows copied, A-1 marked by its flag. */
        async function marked(over: Rec = {}, extra: Parameters<typeof harness>[1] = {}): Promise<Harness> {
            const h = await harness([], { source: FLAGGED, mapping: flagged(over), runs: true, ...extra });
            await h.erp.knex.raw('alter table ERP_ORDERS add column GONE integer');
            for (const r of THREE) {
                await h.erp.knex.raw('insert into ERP_ORDERS values (?, ?, ?, ?, ?)', [r.no, r.at, r.amount, DEFAULT_ORGANIZATION_ID, r.no === 'A-1' ? 1 : 0]);
            }
            await pull(h);
            return h;
        }
        const MARKED = { 'A-1': true, 'A-2': false, 'A-3': false };
        const dropColumn = async (h: Harness) => {
            await h.erp.knex.raw('alter table ERP_ORDERS drop column GONE');
            await h.erp.knex.raw('update ERP_ORDERS set UPDATED_AT = ?, AMOUNT = 77', [at(9000)]);
        };

        it.each([['incremental', {}], ['full', { full: true }]])('%s: refused source_column_missing before any write, and every mark stays', async (_kind, over) => {
            const h = await marked(over);
            expect(await marks(h.ql)).toEqual(MARKED);
            const before = await copies(h.ql);
            await dropColumn(h);
            const err = await refusalOf(pull(h));
            expect([err.code, err.status, err.reason]).toEqual(['INTEGRATION_ERROR', 502, 'source_column_missing']);
            for (const words of ["'GONE'", "'gone' (the deletedField)", 'live again', "deletePolicy: 'ignore'"]) expect(err.message).toContain(words);
            expect(err.message).not.toContain('fieldMapping entry');
            expect(await marks(h.ql)).toEqual(MARKED);
            expect(await copies(h.ql)).toEqual(before);

            await h.erp.knex.raw('alter table ERP_ORDERS add column GONE integer');
            await h.erp.knex.raw("update ERP_ORDERS set GONE = case ORDER_NO when 'A-2' then 1 else 0 end");
            await pull(h);
            expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': true, 'A-3': false });
        });

        it('a mapped column gone with it: one refusal names both, each with its remedy', async () => {
            const h = await marked();
            await dropColumn(h);
            await h.erp.knex.raw('alter table ERP_ORDERS drop column AMOUNT');
            const err = await refusalOf(pull(h));
            for (const words of ["'AMOUNT'", "'GONE'", 'remove its fieldMapping entry', 'name another deletedField']) expect(err.message).toContain(words);
        });

        it('a deleted-at column that is NULL on every row is there: the marks it no longer backs are cleared', async () => {
            const h = await marked();
            await h.erp.knex.raw('update ERP_ORDERS set GONE = null, UPDATED_AT = ?', [at(9000)]);
            const result = await pull(h);
            expect(result.source === 'datasource' && result.deletes).toMatchObject({ note: 'by deletedField', cleared: 1 });
            expect(await marks(h.ql)).toEqual({ 'A-1': false, 'A-2': false, 'A-3': false });
        });

        it('CONTROL: under deletePolicy ignore nothing is read from it, so its loss refuses nothing', async () => {
            const h = await marked({ deletePolicy: 'ignore' });
            await dropColumn(h);
            expect((await pull(h)).summary.updated).toBe(3);
        });

        it('nothing can say whether the column is there: the pull goes on as before, and the run and one warning say so', async () => {
            const warns: string[] = [];
            const h = await marked({}, { logger: { debug() {}, info() {}, error() {}, warn: (m: string) => { warns.push(m); } } });
            await dropColumn(h);
            // Every read that asks about the column fails for a reason of its own.
            const findData = h.deps.protocol.findData.bind(h.deps.protocol);
            h.deps.protocol.findData = async (req) => {
                if (req.object === 'erp_order' && JSON.stringify(req.query?.where ?? {}).includes('gone')) throw new Error('connection reset');
                return findData(req);
            };
            const result = await pull(h);
            expect(result.source === 'datasource' && [result.deletes, result.drift])
                .toEqual([{ note: 'unjudged, deletedField not seen', marked: 0, cleared: 1, skippedNullWatermark: 0 }, 'unjudged, columns not readable']);
            const run = await lastRun(h.ql);
            expect([run.status, run.deletes, run.marked_deleted_count, run.cleared_deleted_count]).toEqual(['completed', 'unjudged, deletedField not seen', 0, 1]);
            expect(warns).toHaveLength(1);
            for (const words of ["'gone' (the deletedField)", 'reads as live again']) expect(warns[0]).toContain(words);
        });

        it('marks an earlier version cleared: a full pull with the column back sets them again, an incremental one only for rows it reads', async () => {
            const h = await marked();
            await h.ql.update('order_copy', { _sync_deleted_at: null }, { where: { external_no: 'A-1' }, multi: true, context: markSyncPullWrite(SYSTEM) as never });
            await pull(h);
            expect((await marks(h.ql))['A-1']).toBe(false);
            h.meta.mapping.set(MAPPING.name, flagged({ full: true }));
            await pull(h);
            expect(await marks(h.ql)).toEqual(MARKED);
        });
    });

    it('an incremental source under mark with no deletedField is refused delete_policy_unhonourable (400) before anything is read', async () => {
        const incremental = { ...MAPPING, datasourceSource: { object: 'erp_order', watermark: { field: 'updated_at', start: '2026-01-01' } } };
        const h = await harness(THREE, { mapping: incremental });
        const reads = onSourceReads(h);
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'delete_policy_unhonourable']);
        expect(err.message).toContain('deletedField');
        expect(reads).toEqual([]);
        expect(await copies(h.ql)).toEqual([]);
    });

    it('[review N4] a stored deletePolicy outside mark / ignore is refused delete_policy_unhonourable (400), not read as mark', async () => {
        const h = await harness(THREE, { mapping: { ...FULL, datasourceSource: { ...FULL.datasourceSource, deletePolicy: 'purge' } } });
        const reads = onSourceReads(h);
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'delete_policy_unhonourable']);
        expect(reads).toEqual([]);
        expect(await copies(h.ql)).toEqual([]);
    });

    it('a deletedField that is not a field of the source object is refused source_binding_invalid (400)', async () => {
        const h = await harness(THREE, { mapping: { ...FULL, datasourceSource: { ...FULL.datasourceSource, deletedField: 'gone' } } });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'source_binding_invalid']);
        expect(await copies(h.ql)).toEqual([]);
    });

    it('a synced target that withholds the provenance columns is refused mapping_target_refused (400) under mark', async () => {
        const h = await harness(THREE, { mapping: FULL, target: { ...TARGET, systemFields: false } });
        const err = await refusalOf(pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM }));
        expect([err.code, err.status, err.reason]).toEqual(['VALIDATION_ERROR', 400, 'mapping_target_refused']);
        expect(err.message).toContain('systemFields: false');
        expect(await copies(h.ql)).toEqual([]);
    });
});

describe('[ADR-0153 D6] drift: a mapped column the source no longer has refuses the pull', () => {
    const runRow = async (h: Harness): Promise<Rec> => {
        const rows = await h.ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'desc' }], context: SYSTEM as never });
        return rows[0] as Rec;
    };
    const pull = (h: Harness) => pullConnectorSource(h.deps, { mapping: MAPPING.name, context: SYSTEM });
    const MARKING = { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, full: true, deletePolicy: 'mark' } };
    /** An introspection that lists `tables`, each with its columns. */
    const listed = (tables: Record<string, string[]>) => async () => ({
        dialect: 'wh', introspectedAt: at(0),
        tables: Object.fromEntries(Object.entries(tables).map(([name, columns]) => [name, { name, columns: columns.map((column) => ({ name: column })) }])),
    });
    /** Two rows copied once, with a recording logger and the introspection the automation plugin hands over. */
    async function copied(over: Parameters<typeof harness>[1] = {}, amounts: Array<number | null> = [10, 20]) {
        const warns: string[] = [];
        const h = await harness(amounts.map((amount, i) => ({ no: `A-${i + 1}`, at: at((i + 1) * 1000), amount: amount as number })), {
            mapping: MARKING, runs: true, logger: { debug() {}, info() {}, error() {}, warn: (m: string) => { warns.push(m); } }, ...over,
        });
        if (amounts.includes(null)) await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = null');
        const introspect = vi.fn((datasource: string) => h.ql.introspectDatasource(datasource));
        h.deps.introspect = introspect as never;
        return { h, warns, introspect };
    }

    it('a dropped column: refused by name before any write, no position moved and no row marked; restored, the next pull heals', async () => {
        const { h, introspect } = await copied();
        await pull(h);
        const [before, position] = [await copies(h.ql), (await runRow(h)).watermark_committed];
        expect((await runRow(h)).drift).toBe('judged');
        await h.erp.knex.raw('alter table ERP_ORDERS drop column AMOUNT');
        await h.erp.knex.raw("delete from ERP_ORDERS where ORDER_NO = 'A-1'");
        await h.erp.knex.raw('update ERP_ORDERS set UPDATED_AT = ?', [at(9000)]);

        const err = await refusalOf(pull(h));
        expect([err.code, err.status, err.reason]).toEqual(['INTEGRATION_ERROR', 502, 'source_column_missing']);
        for (const name of ["'ERP_ORDERS'", "'erp'", "'AMOUNT'", "'amount'", "'erp_order'"]) expect(err.message).toContain(name);
        expect(introspect).toHaveBeenCalledTimes(1);
        expect(await copies(h.ql)).toEqual(before);
        const marked = await h.ql.find('order_copy', { where: { _sync_deleted_at: { $null: false } }, context: SYSTEM as never });
        expect(marked).toEqual([]);
        const failed = await runRow(h);
        expect([failed.status, failed.failure_reason, failed.drift ?? null, failed.watermark_committed ?? null, failed.read_count])
            .toEqual(['failed', 'source_column_missing', null, null, 0]);
        expect(position).toBe(at(2000));

        await h.erp.knex.raw('alter table ERP_ORDERS add column AMOUNT integer');
        await h.erp.knex.raw('update ERP_ORDERS set AMOUNT = 99');
        await pull(h);
        expect((await copies(h.ql)).find((r) => r.external_no === 'A-2')).toMatchObject({ amount: 99, updated_at: at(9000) });
        expect((await runRow(h)).drift).toBe('judged');
    });

    it('a column empty on every row is there: one more read says so, and nothing is introspected', async () => {
        const { h, introspect, warns } = await copied({}, [null, null]);
        const result = await pull(h);
        expect([result.drift, result.summary.created]).toEqual(['judged', 2]);
        expect(introspect).not.toHaveBeenCalled();
        expect(warns).toEqual([]);
    });

    it('a view is read as a table is: its empty column is there, and one it dropped refuses', async () => {
        const { h } = await copied({}, [null, null]);
        await h.erp.knex.raw('alter table ERP_ORDERS rename to BASE');
        await h.erp.knex.raw('create view ERP_ORDERS as select * from BASE');
        expect((await pull(h)).drift).toBe('judged');
        await h.erp.knex.raw('drop view ERP_ORDERS');
        await h.erp.knex.raw('create view ERP_ORDERS as select ORDER_NO, UPDATED_AT, ORG from BASE');
        expect((await refusalOf(pull(h))).reason).toBe('source_column_missing');
    });

    it('a dropped watermark column fails the first read: refused by name', async () => {
        const { h } = await copied();
        await h.erp.knex.raw('alter table ERP_ORDERS drop column UPDATED_AT');
        const err = await refusalOf(pull(h));
        expect(err.reason).toBe('source_column_missing');
        expect(err.message).toContain("'UPDATED_AT'");
    });

    it('a dropped key column refuses by name too', async () => {
        const { h } = await copied();
        await h.erp.knex.raw('create table T2 as select UPDATED_AT, AMOUNT, ORG from ERP_ORDERS');
        await h.erp.knex.raw('drop table ERP_ORDERS');
        await h.erp.knex.raw('alter table T2 rename to ERP_ORDERS');
        const err = await refusalOf(pull(h));
        expect(err.reason).toBe('source_column_missing');
        expect(err.message).toContain("'ORDER_NO'");
    });

    it('CONTROL: a table that is gone is not a missing column: the read\'s own failure passes through', async () => {
        const { h } = await copied();
        await h.erp.knex.raw('drop table ERP_ORDERS');
        const err = await pull(h).then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(ConnectorPullError);
    });

    it('an introspection that fails does not stop the refusal the read proved', async () => {
        const { h } = await copied();
        await h.erp.knex.raw('alter table ERP_ORDERS drop column AMOUNT');
        h.deps.introspect = (async () => { throw new Error('relation "erp_orders" does not exist'); }) as never;
        expect((await refusalOf(pull(h))).reason).toBe('source_column_missing');
        delete h.deps.introspect;
        expect((await refusalOf(pull(h))).reason).toBe('source_column_missing');
    });

    it('a table of the same name in another schema does not stop the refusal', async () => {
        const source = { ...SOURCE, external: { ...SOURCE.external, remoteSchema: 'sales' } };
        const { h } = await copied({ source });
        await h.erp.knex.raw('alter table ERP_ORDERS drop column AMOUNT');
        const listing = (tables: Record<string, string[]>) => listed(tables) as never;
        h.deps.introspect = listing({ 'hr.ERP_ORDERS': ['ORDER_NO', 'UPDATED_AT', 'AMOUNT'], 'sales.ERP_ORDERS': ['ORDER_NO', 'UPDATED_AT'] });
        const err = await refusalOf(pull(h));
        expect([err.reason, err.message.includes("'sales.ERP_ORDERS'")]).toEqual(['source_column_missing', true]);
        // Listed without a schema, the table may be any schema's: the read's own proof stands.
        h.deps.introspect = listing({ ERP_ORDERS: ['ORDER_NO', 'UPDATED_AT', 'AMOUNT'] });
        expect((await refusalOf(pull(h))).reason).toBe('source_column_missing');
        expect(await copies(h.ql)).toEqual([]);
    });

    it('INVALID_FILTER with another cause names no column: when the introspection lists it, or when the same read fails without the predicate', async () => {
        const { h, warns } = await copied({}, [null, null]);
        const findData = h.deps.protocol.findData.bind(h.deps.protocol);
        const invalid = () => Object.assign(new Error('refused'), { code: 'INVALID_FILTER' });
        const isProbe = (q: unknown) => JSON.stringify(q).includes('"amount":{"$null":true}');
        h.deps.protocol.findData = (async (req: { query?: Rec }) => {
            if (isProbe(req.query?.where)) throw invalid();
            return findData(req as never);
        }) as never;
        const listed = await pull(h);
        expect([listed.drift, listed.summary.created]).toEqual(['unjudged, columns not readable', 2]);
        expect((await runRow(h)).drift).toBe('unjudged, columns not readable');
        expect(warns).toHaveLength(1);
        expect(warns[0]).toContain("'amount'");

        delete h.deps.introspect;
        h.deps.protocol.findData = (async (req: { query?: Rec }) => {
            if ((req.query as { limit?: number })?.limit === 1 && JSON.stringify(req.query?.where).includes('"id"')) throw invalid();
            return findData(req as never);
        }) as never;
        expect((await pull(h)).drift).toBe('unjudged, columns not readable');
    });

    it('a mapped formula or undeclared field has no column to ask about: unjudged, never called missing', async () => {
        const source = { ...SOURCE, fields: { ...SOURCE.fields, twice: { name: 'twice', type: 'formula', expression: 'record.amount * 2', returnType: 'number' } } };
        const mapping = { ...MARKING, fieldMapping: [MAPPING.fieldMapping[0], MAPPING.fieldMapping[2], { source: 'twice', target: 'amount' }] };
        const { h, warns } = await copied({ source, mapping }, [null, null]);
        expect((await pull(h)).drift).toBe('unjudged, columns not readable');
        expect(warns).toHaveLength(1);
        h.meta.mapping.set(MAPPING.name, { ...mapping, fieldMapping: [...mapping.fieldMapping.slice(0, 2), { source: 'AMOUNT', target: 'amount' }] });
        expect((await pull(h)).drift).toBe('unjudged, columns not readable');
    });

    it('join and split read every source they name, constant none', async () => {
        const target = { ...TARGET, fields: { ...TARGET.fields, note: { name: 'note', type: 'text' } } };
        const mapping = { ...MARKING, fieldMapping: [...MAPPING.fieldMapping,
            { source: ['id', 'gone'], target: 'note', transform: 'join' }] };
        const { h } = await copied({ target, mapping });
        const err = await refusalOf(pull(h));
        expect([err.reason, err.message.includes("'gone'")]).toEqual(['source_column_missing', true]);
        h.meta.mapping.set(MAPPING.name, { ...mapping, fieldMapping: [...MAPPING.fieldMapping,
            { source: 'gone', target: 'note', transform: 'constant', params: { value: 'x' } }] });
        expect((await pull(h)).drift).toBe('judged');
    });

    it('a pull that reads no row judges nothing and says so', async () => {
        const { h } = await copied({ mapping: MAPPING });
        await h.erp.knex.raw('delete from ERP_ORDERS');
        await h.erp.knex.raw('alter table ERP_ORDERS drop column AMOUNT');
        expect((await pull(h)).drift).toBe('unjudged, no rows read');
    });

    describe('through a plugin driver, whose read proves nothing: its introspection is asked, once', () => {
        const WH = { ...SOURCE, name: 'wh_order', datasource: 'wh', external: { remoteName: 'orders', columnMap: { ORDER_NO: 'id', AMT: 'amount' } } };
        const DEF = { name: 'wh', driver: 'com_vendor_wh', schemaMode: 'external', external: { rowCap: 10 } };
        async function warehouse(columns: string[] | Record<string, string[]> | undefined, binding: Rec = {}) {
            const warns: string[] = [];
            const rows = [{ id: 'W-1', updated_at: at(1) }, { id: 'W-2', updated_at: at(2) }];
            const h = await harness([], {
                source: { ...WH, external: { ...WH.external, ...binding } }, runs: true, logger: { debug() {}, info() {}, error() {}, warn: (m: string) => { warns.push(m); } },
                mapping: { ...MAPPING, datasourceSource: { ...MAPPING.datasourceSource, object: 'wh_order' } },
            }, (ql) => {
                ql.registerDriver({
                    name: 'wh', version: '0.0.1', supports: { transactionsUnsupported: true },
                    async connect() {}, async disconnect() {}, async syncSchema() {},
                    async find() { return rows.map((r) => ({ ...r })); },
                } as never);
                ql.registerDatasourceDef(DEF as never);
            });
            h.meta.datasource.set('wh', DEF);
            const introspect = vi.fn(async () => {
                if (!columns) throw new Error('does not support introspectSchema()');
                return listed(Array.isArray(columns) ? { orders: columns } : columns)();
            });
            h.deps.introspect = introspect as never;
            return { h, warns, introspect };
        }

        it.each([
            ['the column is listed', ['ORDER_NO', 'updated_at', 'AMT'], 'judged', 0],
            ['the driver cannot introspect', undefined, 'unjudged, columns not readable', 1],
        ])('%s: the pull writes', async (_name, columns, drift, said) => {
            const { h, warns, introspect } = await warehouse(columns);
            const result = await pull(h);
            expect([result.drift, result.summary.created, warns.length]).toEqual([drift, 2, said]);
            expect(introspect).toHaveBeenCalledTimes(1);
        });

        it('the column is not listed: refused, naming the one that differs only by letter case', async () => {
            const { h } = await warehouse(['ORDER_NO', 'updated_at', 'amt']);
            const err = await refusalOf(pull(h));
            expect(err.reason).toBe('source_column_missing');
            expect(err.message).toContain("'AMT'");
            expect(err.message).toContain("'amt', which differs only by letter case");
            expect(await copies(h.ql)).toEqual([]);
        });

        const WITH = ['ORDER_NO', 'updated_at', 'AMT'];
        const WITHOUT = ['ORDER_NO', 'updated_at'];
        const SALES = { remoteSchema: 'sales' };
        it.each<[string, Rec, Record<string, string[]>, string]>([
            ['the bound schema has the column, another table does not', SALES, { orders: WITHOUT, 'sales.orders': WITH }, 'judged'],
            ['the bound schema lacks it, another table does not', SALES, { orders: WITH, 'sales.orders': WITHOUT }, 'source_column_missing'],
            ['a dotted remoteName, only another schema listed', { remoteName: 'sales.orders' }, { 'hr.orders': WITHOUT }, 'unjudged, columns not readable'],
            ['a schema bound, the table listed without one', SALES, { orders: WITHOUT }, 'unjudged, columns not readable'],
            ['no schema bound, one table fits', {}, { 'sales.orders': WITHOUT, 'sales.other': WITH }, 'source_column_missing'],
            ['no schema bound, two tables fit', {}, { 'hr.orders': WITHOUT, 'sales.orders': WITHOUT }, 'unjudged, columns not readable'],
            ['no schema bound, the table listed by that very name', {}, { orders: WITH, 'sales.orders': WITHOUT }, 'judged'],
        ])('only the source\'s own table answers — %s', async (_name, binding, tables, answer) => {
            const { h } = await warehouse(tables, binding);
            const outcome = await pull(h).then((r) => r.drift, (e: ConnectorPullError) => e.reason);
            expect([outcome, (await copies(h.ql)).length]).toEqual([answer, answer === 'source_column_missing' ? 0 : 2]);
        });
    });
});
