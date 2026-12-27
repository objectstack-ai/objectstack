// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] The purge of one mapping's rows (`./sync-purge.ts`), on a real
 * engine over SQLite: the rows, the run records and the referencing records
 * are all stored, and the pull that follows a purge is the shipped one. Every
 * refusal asserts `code` + `status` + `reason`, and that nothing was removed
 * and the read position kept.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MappingSchema } from '@objectstack/spec/data';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { NO_SOURCE_MAPPING, ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT, closeInterruptedSyncRuns } from './sync-run-ledger.js';
import { PURGE_BATCH, SyncPurger, type SyncPurgeDeps } from './sync-purge.js';
import { InterruptedSyncRuns } from './interrupted-sync-runs.js';
import { SysSyncRun } from './sys-sync-run.object.js';
import { testLeases } from './sync-lease.testkit.js';

type Rec = Record<string, unknown>;

const SYSTEM = { isSystem: true } as never;
const ORG = DEFAULT_ORGANIZATION_ID;
const OTHER_ORG = 'org_other';
const PKG = 'com.example.erp';
const NAME = 'orders_pull';
const TARGET = 'order_copy';

const target = (over: Rec = {}): Rec => ({
    name: TARGET, label: 'Order', managedBy: 'synced',
    fields: { external_no: { name: 'external_no', label: 'No', type: 'text' } },
    ...over,
});
/** A record of the customer's own that points at a synced row. */
const note = (deleteBehavior: string): Rec => ({
    name: 'crm_note', label: 'Note',
    fields: {
        title: { name: 'title', label: 'Title', type: 'text' },
        order: { name: 'order', label: 'Order', type: 'lookup', reference: TARGET, deleteBehavior },
    },
});

let driver: SqlDriver | undefined;
afterEach(async () => {
    await driver?.disconnect();
    driver = undefined;
    delete process.env.OS_TENANCY_POSTURE;
});

