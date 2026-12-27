// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization:
// `runReadsWithin(organizations)`, the run history's two reads for a reader who
// is served exactly those organizations; `null` stands for the runs of none.
//
// Every source a run is read from is asked: the ring of this process, the
// paused rows, the terminal rows, the run this process advances and the mark
// another process keeps while it advances one. The rows are read through a
// real SQL table where the window matters, so the narrowing is the query's.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MemoryKV } from '@objectstack/service-cluster';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import type { ExecutionLogEntry } from './engine-run-log.js';
import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine-resume.js';
import { ADVANCING_RUN_KEY_PREFIX, shareAdvancingRuns } from './advancing-run-registry.js';
import { installDefaultOrganization, DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} } as never;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const node = (id: string, type = id) => ({ id, type, label: id });
const line = (name: string, nodes: Array<{ id: string }>) => ({
    name, label: name, type: 'autolaunched', nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id })),
});
/** Finishes at once. */
const DONE = line('done', [node('start'), node('end')]);
/** Parks, then `tail` runs, then ends. */
const HELD = line('held', [node('start'), node('hold'), node('tail'), node('end')]);

/** The run is of `org`: the acting tenant, or none for `null`. */
const of = (org: string | null): AutomationContext => ({ event: 'test', ...(org ? { tenantId: org } : {}) } as AutomationContext);

function engineOn(store?: SuspendedRunStore, tail: () => Promise<{ success: boolean }> = async () => ({ success: true })) {
    const engine = new AutomationEngine(silent, store);
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' }),
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    } as never);
    engine.registerNodeExecutor({ type: 'tail', execute: () => tail() } as never);
    engine.registerFlow('done', DONE as never);
    engine.registerFlow('held', HELD as never);
    return engine;
}

/** What a reader of exactly `organizations` is served of a run, on both reads. */
async function reader(engine: AutomationEngine, organizations: Array<string | null>, flowName: string, runId: string) {
    const reads = engine.runReadsWithin(organizations);
    const { runs } = await reads.listRunsPage(flowName, { limit: 50 });
    return { listed: runs.find((r) => r.id === runId)?.status ?? null, byId: (await reads.getRun(runId))?.status ?? null };
}
const SERVED = (status: string) => ({ listed: status, byId: status });
const NOT_SERVED = { listed: null, byId: null };

/** The run is served to its members as `status`, and to nobody else. */
async function expectServedToMembers(engine: AutomationEngine, flowName: string, runId: string, status: string, listed: string | null = status) {
    const own = { listed, byId: status };
    expect(await reader(engine, ['org_a'], flowName, runId), 'a member').toEqual(own);
    expect(await reader(engine, ['org_b', 'org_a'], flowName, runId), 'a member of two').toEqual(own);
    expect(await reader(engine, ['org_b'], flowName, runId), 'a member of another').toEqual(NOT_SERVED);
    expect(await reader(engine, [], flowName, runId), 'a member of none').toEqual(NOT_SERVED);
}

/** Stores a finished run as its row. */
const ended = (runId: string, organizationId: string | null | undefined, startedAt: string, more: Partial<RunRecord> = {}): RunRecord =>
    ({ runId, flowName: 'done', status: 'completed', startedAt, ...(organizationId === undefined ? {} : { organizationId }), ...more });
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;

