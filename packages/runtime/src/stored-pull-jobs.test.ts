// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D11, #32063] {@link StoredPullJobsPlugin}: the scheduled set follows
 * the stored `job` rows.
 *
 * The doors, the store and the real job service are measured on a booted stack
 * in `packages/qa/dogfood/test/stored-pull-jobs.dogfood.test.ts`. Pinned here is
 * what that boot cannot stage: a write on another node, a job service that
 * fails, a row no door would store today, and two packages holding one name.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appAuthoredSystemContext, storedInEnvironment, type PluginContext } from '@objectstack/core';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { StoredPullJobsPlugin, storedPullJobKey } from './stored-pull-jobs.js';
import { withScheduledWorkOn } from './scheduled-work.test-support.js';
// The source under test reaches `@objectstack/metadata` by dynamic import
// (`app-plugin.ts`); paid here, at collection, not inside a case's clock.
import '@objectstack/metadata';

withScheduledWorkOn();

const PKG = 'com.example.studio';
const NAME = 'pull_customers';
const KEY = storedPullJobKey(NAME, PKG);
const MAPPING = {
    name: 'crm_customers', targetObject: 'customer', mode: 'upsert', upsertKey: ['external_id'],
    fieldMapping: [{ source: 'id', target: 'external_id' }],
    connectorSource: { connector: 'crm_api', action: 'request' },
};
const job = (extra: Record<string, unknown> = {}) => ({
    name: NAME, label: 'Pull customers', schedule: { type: 'interval', intervalMs: 60_000 }, pull: { mapping: MAPPING.name }, ...extra,
});

let nextId = 0;
const row = (body: unknown, extra: Record<string, unknown> = {}) => ({
    id: `row_${++nextId}`, type: 'job', name: NAME, state: 'active', package_id: PKG,
    metadata: typeof body === 'string' ? body : JSON.stringify(body), ...extra,
});