async function harness(objects: Rec[] = [], over: { target?: Rec; deps?: Partial<SyncPurgeDeps> } = {}) {
    const ql = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const main = driver;
    ql.registerDriver(main, true);
    await ql.init();
    for (const object of [over.target ?? target(), ...objects, SysSyncRun]) ql.registry.registerObject(object as never);
    await ql.syncSchemas();
    await installDefaultOrganization(ql as never);
    const errors: string[] = [];
    const logger = { debug() {}, info() {}, warn() {}, error: (message: string) => { errors.push(message); } };
    const leases = testLeases();
    const purger = new SyncPurger(() => ({ engine: ql, logger: logger as never, mappingByPackage: () => undefined, leases, ...over.deps }));
    const ledger = new ObjectStoreSyncRunLedger(ql as never);
    let n = 0;
    return {
        ql, main, purger, ledger, errors, leases,
        /** Rows at rest, as a pull left them. */
        async rows(holder: string | null, nos: string[], more: Rec = {}) {
            for (const no of nos) {
                await main.create(TARGET, {
                    id: `r_${String(n++).padStart(6, '0')}`, external_no: no, organization_id: ORG,
                    _sync_source: NAME, _sync_source_package: holder, _sync_external_id: no, ...more,
                });
            }
        },
        /** A pull of `scope` that committed a position and ended; its run id. */
        async committed(mappingPackage: string | undefined, organizationId = ORG, targetObject = TARGET, mapping = NAME) {
            const scope = { mapping, organizationId, ...(mappingPackage ? { mappingPackage } : {}) };
            const { id } = await ledger.open(scope, new Date());
            await ledger.describe(id, { sourceKind: 'datasource', source: 'erp_order', targetObject, ...(mappingPackage ? { mappingPackage } : {}) });
            await ledger.commit(id, scope, '2026-01-01T00:00:00.000Z');
            await ledger.close(id, { status: 'completed', counts: { read: 0, created: 0, updated: 0, refused: 0 } });
            return { id, scope };
        },
        async nos() {
            const rows = await ql.find(TARGET, { context: SYSTEM, orderBy: [{ field: 'external_no', order: 'asc' }] }) as Rec[];
            return rows.map((row) => row.external_no);
        },
        async run(id: string) {
            return (await ql.find(SYNC_RUN_OBJECT, { where: { id }, context: SYSTEM }) as Rec[])[0];
        },
        /** Wait for the purge's background work. */
        async ended(id: string) {
            for (let i = 0; i < 400; i++) {
                const row = await this.run(id);
                if (row.status !== 'running') return row;
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
            throw new Error(`purge ${id} did not end`);
        },
    };
}

type Harness = Awaited<ReturnType<typeof harness>>;
const request = (over: Rec = {}) => ({ object: TARGET, mapping: NAME, package: PKG, organizationId: ORG, userId: 'usr_admin', ...over });

/** The refusal, with proof that it removed nothing. */
async function refused(h: Harness, over: Rec = {}) {
    const before = await h.nos();
    const error = await h.purger.start(request(over)).then(() => undefined, (e) => e);
    expect(error, 'the purge must be refused').toBeDefined();
    expect(await h.nos()).toEqual(before);
    return error as { code: string; status: number; reason: string; message: string; details?: { references: unknown[] } };
}

describe('sync purge: whose rows', () => {
    it('removes the mapping\'s rows for good, drops its position, and records who asked', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1', 'A-2']);
        await h.rows('com.other', ['B-1']);
        const { scope } = await h.committed(PKG);
        const started = await h.purger.start(request());
        expect(started).toMatchObject({ object: TARGET, mapping: NAME, package: PKG, rows: 2, left: 0, jobs: [] });
        expect(await h.ended(started.runId)).toMatchObject({
            status: 'completed', operation: 'purge', mapping: NAME, mapping_package: PKG, target_object: TARGET,
            organization_id: ORG, requested_by: 'usr_admin', purged_count: 2, left_count: 0, failure: null,
        });
        expect(await h.nos()).toEqual(['B-1']);
        expect(await h.ledger.lastCommitted(scope)).toBeUndefined();
    });

    it('works for a mapping whose package is no longer installed', async () => {
        // Nothing in this composition declares the package or the mapping: only the rows and the runs name them.
        const h = await harness();
        await h.rows('com.gone.pkg', ['A-1'], { _sync_source: 'old_pull' });
        expect(h.ql.registry.listItems('mapping')).toEqual([]);
        const started = await h.purger.start(request({ mapping: 'old_pull', package: 'com.gone.pkg' }));
        expect((await h.ended(started.runId)).purged_count).toBe(1);
        expect(await h.nos()).toEqual([]);
    });

    // The engine walls a tenant's system delete itself under a walled posture; the purge's own predicate holds under every one.
    it.each(['single', 'isolated'])('never touches another organization\'s rows or position (%s)', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        await h.rows(PKG, ['O-1'], { organization_id: OTHER_ORG });
        const other = await h.committed(PKG, OTHER_ORG);
        const started = await h.purger.start(request());
        expect(started.rows).toBe(1);
        await h.ended(started.runId);
        const left = await h.main.find(TARGET, {} as never) as Rec[];
        expect(left.map((row) => row.external_no)).toEqual(['O-1']);
        expect(await h.ledger.lastCommitted(other.scope)).toBeDefined();
    });

    // The object declares its own organization column and still carries the injected `organization_id`.
    it.each(['single', 'isolated'])('goes by the organization column the object declares, not by `organization_id` (%s)', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        const base = target();
        const workspace = { name: 'workspace_id', label: 'Workspace', type: 'lookup', reference: 'sys_organization' };
        const h = await harness([], { target: {
            ...base, tenancy: { enabled: true, tenantField: 'workspace_id' }, fields: { ...(base.fields as Rec), workspace_id: workspace },
        } });
        expect('organization_id' in (h.ql.registry.getObject(TARGET) as { fields: Rec }).fields).toBe(true);
        const unstamped = { _sync_source: null, _sync_source_package: null };
        const mine = { workspace_id: ORG, organization_id: null };
        const theirs = { workspace_id: OTHER_ORG, organization_id: ORG };
        await h.rows(PKG, ['MINE'], mine);
        await h.rows(null, ['MINE-NO-SOURCE'], { ...mine, ...unstamped });
        await h.rows(PKG, ['THEIRS'], theirs);
        await h.rows(null, ['THEIRS-NO-SOURCE'], { ...theirs, ...unstamped });
        const left = async () => (await h.main.find(TARGET, {} as never) as Rec[]).map((row) => row.external_no).sort();
        const started = await h.purger.start(request());
        expect(started).toMatchObject({ rows: 1, withoutSource: 1 });
        expect(await h.ended(started.runId)).toMatchObject({ status: 'completed', purged_count: 1, organization_id: ORG });
        expect(await left()).toEqual(['MINE-NO-SOURCE', 'THEIRS', 'THEIRS-NO-SOURCE']);
        const second = await h.purger.start(request(WITHOUT_SOURCE));
        expect(second.rows).toBe(1);
        expect((await h.ended(second.runId)).purged_count).toBe(1);
        expect(await left()).toEqual(['THEIRS', 'THEIRS-NO-SOURCE']);
    });

    it('refuses with no organization', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        expect(await refused(h, { organizationId: undefined })).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, reason: 'organization_missing' });
    });

    it.each(['single', 'isolated'])('refuses an object with no organization column, in every form (%s)', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        const h = await harness([], { target: target({ tenancy: { enabled: false } }) });
        const { fields } = h.ql.registry.getObject(TARGET) as { fields: Rec };
        expect(['_sync_source' in fields, 'organization_id' in fields]).toEqual([true, false]);
        await h.main.create(TARGET, { id: 'r_1', external_no: 'A-1', _sync_source: NAME, _sync_source_package: PKG, _sync_external_id: 'A-1' });
        await h.main.create(TARGET, { id: 'r_2', external_no: 'A-2' });
        for (const form of [{}, { package: undefined, withoutPackage: true }, WITHOUT_SOURCE]) {
            const error = await refused(h, form);
            expect(error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' });
            expect(error.message).toContain('has no organization column');
        }
        expect(await h.ql.find(SYNC_RUN_OBJECT, { context: SYSTEM })).toEqual([]);
    });

    it('refuses an object bound to a table of an external system', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        const object = h.ql.registry.getObject(TARGET) as Rec;
        const read = vi.spyOn(h.ql.registry, 'getObject').mockReturnValue({ ...object, external: { remoteName: 'orders' } } as never);
        const error = await h.purger.start(request()).catch((e) => e);
        read.mockRestore();
        expect(error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' });
        expect(error.message).toContain('external system');
        expect(await h.nos()).toEqual(['A-1']);
    });

    it('takes an old row a run record attributes to the mapping, and counts and leaves the rest', async () => {
        const h = await harness();
        const mine = await h.committed(PKG);
        const theirs = await h.committed('com.other');
        await h.rows(null, ['A-1'], { _sync_run_id: mine.id });
        await h.rows(null, ['B-1'], { _sync_run_id: theirs.id });
        await h.rows(null, ['X-1'], { _sync_run_id: null });
        const started = await h.purger.start(request());
        expect(started).toMatchObject({ rows: 1, left: 2 });
        expect(await h.ended(started.runId)).toMatchObject({ purged_count: 1, left_count: 2 });
        expect(await h.nos()).toEqual(['B-1', 'X-1']);
    });

    it('withoutPackage removes every row of the name with no package', async () => {
        const h = await harness();
        await h.rows(null, ['A-1', 'X-1']);
        await h.rows(PKG, ['Q-1']);
        const started = await h.purger.start(request({ package: undefined, withoutPackage: true }));
        expect(started).toMatchObject({ mapping: NAME, package: null, rows: 2, left: 0 });
        expect(await h.ended(started.runId)).toMatchObject({ status: 'completed', operation: 'purge_without_package', purged_count: 2 });
        expect(await h.nos()).toEqual(['Q-1']);
    });

    it.each([
        [{ package: undefined }, 'neither'],
        [{ withoutPackage: true }, 'both'],
        [{ package: '' }, 'an empty package'],
        [{ mapping: '' }, 'no mapping'],
        [{ withoutSource: true }, 'a mapping beside `withoutSource`'],
        [{ mapping: undefined, package: undefined }, 'neither a mapping nor `withoutSource`'],
    ])('refuses %o (%s)', async (over: Rec, _what: string) => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        expect(await refused(h, over)).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, reason: 'source_malformed' });
    });

    it('refuses an object that is unknown, or not synced', async () => {
        const h = await harness([note('set_null')]);
        expect(await refused(h, { object: 'nope' })).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        expect(await refused(h, { object: 'crm_note' })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' });
    });
});