describe('runReadsWithin — each source a run is read from', () => {
    it('the ring of this process: finished and parked, with no store', async () => {
        const engine = engineOn();
        const { runId: done } = await engine.execute('done', of('org_a'));
        const doneId = done ?? (await engine.listRuns('done'))[0].id;
        await expectServedToMembers(engine, 'done', doneId, 'completed');
        const { runId } = await engine.execute('held', of('org_a'));
        await expectServedToMembers(engine, 'held', runId!, 'paused');
    });

    it('the stored rows after a restart: parked, then finished', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOn(store);
        const { runId } = await first.execute('held', of('org_a'));
        await expectServedToMembers(engineOn(store), 'held', runId!, 'paused');
        expect((await first.resume(runId!)).success).toBe(true);
        await flush();
        await expectServedToMembers(engineOn(store), 'held', runId!, 'completed');
        await expectServedToMembers(first, 'held', runId!, 'completed');
    });

    it('a run this process is advancing', async () => {
        let runId = '';
        let inside: Promise<void> | undefined;
        const store = new InMemorySuspendedRunStore();
        const engine: AutomationEngine = engineOn(store, async () => {
            // The list still answers the ring's `paused` entry meanwhile, scoped or not.
            await (inside = expectServedToMembers(engine, 'held', runId, 'running', 'paused'));
            return { success: true };
        });
        runId = (await engine.execute('held', of('org_a'))).runId!;
        expect((await engine.resume(runId)).success).toBe(true);
        expect(inside).toBeDefined();
        await inside;
    });

    it('a run another process is advancing, read off the mark, which carries the organization', async () => {
        const kv = new MemoryKV();
        const store = new InMemorySuspendedRunStore();
        let runId = '';
        let inside: Promise<void> | undefined;
        const other = engineOn(store);
        const engine = engineOn(store, async () => {
            await (inside = (async () => {
                await expectServedToMembers(other, 'held', runId, 'running', null);
                // A mark that names no organization key at all, as an earlier release wrote it.
                const key = ADVANCING_RUN_KEY_PREFIX + runId;
                const { organizationId, ...older } = (await kv.get(key))!.value as Record<string, unknown>;
                expect(organizationId).toBe('org_a');
                await kv.set(key, older);
                expect((await other.getRun(runId))?.status).toBe('running');
                expect(await other.runReadsWithin(['org_a']).getRun(runId)).toBeNull();
            })());
            return { success: true };
        });
        for (const e of [engine, other]) shareAdvancingRuns(e, kv);
        runId = (await engine.execute('held', of('org_a'))).runId!;
        expect((await engine.resume(runId)).success).toBe(true);
        expect(inside).toBeDefined();
        await inside;
        await kv.close();
    });

    it('a failed run, and the same run once another process put it back or ended it', async () => {
        const store = new InMemorySuspendedRunStore();
        let fails = true;
        const engine = engineOn(store, async () => { if (fails) throw new Error('boom'); return { success: true }; });
        const { runId } = await engine.execute('held', of('org_a'));
        expect((await engine.resume(runId!)).success).toBe(false);
        await flush();
        await expectServedToMembers(engine, 'held', runId!, 'failed');
        fails = false;
        const other = engineOn(store);
        expect((await other.restoreConsumedSuspension(runId!)).restored).toBe(true);
        // The ring here still holds the failed entry; the row the restore wrote answers by id.
        await expectServedToMembers(engine, 'held', runId!, 'paused', 'failed');
        expect((await other.resume(runId!)).success).toBe(true);
        await flush();
        await expectServedToMembers(engine, 'held', runId!, 'completed', 'failed');
    });

    it('a run parked here that another process ended: the terminal row answers, and is judged', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const { runId } = await engine.execute('held', of('org_a'));
        expect((await engineOn(store).resume(runId!)).success).toBe(true);
        await flush();
        await expectServedToMembers(engine, 'held', runId!, 'completed', 'paused');
    });

    it('a run keeps its organization when its flow moves to another slot key', async () => {
        const engine = engineOn();
        const { runId } = await engine.execute('held', of('org_a'));
        (engine as unknown as { run: { rekeyFlow(from: string, to: string): void } }).run.rekeyFlow('held', 'pkg/held');
        await expectServedToMembers(engine, 'pkg/held', runId!, 'paused');
    });
});