/** A kernel in small: the four services the plugin reads, and the hooks it takes. */
function harness(options: { without?: string[]; seed?: { inFlight: number } } = {}) {
    const rows: Array<Record<string, unknown>> = [];
    const mappings = new Map<string, unknown>([[MAPPING.name, MAPPING]]);
    const objects = new Map<string, unknown>([['customer', { name: 'customer', managedBy: 'synced' }]]);
    const connectors = ['crm_api'];
    const organizations = new Set(['org_1']);
    const disabledPackages = new Set<string>();
    /** Ids of rows every served read declines: a package seals the name they are left over beside. */
    const declined = new Set<unknown>();
    const scheduled = new Map<string, (ctx: unknown) => Promise<unknown>>();
    const hooks = new Map<string, () => Promise<unknown>>();
    let gate: (ctx: unknown) => Promise<void> = async () => { throw new Error('no gate'); };
    let projector: (evt: unknown) => Promise<{ notice?: string } | void> = async () => { throw new Error('no projector'); };
    let listener: (evt: unknown) => void = () => { throw new Error('no listener'); };
    const jobs = {
        schedule: vi.fn(async (key: string, _schedule: unknown, run: (ctx: unknown) => Promise<unknown>, _options?: unknown) => { scheduled.set(key, run); }),
        cancel: vi.fn(async (key: string) => { scheduled.delete(key); }),
        trigger: async () => undefined,
    };
    const pull = vi.fn(async (_request: unknown) => ({ mapping: MAPPING.name, pulled: 0, summary: { errors: 0 } }));
    const services: Record<string, unknown> = {
        job: jobs,
        automation: { pullConnectorSource: pull, getConnectorDescriptors: () => connectors.map((name) => ({ name })) },
        protocol: {
            registerAuthoringGate: (_type: string, fn: typeof gate) => { gate = fn; },
            registerMutationProjector: (_type: string, fn: typeof projector) => { projector = fn; },
            onMetadataMutation: (fn: typeof listener) => { listener = fn; return () => { listener = () => undefined; }; },
            getMetaItem: async ({ type, name }: { type: string; name: string }) => {
                const held = type === 'object' ? objects : mappings;
                if (!held.has(name)) throw new Error('not found');
                return { item: held.get(name) };
            },
            declinesStoredRow: (_type: string, _name: unknown, r?: Record<string, unknown>) => declined.has(r?.id),
        },
        objectql: {
            getObject: (name: string) => ({ name }),
            find: async (table: string, { where, limit }: { where: Record<string, unknown>; limit?: number }) => {
                const all = table === 'sys_organization' ? [...organizations].map((id) => ({ id })) : rows;
                const matching = all.filter((r) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v));
                return typeof limit === 'number' ? matching.slice(0, limit) : matching;
            },
            registry: { isPackageDisabled: (id?: string) => id !== undefined && disabledPackages.has(id) },
        },
    };
    const { seed } = options;
    if (seed) services['seed-settlement'] = { snapshot: () => ({ pending: seed.inFlight, inFlight: seed.inFlight, suppressed: [] }) };
    for (const name of options.without ?? []) delete services[name];
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ctx = {
        logger,
        hook: (event: string, fn: () => Promise<unknown>) => { hooks.set(event, fn); },
        getService: (name: string) => {
            if (services[name] !== undefined) return services[name];
            throw new Error(`no ${name}`);
        },
    } as unknown as PluginContext;
    const plugin = new StoredPullJobsPlugin();
    return {
        rows, mappings, objects, connectors, organizations, disabledPackages, declined, scheduled, jobs, pull, logger, plugin,
        start: async () => { await plugin.init(ctx); await plugin.start(ctx); },
        fire: (event: string) => hooks.get(event)!(),
        /** `packageId`: the package of the written row, as the doors state it (`null`: none); left out, not stated. */
        wrote: (state: 'active' | 'draft' | 'deleted' = 'active', packageId?: string | null) =>
            projector({ type: 'job', name: NAME, state, ...(packageId === undefined ? {} : { packageId }) }),
        peerWrote: async (evt: Record<string, unknown> = {}) => {
            listener({ type: 'job', name: NAME, state: 'active', ...evt });
            await new Promise((resolve) => setTimeout(resolve, 0));
        },
        judge: (body: unknown, state: 'active' | 'draft' = 'active') => gate({ type: 'job', name: NAME, state, body }),
        errors: () => logger.error.mock.calls.map((call) => String(call[0])),
    };
}