const WITHOUT_SOURCE = { mapping: undefined, package: undefined, withoutSource: true };

describe('sync purge: the rows with no source', () => {
    const unstamped = { _sync_source: null, _sync_source_package: null };

    it('is the only way to delete an organization that holds one', async () => {
        const h = await harness();
        await h.main.create('sys_organization', { id: OTHER_ORG, name: 'Leaving' });
        await h.rows(PKG, ['A-1'], { organization_id: OTHER_ORG });
        await h.rows(null, ['X-1'], { organization_id: OTHER_ORG, ...unstamped });
        const deleteOrganization = () => h.ql.delete('sys_organization', { where: { id: OTHER_ORG }, context: SYSTEM })
            .then(() => undefined, (e: { code: string; status: number; message: string; dependents: unknown }) => e);
        const purge = async (over: Rec) => h.ended((await h.purger.start(request({ organizationId: OTHER_ORG, ...over }))).runId);
        // Neither form that names a mapping reaches the row.
        await purge({});
        await purge({ package: undefined, withoutPackage: true });
        const refusal = await deleteOrganization();
        expect(refusal).toMatchObject({ code: 'DELETE_RESTRICTED', status: 409, dependents: [{ object: TARGET, count: 1 }] });
        expect(refusal?.message).toContain('a purge of the rows with no source removes them');
        expect((await purge(WITHOUT_SOURCE)).purged_count).toBe(1);
        expect(await deleteOrganization()).toBeUndefined();
        expect(await h.main.findOne('sys_organization', { where: { id: OTHER_ORG } } as never)).toBeNull();
    });

    it('removes them, a script\'s row too, and never a row with a source or of another organization', async () => {
        const h = await harness();
        await h.rows(null, ['X-1'], unstamped);
        // What a declared action's script writes: a system-context create that stamps nothing.
        await h.ql.insert(TARGET, { external_no: 'S-1' }, { context: { isSystem: true, tenantId: ORG } as never });
        await h.rows(PKG, ['A-1']);
        await h.rows(null, ['B-1']);
        await h.rows(null, ['O-1'], { organization_id: OTHER_ORG, ...unstamped });
        const started = await h.purger.start(request(WITHOUT_SOURCE));
        expect(started).toMatchObject({ mapping: null, package: null, rows: 2, left: 0, withoutSource: 0 });
        expect(await h.ended(started.runId)).toMatchObject({
            status: 'completed', operation: 'purge_without_source', mapping: NO_SOURCE_MAPPING, mapping_package: null,
            target_object: TARGET, organization_id: ORG, purged_count: 2, left_count: null, holds_position: false,
        });
        expect((await h.main.find(TARGET, {} as never) as Rec[]).map((row) => row.external_no).sort()).toEqual(['A-1', 'B-1', 'O-1']);
    });

    it('the other two answers count them', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        await h.rows(null, ['X-1', 'X-2'], unstamped);
        await h.rows(null, ['O-1'], { organization_id: OTHER_ORG, ...unstamped });
        for (const over of [{}, { package: undefined, withoutPackage: true }]) {
            const started = await h.purger.start(request(over));
            expect(started).toMatchObject({ left: 0, withoutSource: 2 });
            await h.ended(started.runId);
        }
        expect(await h.nos()).toEqual(['O-1', 'X-1', 'X-2']);
    });

    it('its run row is no mapping\'s: no mapping may be called what it carries', () => {
        const named = (name: string) => MappingSchema.shape.name.safeParse(name).success;
        expect(named(NAME)).toBe(true);
        expect(named(NO_SOURCE_MAPPING)).toBe(false);
    });

    it('is refused while a pull of any mapping into the object is open, or of one that has not said its target', async () => {
        const h = await harness();
        await h.rows(null, ['X-1'], unstamped);
        const { id } = await h.ledger.open({ mapping: 'invoices_pull', organizationId: ORG }, new Date());
        const running = { code: 'RESOURCE_CONFLICT', status: 409, reason: 'pull_running' };
        expect(await refused(h, WITHOUT_SOURCE)).toMatchObject(running);
        await h.ledger.describe(id, { sourceKind: 'datasource', targetObject: TARGET, mappingPackage: 'com.other' });
        const error = await refused(h, WITHOUT_SOURCE);
        expect(error).toMatchObject(running);
        expect(error.message).toContain(`A pull of mapping "invoices_pull" is running (sys_sync_run ${id})`);
        await h.ledger.describe(id, { sourceKind: 'datasource', targetObject: 'invoice_copy', mappingPackage: 'com.other' });
        await h.ended((await h.purger.start(request(WITHOUT_SOURCE))).runId);
        expect(await h.nos()).toEqual([]);
    });

    it('open, it refuses every pull into the object and every other purge of it, and open purges refuse it', async () => {
        const h = await harness();
        await h.rows(null, ['X-1'], unstamped);
        await h.rows(PKG, ['A-1']);
        let release!: () => void;
        let held = new Promise<void>((resolve) => { release = resolve; });
        h.ql.registerHook('beforeDelete', async (ctx) => { if (ctx.object === TARGET) await held; });
        const running = { code: 'RESOURCE_CONFLICT', status: 409, reason: 'purge_running' };
        const started = await h.purger.start(request(WITHOUT_SOURCE));
        for (const mapping of [NAME, 'invoices_pull']) {
            expect(await h.ledger.runningPurge({ mapping, mappingPackage: PKG, organizationId: ORG }, TARGET)).toBe(started.runId);
        }
        expect(await h.ledger.runningPurge({ mapping: NAME, mappingPackage: PKG, organizationId: ORG }, 'invoice_copy')).toBeUndefined();
        expect(await h.ledger.runningPurge({ mapping: NAME, mappingPackage: PKG, organizationId: OTHER_ORG }, TARGET)).toBeUndefined();
        for (const over of [{}, { package: undefined, withoutPackage: true }, WITHOUT_SOURCE]) {
            const error = await refused(h, over);
            expect(error).toMatchObject(running);
            expect(error.message).toContain('A purge of the rows with no source is running');
        }
        release();
        await h.ended(started.runId);

        held = new Promise<void>((resolve) => { release = resolve; });
        const other = await h.purger.start(request());
        expect(await refused(h, WITHOUT_SOURCE)).toMatchObject(running);
        // Another mapping's pull is not that purge's.
        expect(await h.ledger.runningPurge({ mapping: 'invoices_pull', mappingPackage: PKG, organizationId: ORG }, TARGET)).toBeUndefined();
        release();
        await h.ended(other.runId);
    });

    it('is held to the same reference check, and to a synced object', async () => {
        const h = await harness([note('restrict')]);
        await h.rows(null, ['X-1'], unstamped);
        const { scope } = await h.committed(PKG);
        await h.ql.insert('crm_note', { title: 'keep', order: 'r_000000' }, { context: { isSystem: true, tenantId: ORG } as never });
        expect(await refused(h, WITHOUT_SOURCE)).toMatchObject({ code: 'DELETE_RESTRICTED', status: 409, reason: 'rows_referenced' });
        expect(await h.ledger.lastCommitted(scope)).toBeDefined();
        expect(await refused(h, { ...WITHOUT_SOURCE, object: 'crm_note' })).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, reason: 'target_refused' });
        expect(await refused(h, { ...WITHOUT_SOURCE, organizationId: undefined })).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, reason: 'organization_missing' });
    });
});