describe('runReadsWithin — which entry answers', () => {
    it('the latest one: a stale paused row does not stand in for a finished run, whoever asks', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const { runId } = await engine.execute('held', of('org_a'));
        const parked = (await store.load(runId!))!;
        expect((await engine.resume(runId!)).success).toBe(true);
        await flush();
        await store.save(parked);
        const reads = engine.runReadsWithin(['org_a']);
        expect((await reads.listRunsPage('held')).runs.map((r) => [r.id, r.status])).toEqual([[runId, 'completed']]);
        expect((await reads.listRunsPage('held', { status: 'paused' })).runs).toEqual([]);
        expect((await reads.getRun(runId!))?.status).toBe('completed');
    });

    it('the entry a member is served is the one the unscoped read serves, with no key of its own', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const { runId } = await engine.execute('held', of('org_a'));
        for (const e of [engine, engineOn(store)]) {
            const reads = e.runReadsWithin(['org_a']);
            expect(await reads.getRun(runId!)).toEqual(await e.getRun(runId!));
            expect(await reads.listRunsPage('held')).toEqual(await e.listRunsPage('held'));
            const served = (await reads.getRun(runId!)) as unknown as ExecutionLogEntry & Record<string, unknown>;
            expect(JSON.stringify(served)).not.toContain('org_a');
        }
    });

    it('asked without organizations, both reads are what they were', async () => {
        const store = new InMemorySuspendedRunStore();
        const listHistory = vi.spyOn(store, 'listHistory');
        const engine = engineOn(store);
        for (const org of ['org_a', 'org_b', null]) await engine.execute('done', of(org));
        await flush();
        expect((await engine.listRunsPage('done')).runs).toHaveLength(3);
        expect(listHistory).toHaveBeenLastCalledWith('done', 21);
        for (const run of await engine.listRuns('done')) expect(await engine.getRun(run.id)).not.toBeNull();
    });
});

describe('runReadsWithin — a run that names no organization', () => {
    it('is served where the list holds `null`, and to no other reader', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const { runId } = await engine.execute('held', of(null));
        for (const e of [engine, engineOn(store)]) {
            for (const served of [['org_b', null], [null]]) expect(await reader(e, served, 'held', runId!)).toEqual(SERVED('paused'));
            for (const other of [['org_b'], []]) expect(await reader(e, other, 'held', runId!)).toEqual(NOT_SERVED);
        }
    });

    it('an ended run whose own row names none is asked of the store once; one without a row yet, each time', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const landed = vi.spyOn(store, 'recordTerminal').mockResolvedValue();
        await engine.execute('done', of(null));
        const id = (await engine.listRuns('done'))[0].id;
        const loadTerminal = vi.spyOn(store, 'loadTerminal');
        expect(await reader(engine, [null], 'done', id)).toEqual(SERVED('completed'));
        expect(loadTerminal).toHaveBeenCalledTimes(2);
        // Its row lands late, filed under an organization: that is the answer from then on.
        landed.mockRestore();
        await store.recordTerminal(ended(id, 'org_a', at(1)));
        expect(await reader(engine, [null], 'done', id)).toEqual(NOT_SERVED);
        expect(await reader(engine, ['org_a'], 'done', id)).toEqual(SERVED('completed'));

        await engine.execute('done', of(null));
        await flush();
        const none = (await engine.listRuns('done')).find((run) => run.id !== id)!.id;
        loadTerminal.mockClear();
        for (let i = 0; i < 3; i++) expect(await reader(engine, [null], 'done', none)).toEqual(SERVED('completed'));
        expect(loadTerminal.mock.calls.filter(([asked]) => asked === none)).toHaveLength(1);
    });

    it('a record that does not say its organization is not one that names none', async () => {
        const store = new InMemorySuspendedRunStore();
        await store.recordTerminal(ended('quiet', undefined, at(1)));
        const engine = engineOn(store);
        expect((await engine.getRun('quiet'))?.status).toBe('completed');
        expect(await reader(engine, ['org_a', null], 'done', 'quiet')).toEqual(NOT_SERVED);
    });
});