describe('the scheduled set follows the stored rows', () => {
    it('a write schedules the job as its package\'s, with its options, and the run pulls as that package', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job({ organization: 'org_1', timeoutMs: 5_000 })));

        expect(await h.wrote()).toBeUndefined();
        expect([...h.scheduled.keys()]).toEqual([KEY]);
        expect(h.jobs.schedule.mock.calls[0]![3]).toEqual({ retryPolicy: undefined, timeoutMs: 5_000 });

        await h.scheduled.get(KEY)!({ jobId: KEY, runId: 'run_1', trigger: 'schedule' });
        expect(h.pull).toHaveBeenCalledTimes(1);
        expect(h.pull.mock.calls[0]![0]).toMatchObject({
            mapping: MAPPING.name, callerPackageId: PKG, jobRunId: 'run_1', trigger: 'schedule',
        });
        // The context every job runs as, owned by the package the row is in: what this pull writes is judged as the job's.
        expect((h.pull.mock.calls[0]![0] as { context?: unknown }).context).toEqual(
            appAuthoredSystemContext('job', { tenantId: 'org_1' }, storedInEnvironment(PKG)));
    });

    it('a job whose definition did not change is not scheduled again; a changed one is', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()));
        await h.wrote();
        await h.wrote();
        await h.fire('metadata:reloaded');
        expect(h.jobs.schedule).toHaveBeenCalledTimes(1);

        h.rows[0]!.metadata = JSON.stringify(job({ schedule: { type: 'interval', intervalMs: 5_000 } }));
        await h.wrote();
        expect(h.jobs.schedule).toHaveBeenCalledTimes(2);
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    it('`enabled: false` and a deleted row each stop it, with nothing to say', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()));
        await h.wrote();
        h.rows[0]!.metadata = JSON.stringify(job({ enabled: false }));
        expect(await h.wrote()).toBeUndefined();
        expect(h.scheduled.size).toBe(0);

        h.rows[0]!.metadata = JSON.stringify(job());
        await h.wrote();
        expect(h.scheduled.size).toBe(1);
        h.rows.length = 0;
        expect(await h.wrote('deleted')).toBeUndefined();
        expect(h.scheduled.size).toBe(0);
    });

    it('a write on another node schedules it here, and its delete stops it here; a draft does neither', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()));
        await h.peerWrote({ state: 'draft' });
        expect(h.jobs.schedule).not.toHaveBeenCalled();
        await h.peerWrote();
        expect([...h.scheduled.keys()]).toEqual([KEY]);
        h.rows.length = 0;
        await h.peerWrote({ state: 'deleted' });
        expect(h.scheduled.size).toBe(0);
    });

    it('two packages holding one name are two jobs; the package switched off stops, and only it', async () => {
        const h = harness();
        await h.start();
        const other = 'com.example.other';
        h.rows.push(row(job()), row(job(), { package_id: other }), row(job(), { package_id: null }));
        await h.fire('kernel:ready');
        expect([...h.scheduled.keys()].sort()).toEqual([KEY, storedPullJobKey(NAME, other), storedPullJobKey(NAME)].sort());

        h.disabledPackages.add(other);
        await h.fire('metadata:reloaded');
        expect([...h.scheduled.keys()].sort()).toEqual([KEY, storedPullJobKey(NAME)].sort());
    });

    it('a row the reads decline is not scheduled, and one that comes to be declined is stopped', async () => {
        const h = harness();
        await h.start();
        const left = row(job(), { package_id: null });
        h.rows.push(left, row(job()));
        await h.fire('kernel:ready');
        expect([...h.scheduled.keys()].sort()).toEqual([KEY, storedPullJobKey(NAME)].sort());

        h.declined.add(left.id);
        await h.fire('metadata:reloaded');
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    it('no key equals the one a package\'s own job of that name is scheduled under', () => {
        for (const key of [KEY, storedPullJobKey(NAME)]) {
            expect([NAME, `${PKG}:${NAME}`]).not.toContain(key);
        }
    });

    it('while the seed of this start is loading nothing is scheduled and a write says so; once it settles, every stored job is', async () => {
        const seed = { inFlight: 1 };
        const h = harness({ seed });
        await h.start();
        h.rows.push(row(job()));
        await h.fire('kernel:ready');
        expect(h.scheduled.size).toBe(0);
        expect((await h.wrote())?.notice).toContain('still loading');
        expect(h.scheduled.size).toBe(0);

        seed.inFlight = 0;
        await h.fire('app:seeded');
        await vi.waitFor(() => expect([...h.scheduled.keys()]).toEqual([KEY]));
    });

    it('destroy ends it: a later write from another node schedules nothing', async () => {
        const h = harness();
        await h.start();
        await h.plugin.destroy();
        h.rows.push(row(job()));
        await h.peerWrote();
        expect(h.jobs.schedule).not.toHaveBeenCalled();
    });
});