describe('sync purge: the read positions on the object', () => {
    const FORMS: Array<[string, Rec]> = [
        ['a mapping', {}], ['a name with no package', { package: undefined, withoutPackage: true }], ['no source', WITHOUT_SOURCE],
    ];
    /** A batch that waits, and the way to let it go. */
    const holdBatch = (h: Harness) => {
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        h.ql.registerHook('beforeDelete', async (ctx) => { if (ctx.object === TARGET) await held; });
        return release;
    };
    /** A pull that has started and read, and commits when told to. */
    const pulling = async (h: Harness, mappingPackage: string, organizationId = ORG, targetObject = TARGET, startedAt = new Date()) => {
        const scope = { mapping: NAME, organizationId, mappingPackage };
        const { id } = await h.ledger.open(scope, startedAt, undefined, targetObject);
        await h.ledger.describe(id, { sourceKind: 'connector', source: 'erp', targetObject, mappingPackage });
        return {
            id, scope,
            commit: () => h.ledger.commit(id, scope, '2026-02-01T00:00:00.000Z', { rows: [] } as never),
            end: () => h.ledger.close(id, { status: 'completed', counts: { read: 0, created: 0, updated: 0, refused: 0 } }),
        };
    };

    it.each(FORMS)('a purge of the rows of %s drops every mapping\'s, and none of another object or organization', async (_what, over) => {
        const h = await harness();
        const dropped = [
            await h.committed(PKG), await h.committed('com.other'), await h.committed(undefined), await h.committed(PKG, ORG, TARGET, 'invoices_pull'),
        ];
        const kept = [await h.committed('com.third', ORG, 'invoice_copy'), await h.committed(PKG, OTHER_ORG)];
        await h.rows(PKG, ['A-1']);
        await h.rows(null, ['A-2']);
        await h.rows(null, ['X-1'], { _sync_source: null });
        expect(await h.ended((await h.purger.start(request(over))).runId)).toMatchObject({ status: 'completed', purged_count: 1 });
        for (const { scope } of dropped) expect(await h.ledger.lastCommitted(scope)).toBeUndefined();
        for (const { scope } of kept) expect(await h.ledger.lastCommitted(scope)).toBeDefined();
    });

    it('a pull of another mapping that ran beside the purge holds no position, committed while it runs or after it', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        const [during, after] = [await pulling(h, 'com.during'), await pulling(h, 'com.after')];
        const elsewhere = [await pulling(h, 'com.during', ORG, 'invoice_copy'), await pulling(h, 'com.during', OTHER_ORG)];
        const release = holdBatch(h);
        const { runId } = await h.purger.start(request());
        await during.commit();
        expect(await h.ledger.lastCommitted(during.scope)).toBeUndefined();
        release();
        await h.ended(runId);
        await after.commit();
        for (const { id, scope } of [during, after]) {
            expect(await h.ledger.lastCommitted(scope)).toBeUndefined();
            // What it reached stays on its record; the rows it refused are read again with the rest.
            expect(await h.run(id)).toMatchObject({ holds_position: false, open_refused_rows: null, watermark_committed: '2026-02-01T00:00:00.000Z' });
        }
        for (const { commit, scope } of elsewhere) {
            await commit();
            expect(await h.ledger.lastCommitted(scope)).toBeDefined();
        }
    });

    it('a pull that starts after the purge holds its position again', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        await h.ended((await h.purger.start(request())).runId);
        const next = await pulling(h, 'com.other');
        await next.commit();
        expect((await h.ledger.lastCommitted(next.scope))?.runId).toBe(next.id);
    });

    it('the clocks of the two servers do not matter: which purges had ended when the pull opened does', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        const minute = 60_000;
        // The purge's server is a minute behind the pull's: by the clocks, the purge ended before the pull started.
        const beside = await pulling(h, 'com.beside', ORG, TARGET, new Date(Date.now() + minute));
        await h.ended((await h.purger.start(request())).runId);
        await beside.commit();
        expect(await h.ledger.lastCommitted(beside.scope)).toBeUndefined();
        // And a minute ahead of it: by the clocks, the purge ended after the pull started.
        const next = await pulling(h, 'com.next', ORG, TARGET, new Date(Date.now() - minute));
        await next.commit();
        expect((await h.ledger.lastCommitted(next.scope))?.runId).toBe(next.id);
    });

    /** Run `first` once the commit's position is written, before its second read; `then` decides on every later call. */
    const afterTheWrite = (h: Harness, first: () => Promise<unknown>, then: (call: 'find' | 'update', data: Rec) => void) => {
        let written = false;
        for (const call of ['find', 'update'] as const) {
            const real = h.ql[call].bind(h.ql) as (...args: unknown[]) => Promise<unknown>;
            vi.spyOn(h.ql, call as 'find').mockImplementation((async (...args: unknown[]) => {
                if (written && args[0] === SYNC_RUN_OBJECT) then(call, args[1] as Rec);
                const answer = await real(...args);
                if (!written && call === 'update' && (args[1] as Rec).watermark_committed !== undefined) {
                    await first();
                    written = true;
                }
                return answer;
            }) as never);
        }
    };
    const silent = () => { throw new Error('the store did not answer'); };

    it('a commit that cannot ask for the purges stores nothing', async () => {
        const h = await harness();
        const pull = await pulling(h, 'com.other');
        const find = vi.spyOn(h.ql, 'find').mockImplementation(silent as never);
        await expect(pull.commit()).rejects.toThrow('the store did not answer');
        find.mockRestore();
        expect(await h.run(pull.id)).toMatchObject({ holds_position: false, watermark_committed: null });
    });

    it.each([
        ['the read after the write fails', 'find'],
        ['a purge opened in between, and the write that lets it go fails', 'update'],
    ] as const)('the position a pull stored is not held once the run is closed, where %s', async (_what, fails) => {
        const h = await harness();
        const pull = await pulling(h, 'com.other');
        let armed = true;
        // A row of a purge whose own drops are over: only the pull can let the position go.
        const purge = () => h.ql.insert(SYNC_RUN_OBJECT, {
            id: 'sync_between', mapping: NAME, target_object: TARGET, organization_id: ORG, operation: 'purge', status: 'completed',
            started_at: new Date().toISOString(), ended_at: new Date().toISOString(), holds_position: false,
        }, { context: SYSTEM } as never);
        afterTheWrite(h, async () => { if (fails === 'update') await purge(); }, (call) => {
            if (armed && call === fails) { armed = false; silent(); }
        });
        await expect(pull.commit()).rejects.toThrow('the store did not answer');
        await pull.end();
        vi.restoreAllMocks();
        expect(armed).toBe(false);
        expect(await h.ledger.lastCommitted(pull.scope)).toBeUndefined();
        expect(await h.run(pull.id)).toMatchObject({ status: 'completed', holds_position: false, open_refused_rows: null });
    });

    it('a server that stops right after the write leaves no position a purge before it should have taken', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        const pull = await pulling(h, 'com.other');
        await h.ended((await h.purger.start(request())).runId);
        // Nothing this process does after the write reaches the store, its close included.
        afterTheWrite(h, async () => {}, silent);
        await pull.commit().catch(() => {});
        vi.restoreAllMocks();
        await closeInterruptedSyncRuns(h.ql as never, { info() {} } as never, [pull.id]);
        expect(await h.run(pull.id)).toMatchObject({ status: 'failed', watermark_committed: '2026-02-01T00:00:00.000Z' });
        expect(await h.ledger.lastCommitted(pull.scope)).toBeUndefined();
    });

    it('a refused purge beside a pull that had stored a position: the next pull reads from the start', async () => {
        const h = await harness([note('restrict')]);
        await h.rows(PKG, ['A-1']);
        await h.ql.insert('crm_note', { title: 'keep', order: 'r_000000' }, { context: { isSystem: true, tenantId: ORG } as never });
        await h.committed('com.other');
        const beside = await pulling(h, 'com.other');
        await beside.commit();
        expect((await h.ledger.lastCommitted(beside.scope))?.runId).toBe(beside.id);
        expect(await refused(h)).toMatchObject({ reason: 'rows_referenced' });
        await beside.commit();
        expect(await h.ledger.lastCommitted(beside.scope)).toBeUndefined();
    });

    it('a purge that was refused leaves the position a pull beside it had started from', async () => {
        const h = await harness([note('restrict')]);
        await h.rows(PKG, ['A-1']);
        await h.ql.insert('crm_note', { title: 'keep', order: 'r_000000' }, { context: { isSystem: true, tenantId: ORG } as never });
        const before = await h.committed('com.other');
        const beside = await pulling(h, 'com.other');
        expect(await refused(h)).toMatchObject({ reason: 'rows_referenced' });
        await beside.commit();
        expect((await h.ledger.lastCommitted(before.scope))?.runId).toBe(before.id);
    });
});

