// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2, D7] The rows a pull refused stay visible: which row, and why,
 * on `sys_sync_run`, until the row is written or a full pull ends without
 * refusing it. Over a real SQLite engine and the real ledger, with the read
 * action answered by an in-memory source that filters on the watermark as an
 * API does. The datasource source's half is in `datasource-pull.test.ts`.
 */

import { afterEach, describe, it, expect } from 'vitest';
import { ObjectKernel, resolveUserAuthzGrants, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { pullConnectorSource, type ConnectorPullDeps } from './connector-pull.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationServicePlugin } from './plugin.js';
import { SyncPurger } from './sync-purge.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SysSyncRun } from './sys-sync-run.object.js';
import { testLeases } from './sync-lease.testkit.js';

type Rec = Record<string, any>;

const SYS = { isSystem: true };
const PULL = 'crm_contacts';

const CONTACT = {
    name: 'contact',
    label: 'Contact',
    managedBy: 'synced',
    fields: {
        external_id: { name: 'external_id', label: 'External id', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
        changed_at: { name: 'changed_at', label: 'Changed at', type: 'datetime' },
        // A source value over 100 is refused.
        seq: { name: 'seq', label: 'Sequence', type: 'number', scale: 0, max: 100 },
        born_on: { name: 'born_on', label: 'Born on', type: 'date' },
    },
};

const FIELDS = [
    { source: 'id', target: 'external_id' },
    { source: 'name', target: 'name' },
    { source: 'updated_at', target: 'changed_at' },
    { source: 'seq', target: 'seq' },
    { source: 'born_on', target: 'born_on' },
];

const stamp = (n: number): string => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const rec = (id: string | null, at: number, seq = 1, extra: Rec = {}): Rec =>
    ({ id, name: `N ${id}`, updated_at: stamp(at), seq, born_on: '1990-01-01', ...extra });
const WATERMARK = { watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' };
/** One run with the watermark taken out: a full pull, complete because it declares that one answer holds everything. */
const FULL = { paging: { style: 'none' }, deletePolicy: 'ignore' };

async function onEngine(rows: Rec[]) {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    ql.registry.registerObject(CONTACT as never);
    ql.registry.registerObject(SysSyncRun as never);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const source = { rows, block: WATERMARK as Rec };
    const lines: string[] = [];
    const log = (line: string) => { lines.push(line); };
    const ledger = new ObjectStoreSyncRunLedger(ql as never);
    const deps: ConnectorPullDeps = {
        protocol: {
            async getMetaItem({ type, name }) {
                const item = type === 'object' && name === 'contact' ? CONTACT : type === 'mapping' && name === PULL ? {
                    name: PULL, targetObject: 'contact', fieldMapping: FIELDS, mode: 'upsert', upsertKey: ['external_id'],
                    connectorSource: { connector: 'crm_api', action: 'list', recordsPath: 'body.items', ...source.block },
                } : undefined;
                return item ? { type, name, item } : undefined;
            },
            async findData({ object, query, context }) {
                const { object: _o, count: _c, ...rest } = (query ?? {}) as Rec;
                return { object, records: await ql.find(object, { ...rest, context } as never) };
            },
            async createData({ object, data, context }) { return ql.insert(object, data, { context } as never); },
            async updateData({ object, id, data, context }) { return ql.update(object, data, { where: { id }, context } as never); },
        },
        registry: {
            resolveConnectorAction: () => (async (input: Rec) => {
                const since = input.query?.since as string | undefined;
                return { status: 200, ok: true, body: { items: source.rows.filter((r) => since === undefined || r.updated_at >= since) } };
            }) as never,
            getConnectorOrigin: () => 'declarative',
            getConnectorDegradedReason: () => undefined,
            getConnectorDescriptors: () => [],
        } as never,
        providerOf: () => 'rest',
        logger: { debug() {}, info: log, warn: log, error: log } as never,
        runs: ledger,
    };
    const runs = async (): Promise<Rec[]> => ql.find(SYNC_RUN_OBJECT, { orderBy: [{ field: 'started_at', order: 'asc' }], context: SYS } as never);
    /** Pull once; the run's row, and the open rows the run that holds the position keeps. */
    const pull = async () => {
        const before = new Set((await runs()).map((r) => r.id));
        const result = await pullConnectorSource(deps, { mapping: PULL, context: SYS });
        const all = await runs();
        const run = all.find((r) => !before.has(r.id))!;
        const holders = all.filter((r) => r.holds_position);
        // The open rows sit on the run that holds the position, and nowhere else.
        expect(all.filter((r) => r.open_refused_rows != null && !r.holds_position)).toEqual([]);
        return { result, run, open: holders[0]?.open_refused_rows as Rec | null | undefined };
    };
    const written = async () => (await ql.find('contact', { context: SYS } as never)).map((r: Rec) => String(r.external_id)).sort();
    return { ql, deps, ledger, source, lines, runs, pull, written };
}

const keysOf = (open: Rec | null | undefined) => (open?.rows ?? []).map((r: Rec) => r.key);

describe('[ADR-0153 D2] a refused row older than a written one stays visible', () => {
    it('keeps the mapping degraded, with the row and its reason listed, until the row is written', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('new', 2)]);
        const first = await e.pull();
        expect(first.run).toMatchObject({ status: 'degraded', refused_count: 1, open_refused_count: 1, watermark_committed: stamp(2) });
        expect(first.run.refused_rows).toEqual([{ key: 'old', code: expect.any(String), field: 'seq' }]);
        expect(first.open).toEqual({ rows: [{ ...first.run.refused_rows[0], run: first.run.id, at: expect.any(String) }] });
        // This run's own refusal is in its counts; nothing is left from an earlier one.
        expect(first.result.openRefused).toBeUndefined();
        // [ADR-0153 D7] One reason, on the row and in the answer: the counts, never the row's key.
        expect(first.result.degradedReason).toContain('1 of 2 pulled record(s) were refused');
        expect(first.result.degradedReason).not.toContain('old');
        expect([first.run.degraded_reason, first.run.id]).toEqual([first.result.degradedReason, first.result.syncRunId]);

        const second = await e.pull();
        // The source was not asked for the old row again, and this run refused none.
        expect(second.run).toMatchObject({ status: 'degraded', read_count: 1, refused_count: 0, open_refused_count: 1, refused_rows: null });
        expect(second.result.openRefused).toEqual({ rows: 1, atLeast: false });
        expect(second.result.degradedReason).toMatch(/^1 row\(s\) an earlier pull refused are still not written/);
        expect(second.run.degraded_reason).toBe(second.result.degradedReason);
        expect(keysOf(second.open)).toEqual(['old']);
        expect(e.lines[e.lines.length - 1]).toContain('1 row(s) an earlier pull refused are still not written. '
            + 'Fix the cause, then change the row at the source or run a full pull (of a connectorSource, one that declares paging)');

        e.source.rows = [rec('old', 3, 5), rec('new', 2)];
        const third = await e.pull();
        expect(third.run).toMatchObject({ status: 'completed', open_refused_count: 0 });
        expect(third.open).toBeNull();
        expect(third.result.openRefused).toBeUndefined();
        expect(await e.written()).toEqual(['new', 'old']);
    });

    it('a row the source deleted while it was refused stays open until a full pull clears it', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('new', 2)]);
        await e.pull();
        e.source.rows = [rec('new', 2)];
        expect((await e.pull()).run.status).toBe('degraded');

        e.source.block = FULL;
        const full = await e.pull();
        expect(full.run).toMatchObject({ status: 'completed', open_refused_count: 0, watermark_committed: null });
        expect(full.open).toBeNull();

        e.source.block = WATERMARK;
        const after = await e.pull();
        expect([after.run.watermark_from, after.run.status]).toEqual([stamp(2), 'completed']);
    });

    it('a full pull that refuses the row again keeps it open', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('new', 2)]);
        await e.pull();
        e.source.block = FULL;
        const full = await e.pull();
        expect([full.run.status, keysOf(full.open), full.open?.rows[0].run]).toEqual(['degraded', ['old'], full.run.id]);
        e.source.block = WATERMARK;
        expect((await e.pull()).run.status).toBe('degraded');
    });

    it('a full pull with no declared paging may have read a first page only: it clears the rows it wrote, no others', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('fixed', 1, 999), rec('new', 2)]);
        await e.pull();
        e.source.block = { deletePolicy: 'ignore' };
        e.source.rows = [rec('fixed', 1), rec('new', 2), rec('bad', 2, 999)];
        const partial = await e.pull();
        expect(partial.run).toMatchObject({ status: 'degraded', refused_count: 1, open_refused_count: 2 });
        expect(partial.result.openRefused).toEqual({ rows: 1, atLeast: false });
        expect(keysOf(partial.open).sort()).toEqual(['bad', 'old']);

        // The same with a position stored: the source is read from its start again, by another watermark field.
        e.source.block = { watermark: { field: 'born_on', param: 'born_since' }, deletePolicy: 'ignore' };
        const restarted = await e.pull();
        expect([restarted.run.watermark_from, restarted.run.watermark_committed, keysOf(restarted.open).sort()]).toEqual([null, '1990-01-01', ['bad', 'old']]);

        e.source.block = FULL;
        e.source.rows = [rec('fixed', 1), rec('new', 2)];
        expect((await e.pull()).open).toBeNull();
    });

    it('a full pull that found no next-page marker clears the rows it wrote, no others', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('fixed', 1, 999), rec('new', 2)]);
        await e.pull();
        e.source.block = { paging: { style: 'cursor', param: 'after', nextPath: 'body.next' }, deletePolicy: 'ignore' };
        e.source.rows = [rec('fixed', 1), rec('new', 2)];
        const partial = await e.pull();
        expect(partial.run).toMatchObject({ status: 'degraded', refused_count: 0, open_refused_count: 1 });
        expect(keysOf(partial.open)).toEqual(['old']);
    });

    it('a key too long to list whole, or with a character JSON columns refuse, still leaves when it is written', async () => {
        const long = 'k'.repeat(300);
        const e = await onEngine([rec(`${long}a`, 1, 999), rec(`${long}b`, 1, 999), rec('nul\u0000', 1, 999), rec('new', 2)]);
        const first = await e.pull();
        const keys = keysOf(first.open) as string[];
        // Two keys that share their first 255 characters are two entries.
        expect([new Set(keys).size, first.run.open_refused_count]).toEqual([3, 3]);
        expect(keys.every((k) => k.length <= 268 && !k.includes('\u0000'))).toBe(true);
        expect(first.run.refused_rows.map((r: Rec) => r.key)).toEqual(keys);

        e.source.rows = [rec(`${long}a`, 3), rec('nul\u0000', 3), rec('new', 2)];
        const second = await e.pull();
        expect([second.run.status, keysOf(second.open)]).toEqual(['degraded', [keys[1]]]);
    });

    it('a run that writes nothing adds its refusal to the run that holds the position', async () => {
        const e = await onEngine([rec('a', 1)]);
        const holder = (await e.pull()).run.id;
        e.source.rows = [rec('b', 2, 999)];
        const { run, open } = await e.pull();
        expect([run.status, run.watermark_committed, keysOf(open)]).toEqual(['degraded', null, ['b']]);
        expect((await e.runs()).find((r) => r.holds_position)!.id).toBe(holder);
    });

    it('past the bounds: the run lists 50, the mapping 200, and the count is said to be a floor', async () => {
        const e = await onEngine([...Array.from({ length: 201 }, (_, i) => rec(`r${i}`, 1, 999)), rec('new', 2)]);
        const first = await e.pull();
        expect(first.run).toMatchObject({ refused_count: 201, open_refused_count: 200 });
        expect(first.run.refused_rows).toHaveLength(50);
        expect([first.open?.rows.length, first.open?.more]).toEqual([200, true]);

        const second = await e.pull();
        expect(second.result.openRefused).toEqual({ rows: 200, atLeast: true });
        expect(e.lines[e.lines.length - 1]).toContain('at least 200 row(s) an earlier pull refused');

        // All 200 listed rows are written: that one more was refused is still known.
        e.source.rows = Array.from({ length: 200 }, (_, i) => rec(`r${i}`, 3));
        const third = await e.pull();
        expect([third.run.status, third.run.open_refused_count, third.open]).toEqual(['degraded', 0, { rows: [], more: true }]);
        expect(e.lines[e.lines.length - 1]).toContain('rows that an earlier pull refused may still not be written');

        e.source.block = FULL;
        expect((await e.pull()).open).toBeNull();
        // Past the bound of 200 takes 201 refused rows, which later pulls write: 1.2 s idle, 6.4 s on a busy CI runner.
    }, 30_000);

    it('rows with no key are one entry per reason, and leave only with a full pull', async () => {
        const e = await onEngine([rec(null, 1), rec(null, 1), rec('new', 2)]);
        const first = await e.pull();
        expect(first.run.refused_count).toBe(2);
        expect(first.open?.rows).toEqual([{ code: 'BLANK_MATCH_KEY', run: first.run.id, at: expect.any(String) }]);
        expect((await e.pull()).result.openRefused).toEqual({ rows: 1, atLeast: true });
    });

    it('stores no source value but the key: the runner\'s sentence quotes the cell, the record does not', async () => {
        const e = await onEngine([rec('old', 1, 1, { born_on: 'private-words' }), rec('new', 2)]);
        const { result, run } = await e.pull();
        expect(result.summary.results[0]?.error).toContain('private-words');
        expect(run.refused_rows).toEqual([{ key: 'old', code: expect.any(String), field: 'born_on' }]);
        expect(JSON.stringify(await e.runs())).not.toContain('private-words');
    });

    it('a pull that commits after another run of the mapping did takes over what that one left open', async () => {
        const e = await onEngine([rec('a', 1)]);
        const seen = e.deps.runs!.describe.bind(e.ledger);
        let nested = false;
        // While the outer pull is under way, another one refuses `late` and commits.
        e.deps.runs!.describe = async (id, d) => {
            await seen(id, d);
            if (nested) return;
            nested = true;
            e.source.rows = [rec('late', 1, 999), rec('b', 5)];
            await pullConnectorSource(e.deps, { mapping: PULL, context: SYS });
            e.source.rows = [rec('c', 6)];
        };
        expect(keysOf((await e.pull()).open)).toEqual(['late']);
    });

    it('a run that another one takes the position over from, before it closes, does not keep a second list', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('new', 2)]);
        const commit = e.ledger.commit.bind(e.ledger);
        let nested = false;
        e.deps.runs!.commit = async (...args) => {
            await commit(...args);
            if (nested) return;
            nested = true;
            e.source.rows = [rec('newer', 3)];
            await pullConnectorSource(e.deps, { mapping: PULL, context: SYS });
        };
        // `pull` expects the list on the run that holds the position, and nowhere else.
        const { run, open } = await e.pull();
        expect([(await e.runs()).length, run.id === (await e.runs()).find((r) => r.holds_position)!.id, keysOf(open)]).toEqual([2, false, ['old']]);
    });

    it('a full pull that stores no position keeps what a run that committed meanwhile left open', async () => {
        const e = await onEngine([rec('a', 1)]);
        await e.pull();
        const seen = e.deps.runs!.describe.bind(e.ledger);
        let nested = false;
        e.source.block = FULL;
        e.deps.runs!.describe = async (id, d) => {
            await seen(id, d);
            if (nested) return;
            nested = true;
            e.source.block = WATERMARK;
            e.source.rows = [rec('late', 3, 999), rec('b', 5)];
            await pullConnectorSource(e.deps, { mapping: PULL, context: SYS });
            e.source.rows = [rec('a', 1)];
        };
        const full = await e.pull();
        expect([full.run.status, full.result.openRefused, keysOf(full.open)]).toEqual(['degraded', { rows: 1, atLeast: false }, ['late']]);
        expect((await e.pull()).run.status).toBe('degraded');
    });

    it('a purge clears the open rows with the read position, and the next pull reads those rows again', async () => {
        const e = await onEngine([rec('old', 1, 999), rec('new', 2)]);
        await e.pull();
        expect(keysOf((await e.pull()).open)).toEqual(['old']);

        const purger = new SyncPurger(() => ({ engine: e.ql, logger: e.deps.logger as never, mappingByPackage: () => undefined, leases: testLeases() }));
        const { runId, rows } = await purger.start({ object: 'contact', mapping: PULL, package: '_env', organizationId: DEFAULT_ORGANIZATION_ID });
        expect(rows).toBe(1);
        await expect.poll(async () => (await e.runs()).find((r) => r.id === runId)?.status).toBe('completed');
        expect(await e.written()).toEqual([]);
        expect((await e.runs()).filter((r) => r.holds_position || r.open_refused_rows != null)).toEqual([]);

        // The row the position had passed is asked for again: refused by this run, not left from an earlier one.
        const again = await e.pull();
        expect(again.run).toMatchObject({ status: 'degraded', watermark_from: null, read_count: 2, refused_count: 1, open_refused_count: 1 });
        expect(again.result.openRefused).toBeUndefined();
        expect(again.open?.rows).toEqual([expect.objectContaining({ key: 'old', run: again.run.id })]);

        // Mended at the source with its old timestamp, a purge and a pull bring it in.
        e.source.rows = [rec('old', 1, 5), rec('new', 2)];
        const second = await purger.start({ object: 'contact', mapping: PULL, package: '_env', organizationId: DEFAULT_ORGANIZATION_ID });
        await expect.poll(async () => (await e.runs()).find((r) => r.id === second.runId)?.status).toBe('completed');
        expect((await e.pull()).run).toMatchObject({ status: 'completed', open_refused_count: 0 });
        expect(await e.written()).toEqual(['new', 'old']);
    });
});