describe('a stored job that does not run is named, with the reason', () => {
    it.each([
        ['a code job no door would store today', JSON.stringify({ ...job(), pull: undefined, handler: 'sweep' }), 'runs only as a `pull`'],
        ['a row that cannot be read back', '{ not json', 'cannot be read'],
        ['a definition the schema refuses', JSON.stringify(job({ schedule: { type: 'interval' } })), 'is not valid'],
    ])('%s: an error line at boot, a failed projection on a write, and nothing scheduled', async (_what, metadata, reason) => {
        const h = harness();
        await h.start();
        h.rows.push(row(metadata));
        await h.fire('kernel:ready');
        expect(h.errors()).toEqual([expect.stringContaining(reason)]);
        expect(h.errors()[0]).toContain(`'${NAME}'`);
        await expect(h.wrote()).rejects.toThrow(reason);
        expect(h.jobs.schedule).not.toHaveBeenCalled();
    });

    it('the answer is about the written package\'s job; another package\'s that may not run goes to the log', async () => {
        const h = harness();
        await h.start();
        const other = 'com.example.other';
        h.rows.push(row(job()), row('{ not json', { package_id: other }));

        expect(await h.wrote('active', PKG)).toBeUndefined();
        expect([...h.scheduled.keys()]).toEqual([KEY]);
        expect(h.errors()).toEqual([expect.stringContaining('cannot be read')]);

        // CONTROL: the other package's own write is told, and so is a write that does not state its package.
        await expect(h.wrote('active', other)).rejects.toThrow(`of package '${other}'`);
        await expect(h.wrote()).rejects.toThrow(`of package '${other}'`);

        // A delete leaves the writer's package no row to answer for.
        h.rows.splice(0, 1);
        expect(await h.wrote('deleted', PKG)).toBeUndefined();
        expect(h.scheduled.size).toBe(0);
    });

    it('a job bound to no package is answered as its own beside a package\'s', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()), row('{ not json', { package_id: null }));
        expect(await h.wrote('active', PKG)).toBeUndefined();
        await expect(h.wrote('active', null)).rejects.toThrow('cannot be read');
    });

    it('one bad row does not keep the next one from running', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row('{ not json', { name: 'broken' }), row(job()));
        await h.fire('kernel:ready');
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    it('a schedule the job service does not accept: the write says so, and the old schedule does not keep running', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()));
        await h.wrote();
        h.rows[0]!.metadata = JSON.stringify(job({ schedule: { type: 'cron', expression: '0 2 * * *' } }));
        h.jobs.schedule.mockRejectedValueOnce(new Error('no cron here'));
        await expect(h.wrote()).rejects.toThrow('no cron here');
        expect(h.scheduled.size).toBe(0);
    });

    it('a cancel that fails is told to the writer, and the next sync tries it again', async () => {
        const h = harness();
        await h.start();
        h.rows.push(row(job()));
        await h.wrote();
        h.rows.length = 0;
        h.jobs.cancel.mockRejectedValueOnce(new Error('job store is down'));
        await expect(h.wrote('deleted')).rejects.toThrow('job store is down');
        expect(h.scheduled.size).toBe(1);
        await h.fire('metadata:reloaded');
        expect(h.scheduled.size).toBe(0);
    });

    it.each([
        ['scheduled work switched off', [], SCHEDULED_WORK_ENV],
        ['no job service', ['job'], 'no job service'],
        ['no automation service', ['automation'], '`automation`'],
    ])('%s is the deployment\'s, not the job\'s: a notice, and no error line at boot', async (_what, without, says) => {
        if (says === SCHEDULED_WORK_ENV) process.env[SCHEDULED_WORK_ENV] = 'false';
        const h = harness({ without });
        await h.start();
        h.rows.push(row(job()));
        const answer = await h.wrote();
        expect(answer?.notice).toContain(`'${NAME}'`);
        expect(answer?.notice).toContain('not scheduled');
        expect(answer?.notice).toContain(says);
        await h.fire('kernel:ready');
        expect(h.errors()).toEqual([]);
        expect(h.jobs.schedule).not.toHaveBeenCalled();
    });
});