describe('sync purge: references', () => {
    it('refuses a restricting reference before anything, and keeps the position', async () => {
        const h = await harness([note('restrict')]);
        await h.rows(PKG, ['A-1', 'A-2']);
        const { scope } = await h.committed(PKG);
        await h.ql.insert('crm_note', { title: 'keep', order: 'r_000001' }, { context: { isSystem: true, tenantId: ORG } as never });
        const error = await refused(h);
        expect(error).toMatchObject({ code: 'DELETE_RESTRICTED', status: 409, reason: 'rows_referenced' });
        expect(error.message).toContain('A-2 (by crm_note.order)');
        expect(error.details).toEqual({ references: [{ id: 'r_000001', object: 'crm_note', field: 'order', externalId: 'A-2' }] });
        expect(await h.ledger.lastCommitted(scope)).toBeDefined();
        const [run] = await h.ql.find(SYNC_RUN_OBJECT, { where: { operation: 'purge' }, context: SYSTEM }) as Rec[];
        expect(run).toMatchObject({ status: 'failed', failure_reason: 'rows_referenced', purged_count: 0 });
        // Every reader of the run rows reads this sentence: the fields and a count, no row's source key or id.
        expect(run.failure).toContain('1 row(s), by crm_note.order.');
        for (const key of ['A-1', 'A-2', 'r_000001']) expect(run.failure).not.toContain(key);
    });

    it('stops on a restriction further down, which its check before the start does not see, and says no false cause', async () => {
        const lineA = { name: 'line_a', label: 'Line A', fields: {
            order: { name: 'order', label: 'Order', type: 'lookup', reference: TARGET, deleteBehavior: 'cascade' },
        } };
        const lineB = { name: 'line_b', label: 'Line B', fields: {
            line: { name: 'line', label: 'Line', type: 'lookup', reference: 'line_a', deleteBehavior: 'restrict' },
        } };
        const h = await harness([lineA, lineB]);
        await h.rows(PKG, ['A-1']);
        await h.main.create('line_a', { id: 'a_1', order: 'r_000000', organization_id: ORG });
        await h.main.create('line_b', { id: 'b_1', line: 'a_1', organization_id: ORG });
        const run = await h.ended((await h.purger.start(request())).runId);
        expect(run).toMatchObject({ status: 'failed', failure_reason: 'rows_referenced', purged_count: 0 });
        expect(run.failure).toContain('or it holds a record that would be deleted with the rows');
        expect(run.failure).not.toContain('A-1');
        expect(await h.nos()).toEqual(['A-1']);
    });

    it('names the field and its deleteBehavior when the synced rows reference each other', async () => {
        const parent = { name: 'parent', label: 'Parent', type: 'lookup', reference: TARGET, deleteBehavior: 'restrict' };
        const base = target();
        const h = await harness([], { target: { ...base, fields: { ...(base.fields as Rec), parent } } });
        await h.rows(PKG, ['A-1']);
        await h.rows(PKG, ['A-2'], { parent: 'r_000000' });
        const error = await refused(h);
        expect(error).toMatchObject({ code: 'DELETE_RESTRICTED', status: 409, reason: 'rows_referenced' });
        expect(error.message).toContain(`Rows of '${TARGET}' reference each other through \`parent\``);
        expect(error.message).toContain('`deleteBehavior`');
    });

    it('clears a set_null reference as an ordinary delete does', async () => {
        const h = await harness([note('set_null')]);
        await h.rows(PKG, ['A-1']);
        await h.ql.insert('crm_note', { title: 'keep', order: 'r_000000' }, { context: { isSystem: true, tenantId: ORG } as never });
        await h.ended((await h.purger.start(request())).runId);
        expect(await h.ql.find('crm_note', { context: SYSTEM })).toMatchObject([{ title: 'keep', order: null }]);
    });

    it('a reference written while it runs stops it, says so, and a second purge finishes', async () => {
        const h = await harness([note('restrict')]);
        const last = `Z-${PURGE_BATCH}`;
        await h.rows(PKG, Array.from({ length: PURGE_BATCH + 1 }, (_, i) => `Z-${i}`));
        let batches = 0;
        h.ql.registerHook('beforeDelete', async (ctx) => {
            if (ctx.object !== TARGET || batches++ > 0) return;
            await h.main.create('crm_note', { id: 'n_1', title: 'late', order: `r_${String(PURGE_BATCH).padStart(6, '0')}`, organization_id: ORG });
        });
        const started = await h.purger.start(request());
        const run = await h.ended(started.runId);
        expect(run).toMatchObject({ status: 'failed', failure_reason: 'rows_referenced', purged_count: PURGE_BATCH });
        expect(run.failure).toContain(`${PURGE_BATCH} row(s) were removed`);
        expect(await h.nos()).toEqual([last]);
        await h.ql.delete('crm_note', { where: { id: 'n_1' }, context: SYSTEM });
        const again = await h.purger.start(request());
        expect(again.rows).toBe(1);
        expect(await h.ended(again.runId)).toMatchObject({ status: 'completed', purged_count: 1 });
        expect(await h.nos()).toEqual([]);
    });
});