describe('runReadsWithin — a store that cannot be read, or cannot narrow', () => {
    it('a read that fails serves what the ring holds for the reader, and nothing more', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOn(store);
        const { runId: own } = await engine.execute('held', of('org_a'));
        const { runId: foreign } = await engine.execute('held', of('org_b'));
        const { runId: none } = await engine.execute('held', of(null));
        for (const read of ['load', 'loadTerminal', 'list', 'listHistory', 'listPausedWithin'] as const) {
            vi.spyOn(store, read).mockRejectedValue(new Error('store down'));
        }
        const reads = engine.runReadsWithin(['org_a', null]);
        expect((await reads.listRunsPage('held')).runs.map((r) => r.id)).toEqual([own]);
        expect((await reads.getRun(own!))?.status).toBe('paused');
        expect(await reads.getRun(foreign!)).toBeNull();
        // Which organization the row of this one names cannot be told now.
        expect(await reads.getRun(none!)).toBeNull();
        expect(await engineOn(store).runReadsWithin(['org_a']).getRun(own!)).toBeNull();
    });

    it('a store whose organization answer throws: the run goes on, and is served to no bounded reader', async () => {
        const store: SuspendedRunStore = new InMemorySuspendedRunStore();
        store.organizationOf = () => { throw new Error('no answer'); };
        const engine = engineOn(store);
        const { runId, status } = await engine.execute('held', of('org_a'));
        expect(status).toBe('paused');
        expect(await reader(engine, ['org_a'], 'held', runId!)).toEqual(NOT_SERVED);
    });

    /** A host's own store: the members of the contract without the narrowing ones, and a history that ignores the organizations. */
    function customStore(more: { listByFlow?: boolean } = {}): SuspendedRunStore {
        const inner = new InMemorySuspendedRunStore();
        return {
            save: (r: SuspendedRun) => inner.save(r), load: (id: string) => inner.load(id), delete: (id: string) => inner.delete(id),
            list: () => inner.list(),
            ...(more.listByFlow ? { listByFlow: async (names: readonly string[]) => (await inner.list()).filter((r) => names.includes(r.flowName)) } : {}),
            recordTerminal: (r: RunRecord) => inner.recordTerminal(r), loadTerminal: (id: string) => inner.loadTerminal(id),
            listHistory: (flowName: string, limit: number) => inner.listHistory(flowName, limit),
        } as SuspendedRunStore;
    }

    it.each([[{}], [{ listByFlow: true }]])('a custom store without the narrowing members (%j): full pages and a true `hasMore`', async (more) => {
        const store = customStore(more);
        for (let i = 0; i < 40; i++) await store.recordTerminal!(ended(`r${i}`, i % 10 === 0 ? 'org_a' : 'org_b', at(i)));
        const parking = engineOn(store);
        for (const org of ['org_a', 'org_b', 'org_b']) await parking.execute('held', of(org));
        const reads = engineOn(store).runReadsWithin(['org_a']);
        const page = await reads.listRunsPage('done', { limit: 3 });
        expect([page.runs.map((r) => r.id), page.hasMore]).toEqual([['r30', 'r20', 'r10'], true]);
        const all = await reads.listRunsPage('done', { limit: 4 });
        expect([all.runs.map((r) => r.id), all.hasMore]).toEqual([['r30', 'r20', 'r10', 'r0'], false]);
        const parked = await reads.listRunsPage('held');
        expect([parked.runs.length, parked.hasMore]).toEqual([1, false]);
    });
});