describe('the mapping a job pulls', () => {
    it.each([
        ['does not exist', undefined],
        ['declares no source', { ...MAPPING, connectorSource: undefined }],
    ])('one that %s: the job is scheduled and the write says each run is refused', async (_what, mapping) => {
        const h = harness();
        await h.start();
        if (mapping) h.mappings.set(MAPPING.name, mapping); else h.mappings.delete(MAPPING.name);
        h.rows.push(row(job()));
        const answer = await h.wrote();
        expect(answer?.notice).toContain(`'${MAPPING.name}'`);
        expect(answer?.notice).toContain('each run is refused');
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    type Harness = ReturnType<typeof harness>;
    it.each<[string, (h: Harness) => unknown, RegExp]>([
        ['whose target lost managedBy: \'synced\' after it was saved', (h) => h.objects.set('customer', { name: 'customer' }), /is not managedBy: 'synced'/],
        ['whose target is an external object', (h) => h.objects.set('customer', { name: 'customer', managedBy: 'synced', external: { remoteName: 'c' } }), /is an external object/],
        ['whose target is gone', (h) => h.objects.delete('customer'), /targets object 'customer' which is not defined/],
        ['whose connector nothing registers', (h) => h.connectors.pop(), /connector 'crm_api', which is not registered/],
        ['stored before its upsertKey was judged', (h) => h.mappings.set(MAPPING.name, { ...MAPPING, upsertKey: ['code'] }), /upsertKey 'code', but no fieldMapping entry writes it/],
    ])('one %s: the job is scheduled and the write says so (#32062)', async (_what, change, says) => {
        const h = harness();
        await h.start();
        change(h);
        h.rows.push(row(job()));
        expect((await h.wrote())?.notice).toMatch(says);
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    it('a host whose automation service lists no connectors is told nothing about one', async () => {
        const h = harness({ without: ['automation'] });
        await h.start();
        h.rows.push(row(job()));
        expect((await h.wrote())?.notice).not.toContain('is not registered');
    });
});

describe('the organization, under a walled posture (ADR-0153 D8)', () => {
    let prior: string | undefined;
    beforeEach(() => { prior = process.env.OS_TENANCY_POSTURE; process.env.OS_TENANCY_POSTURE = 'isolated'; });
    afterEach(() => { if (prior === undefined) delete process.env.OS_TENANCY_POSTURE; else process.env.OS_TENANCY_POSTURE = prior; });

    const refusal = { code: 'VALIDATION_ERROR', status: 422, issues: [{ path: 'organization' }] };

    it('the gate refuses none declared, in both modes, and one that does not exist on a publish alone', async () => {
        const h = harness();
        await h.start();
        await expect(h.judge(job())).rejects.toMatchObject(refusal);
        await expect(h.judge(job(), 'draft')).rejects.toMatchObject(refusal);
        await expect(h.judge(job({ organization: 'org_gone' }))).rejects.toMatchObject(refusal);
        await expect(h.judge(job({ organization: 'org_gone' }), 'draft')).resolves.toBeUndefined();
        await expect(h.judge(job({ organization: 'org_1' }))).resolves.toBeUndefined();
        await expect(h.judge(job({ enabled: false }))).resolves.toBeUndefined();
    });

    it('a stored row is judged again when it is scheduled: neither shape runs, and the write says why', async () => {
        const h = harness();
        await h.start();
        for (const extra of [{}, { organization: 'org_gone' }]) {
            h.rows.splice(0, 1, row(job(extra)));
            await expect(h.wrote()).rejects.toThrow('NOT scheduled');
        }
        expect(h.jobs.schedule).not.toHaveBeenCalled();
        h.rows.splice(0, 1, row(job({ organization: 'org_1' })));
        await h.wrote();
        expect([...h.scheduled.keys()]).toEqual([KEY]);
    });

    it('an edit that names another organization moves the one job there, and the answer says it left the first', async () => {
        const h = harness();
        h.organizations.add('org_2');
        await h.start();
        h.rows.push(row(job({ organization: 'org_1' })));
        expect(await h.wrote()).toBeUndefined();

        h.rows[0]!.metadata = JSON.stringify(job({ organization: 'org_2' }));
        const moved = await h.wrote() as { notice?: string };
        expect(moved.notice).toContain("now runs in organization 'org_2' and no longer in 'org_1'");
        expect(moved.notice).toContain('another name');
        expect([...h.scheduled.keys()]).toEqual([KEY]);

        // CONTROL: an edit that keeps the organization has nothing to say.
        h.rows[0]!.metadata = JSON.stringify(job({ organization: 'org_2', label: 'Renamed' }));
        expect(await h.wrote()).toBeUndefined();
    });

    it('CONTROL: under `single` neither is asked', async () => {
        process.env.OS_TENANCY_POSTURE = 'single';
        const h = harness();
        await h.start();
        await expect(h.judge(job())).resolves.toBeUndefined();
        await expect(h.judge(job({ organization: 'org_gone' }))).resolves.toBeUndefined();
    });
});

it('without a metadata protocol it starts and does nothing', async () => {
    const h = harness({ without: ['protocol'] });
    await expect(h.start()).resolves.toBeUndefined();
});