describe('sync purge and pull exclude each other', () => {
    it('an open pull refuses the purge by name, one that has not said its target too', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        const scope = { mapping: NAME, organizationId: ORG };
        const { id } = await h.ledger.open(scope, new Date());
        const unknown = await refused(h);
        expect(unknown).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, reason: 'pull_running' });
        expect(unknown.message).toContain(id);
        await h.ledger.describe(id, { sourceKind: 'datasource', targetObject: TARGET, mappingPackage: PKG });
        expect(await refused(h)).toMatchObject({ reason: 'pull_running' });
        expect(await refused(h, { package: undefined, withoutPackage: true })).toMatchObject({ reason: 'pull_running' });
        // Another package's mapping of the name is another mapping.
        await h.ledger.describe(id, { sourceKind: 'datasource', targetObject: TARGET, mappingPackage: 'com.other' });
        await h.ended((await h.purger.start(request())).runId);
        expect(await h.nos()).toEqual([]);
    });

    it('an open purge refuses the pull and a second purge, and a pull after it starts over', async () => {
        const h = await harness();
        await h.rows(PKG, ['A-1']);
        await h.committed(PKG);
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        h.ql.registerHook('beforeDelete', async (ctx) => { if (ctx.object === TARGET) await held; });
        const started = await h.purger.start(request());
        const reads: string[] = [];
        const mapping = { name: NAME, targetObject: TARGET, fieldMapping: [], connectorSource: { connector: 'erp', action: 'list' } };
        const deps = {
            protocol: {}, registry: {}, providerOf: () => { reads.push('source'); return undefined; }, runs: h.ledger,
            logger: { debug() {}, info() {}, warn() {}, error() {} },
            mappingByPackage: () => ({ status: 'resolved', holder: { kind: 'package', packageId: PKG }, item: mapping }),
        } as unknown as ConnectorPullDeps;
        const pull = pullConnectorSource(deps, { mapping: NAME, callerPackageId: PKG, context: { isSystem: true, tenantId: ORG } as never });
        await expect(pull).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, reason: 'sync_purge_running' });
        expect(reads).toEqual([]);
        await expect(h.purger.start(request())).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, reason: 'purge_running' });
        release();
        expect((await h.ended(started.runId)).status).toBe('completed');
        expect(await h.ledger.runningPurge({ mapping: NAME, mappingPackage: PKG, organizationId: ORG }, TARGET)).toBeUndefined();
    });
});