describe('[ADR-0153 D7] who reads the refused rows', () => {
    let kernel: ObjectKernel | undefined;
    afterEach(async () => { try { await kernel?.shutdown(); } catch { /* noop */ } kernel = undefined; });

    /** The shipped permission sets over the real security plugin, and one run with a refused row. */
    async function boot() {
        kernel = new ObjectKernel({ logger: { level: 'fatal' } });
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await kernel.use({
            name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
            async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
        });
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
        await kernel.use(createIdentityObjectsPlugin());
        await kernel.use(new SecurityPlugin());
        await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        const org = String((await ql.find('sys_organization', { context: SYS } as never))[0].id);
        for (const [id, role] of [['usr_admin', 'owner'], ['usr_viewer', 'member'], ['usr_member', 'member']]) {
            await ql.insert('sys_user', { id, name: id, email: `${id}@example.test` }, { context: SYS } as never);
            await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: org, role }, { context: SYS } as never);
        }
        const row = { key: 'person@example.test', code: 'max_value', field: 'seq' };
        await ql.insert(SYNC_RUN_OBJECT, {
            id: 'sync_1', organization_id: org, mapping: PULL, status: 'degraded', started_at: stamp(1), refused_count: 1,
            open_refused_count: 1, holds_position: true, refused_rows: [row], open_refused_rows: { rows: [{ ...row, run: 'sync_1', at: stamp(1) }] },
        }, { context: SYS } as never);
        // The shipped set each user holds beside the member baseline (`single` posture).
        const holds: Record<string, string[]> = { usr_admin: ['organization_admin_no_bypass'], usr_viewer: ['viewer_readonly'], usr_member: [] };
        const as = async (userId: string) => {
            const g = await resolveUserAuthzGrants(ql, userId, { tenantId: org, bypassGrantsCache: true });
            const context = {
                userId, tenantId: org, isSystem: false, positions: g.positions, permissions: [...g.permissions, ...holds[userId]],
                systemPermissions: g.systemPermissions, org_user_ids: g.org_user_ids, accessible_org_ids: g.accessible_org_ids,
            };
            return (query: Rec = {}): Promise<Rec[]> => ql.find(SYNC_RUN_OBJECT, { ...query, context } as never);
        };
        return { as, row };
    }

    it('an organization administrator reads both lists; a viewer reads the run without them; a member reads no run', async () => {
        const { as, row } = await boot();
        const [admin] = await (await as('usr_admin'))();
        expect(admin.refused_rows).toEqual([row]);
        expect(admin.open_refused_rows.rows[0].key).toBe(row.key);

        const [viewer] = await (await as('usr_viewer'))();
        expect(viewer).toMatchObject({ id: 'sync_1', status: 'degraded', refused_count: 1, open_refused_count: 1 });
        expect('refused_rows' in viewer || 'open_refused_rows' in viewer).toBe(false);

        await expect((await as('usr_member'))()).rejects.toThrow();
    });

    it.each(['refused_rows', 'open_refused_rows'])('a viewer\'s filter or sort on %s is refused, whether or not it would match', async (field) => {
        const { as } = await boot();
        const read = await as('usr_viewer');
        const outcome = (reads: typeof read, q: Rec) => reads(q).then((r) => `rows ${r.length}`, (e) => String(e.code));
        const admin = await as('usr_admin');
        for (const where of [{ [field]: { $null: false } }, { [field]: { $exists: true } }]) {
            // The filter itself is a legal one: the administrator's is answered.
            expect(await outcome(admin, { where })).toBe('rows 1');
            expect(await outcome(read, { where })).toBe('PERMISSION_DENIED');
        }
        expect(await outcome(read, { where: { [field]: null } })).toBe('PERMISSION_DENIED');
        expect(await outcome(read, { orderBy: [{ field, order: 'asc' }] })).not.toMatch(/^rows/);
    });
});