describe('runReadsWithin — the window, over the stored rows', () => {
    let ql: ObjectQL;
    let store: ObjectStoreSuspendedRunStore;
    let find: ReturnType<typeof vi.spyOn>;
    const ids = (page: { runs: Array<{ id: string }> }) => page.runs.map((r) => r.id);

    beforeAll(async () => {
        ql = new ObjectQL();
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        ql.registerDriver(driver, true);
        ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation');
        await ql.syncSchemas();
        await installDefaultOrganization(ql as never);
        store = new ObjectStoreSuspendedRunStore(ql as unknown as SuspendedRunStoreEngine, silent);
        find = vi.spyOn(ql, 'find');
        // Thirty runs, newest last: every tenth is `org_a`'s, the rest are `org_b`'s.
        for (let i = 0; i < 30; i++) {
            const org = i % 10 === 0 ? 'org_a' : 'org_b';
            await store.recordTerminal(ended(`r${i}`, org, at(i), { status: i % 20 === 0 ? 'failed' : 'completed' }));
            await store.save({
                runId: `p${i}`, flowName: 'held', nodeId: 'hold', variables: {}, steps: [], context: of(org), startedAt: at(i), startTime: Date.parse(at(i)),
            } as SuspendedRun);
        }
        // Finished runs of the parked flow, so the paused arm is asked beside history.
        await store.recordTerminal(ended('h1', 'org_b', at(40), { flowName: 'held' }));
        await store.recordTerminal(ended('h2', 'org_a', at(41), { flowName: 'held' }));
    });
    afterAll(async () => { await ql.close?.(); });

    it('a page is full where other organizations\' runs stand between, and `hasMore` speaks of the reader\'s own', async () => {
        const engine = engineOn(store);
        const own = engine.runReadsWithin(['org_a']);
        const page = await own.listRunsPage('done', { limit: 2 });
        expect([ids(page), page.hasMore]).toEqual([['r20', 'r10'], true]);
        const whole = await own.listRunsPage('done', { limit: 3 });
        expect([ids(whole), whole.hasMore]).toEqual([['r20', 'r10', 'r0'], false]);
        // The reader of both is served the newest of both.
        expect(ids(await engine.runReadsWithin(['org_a', 'org_b']).listRunsPage('done', { limit: 3 }))).toEqual(['r29', 'r28', 'r27']);
        expect(await engine.runReadsWithin(['org_c']).listRunsPage('done')).toEqual({ runs: [], hasMore: false });
    });

    it('parked runs fill a page the same way, beside the finished ones', async () => {
        const own = engineOn(store).runReadsWithin(['org_a']);
        const page = await own.listRunsPage('held', { limit: 3 });
        expect([ids(page), page.hasMore]).toEqual([['h2', 'p20', 'p10'], true]);
        const whole = await own.listRunsPage('held', { limit: 4 });
        expect([ids(whole), whole.hasMore]).toEqual([['h2', 'p20', 'p10', 'p0'], false]);
    });

    it('with a status: only the reader\'s own of that status', async () => {
        const own = engineOn(store).runReadsWithin(['org_a']);
        expect(ids(await own.listRunsPage('done', { status: 'failed' }))).toEqual(['r20', 'r0']);
        expect(ids(await own.listRunsPage('held', { status: 'paused', limit: 2 }))).toEqual(['p20', 'p10']);
        expect((await own.listRunsPage('held', { status: 'paused', limit: 2 })).hasMore).toBe(true);
        expect((await own.listRunsPage('held', { status: 'paused', limit: 3 })).hasMore).toBe(false);
    });

    it('is one bounded query a source, and none for a member of no organization', async () => {
        const engine = engineOn(store);
        find.mockClear();
        await engine.runReadsWithin(['org_a']).listRunsPage('held', { limit: 2 });
        expect(find.mock.calls.map((c: unknown[]) => (c[1] as { limit?: number }).limit)).toEqual([3, 3]);
        find.mockClear();
        expect(await engine.runReadsWithin([]).listRunsPage('held')).toEqual({ runs: [], hasMore: false });
        expect(await engine.runReadsWithin([]).getRun('p0')).toBeNull();
        expect(find).not.toHaveBeenCalled();
    });

    it('a run is of the organization its row is stamped with: the record\'s first, on every read', async () => {
        const engine = engineOn(store);
        ql.registry.registerObject({ name: 'crm_deal', label: 'Deal', fields: { organization_id: { type: 'text', label: 'Organization' } } } as never, 'test');
        const context = { ...of('org_b'), object: 'crm_deal', record: { id: 'd1', organization_id: 'org_a' } } as AutomationContext;
        const { runId } = await engine.execute('held', context);
        await expectServedToMembers(engine, 'held', runId!, 'paused');
        await expectServedToMembers(engineOn(store), 'held', runId!, 'paused');
        expect((await engine.resume(runId!)).success).toBe(true);
        await flush();
        await vi.waitFor(async () => expect(await store.loadTerminal(runId!)).not.toBeNull());
        await expectServedToMembers(engine, 'held', runId!, 'completed');
        await expectServedToMembers(engineOn(store), 'held', runId!, 'completed');
    });

    it('a run whose context names none is of the organization its row was filed under, in this process too', async () => {
        const engine = engineOn(store);
        const { runId } = await engine.execute('held', of(null));
        const row = await ql.findOne('sys_automation_run', { where: { id: runId }, context: { isSystem: true } } as never) as Record<string, unknown>;
        expect(row.organization_id).toBe(DEFAULT_ORGANIZATION_ID);
        for (const e of [engine, engineOn(store)]) {
            expect(await reader(e, [DEFAULT_ORGANIZATION_ID], 'held', runId!)).toEqual(SERVED('paused'));
            expect(await reader(e, ['org_b'], 'held', runId!)).toEqual(NOT_SERVED);
        }
    });
});