describe('sync purge: stopping half-way', () => {
    it('ends after the batch it is in when the server stops, keeps no position, and runs again', async () => {
        const h = await harness();
        await h.rows(PKG, Array.from({ length: PURGE_BATCH + 3 }, (_, i) => `Z-${i}`));
        const { scope } = await h.committed(PKG);
        let stopped: Promise<void> | undefined;
        h.ql.registerHook('beforeDelete', async (ctx) => { if (ctx.object === TARGET) stopped ??= h.purger.stop(); });
        const started = await h.purger.start(request());
        const run = await h.ended(started.runId);
        await stopped;
        expect(run).toMatchObject({ status: 'failed', failure_reason: 'interrupted', purged_count: PURGE_BATCH });
        expect((await h.nos()).length).toBe(3);
        expect(await h.ledger.lastCommitted(scope)).toBeUndefined();
        await expect(h.purger.start(request())).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        const next = new SyncPurger(() => ({ engine: h.ql, logger: { error() {} } as never, mappingByPackage: () => undefined, leases: testLeases() }));
        await h.ended((await next.start(request())).runId);
        expect(await h.nos()).toEqual([]);
    });

    it('[ADR-0153 D7] another server of the cluster that boots while a batch is in flight closes nothing', async () => {
        const h = await harness();
        await h.rows(PKG, Array.from({ length: PURGE_BATCH + 1 }, (_, i) => `L-${i}`));
        const boot = new InterruptedSyncRuns(h.ql as never, h.leases, { info() {}, warn() {} } as never);
        let begun!: () => void;
        let release!: () => void;
        const batch = new Promise<void>((resolve) => { begun = resolve; });
        const held = new Promise<void>((resolve) => { release = resolve; });
        h.ql.registerHook('beforeDelete', async (ctx) => { if (ctx.object === TARGET) { begun(); await held; } });
        try {
            const { runId } = await h.purger.start(request());
            await batch;
            expect(await boot.close()).toBe(0);
            release();
            expect(await h.ended(runId)).toMatchObject({ status: 'completed', purged_count: PURGE_BATCH + 1 });
        } finally {
            release();
            boot.stop();
        }
    });

    it('stops once the next boot has closed its run record', async () => {
        const h = await harness();
        await h.rows(PKG, Array.from({ length: PURGE_BATCH + 1 }, (_, i) => `Z-${i}`));
        let closed = 0;
        h.ql.registerHook('beforeDelete', async (ctx) => {
            if (ctx.object === TARGET && closed === 0) closed = await closeInterruptedSyncRuns(h.ql as never, { info() {} } as never);
        });
        const started = await h.purger.start(request());
        // The boot closed the record first; the purge then ends itself, with its own count.
        await vi.waitFor(async () => expect((await h.run(started.runId)).purged_count).toBe(PURGE_BATCH));
        expect(closed).toBe(1);
        expect(await h.run(started.runId)).toMatchObject({ status: 'failed', failure_reason: 'interrupted' });
        expect((await h.nos()).length).toBe(1);
    });
});

describe('sync purge: the jobs it names', () => {
    it('names enabled jobs that pull the mapping, resolved from the job\'s package', async () => {
        const jobs: Rec[] = [
            { name: 'nightly', _packageId: PKG, pull: { mapping: NAME } },
            { name: 'theirs', _packageId: 'com.other', pull: { mapping: NAME } },
            { name: 'off', _packageId: PKG, enabled: false, pull: { mapping: NAME } },
            { name: 'elsewhere', _packageId: PKG, organization: OTHER_ORG, pull: { mapping: NAME } },
            { name: 'unresolved', _packageId: 'com.third', pull: { mapping: NAME } },
            { name: 'invoices', _packageId: PKG, pull: { mapping: 'invoices_pull' } },
        ];
        const holders: Record<string, string> = { [PKG]: PKG, 'com.other': 'com.other' };
        const h = await harness([], { deps: {
            mappingByPackage: (name, caller) => (holders[caller]
                ? { status: 'resolved', holder: { kind: 'package', packageId: holders[caller] }, item: { targetObject: name === 'invoices_pull' ? 'invoice_copy' : TARGET } } : { status: 'not-found' }) as never,
        } });
        for (const job of jobs) h.ql.registry.registerItem('job', job as never, 'name' as never, job._packageId as string);
        const names = async (over: Rec = {}) => {
            const started = await h.purger.start(request(over));
            await h.ended(started.runId);
            return started.jobs.map((job) => job.name).sort();
        };
        expect(await names()).toEqual(['nightly', 'unresolved']);
        expect(await names({ package: undefined, withoutPackage: true })).toEqual(['nightly', 'theirs', 'unresolved']);
        // The rows with no source: every job that pulls into the object, whatever the mapping.
        for (const [name, targetObject] of [[NAME, TARGET], ['invoices_pull', 'invoice_copy'], ['lines_pull', TARGET]]) {
            h.ql.registry.registerItem('mapping', { name, targetObject } as never, 'name' as never, PKG);
        }
        h.ql.registry.registerItem('job', { name: 'lines', pull: { mapping: 'lines_pull' } } as never, 'name' as never, 'com.third');
        expect(await names(WITHOUT_SOURCE)).toEqual(['lines', 'nightly', 'theirs', 'unresolved']);
    });

    it('names apart the enabled jobs that write the same records through another mapping', async () => {
        const h = await harness();
        const put = (type: string, item: Rec, holder?: string) => h.ql.registry.registerItem(type, { ...item, ...(holder ? { _packageId: holder } : {}) } as never, 'name' as never, holder);
        const source = { datasourceSource: { object: 'erp_order' } };
        const [COPY, WIDE, ELSEWHERE] = ['com.copy', 'com.wide', 'com.elsewhere'];
        put('mapping', { name: NAME, targetObject: TARGET, upsertKey: ['external_no'], ...source }, PKG);
        put('mapping', { name: NAME, targetObject: TARGET, upsertKey: ['external_no'], ...source }, COPY);
        put('mapping', { name: NAME, targetObject: TARGET, upsertKey: ['external_no', 'line'], ...source }, WIDE);
        put('mapping', { name: NAME, targetObject: 'invoice_copy', upsertKey: ['external_no'], ...source }, ELSEWHERE);
        for (const holder of [PKG, COPY, WIDE, ELSEWHERE]) put('job', { name: 'nightly', pull: { mapping: NAME } }, holder);
        put('job', { name: 'off', enabled: false, pull: { mapping: NAME } }, COPY);
        put('job', { name: 'their_org', organization: OTHER_ORG, pull: { mapping: NAME } }, COPY);
        const shared = async (over: Rec = {}) => {
            await h.rows((over.package as string | undefined) ?? PKG, ['A']);
            const started = await h.purger.start(request(over));
            await h.ended(started.runId);
            return started.sharedWith;
        };
        expect(await shared()).toEqual([{ name: 'nightly', packageId: COPY, mapping: NAME, mappingPackage: COPY }]);
        // Its mapping is gone, so its key is unknown: every other mapping into the object.
        expect((await shared({ package: 'com.uninstalled' }))?.map((job) => job.packageId).sort()).toEqual([PKG, COPY, WIDE].sort());
        // No row removed, none of theirs either.
        const none = await h.purger.start(request());
        expect(none).not.toHaveProperty('sharedWith');
        await h.ended(none.runId);
    });
});
