// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40798, ruling 7626593042] A run one process is resuming reads `running` in
// every process that shares the cluster KV: the resuming engine keeps an entry
// for it there, with a time-to-live renewed at a third of it, and withdraws it
// where its in-process mark is cleared. Two engines over ONE store and ONE KV
// stand for two processes of one deployment.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryKV } from '@objectstack/service-cluster';
import type { IKV } from '@objectstack/spec/contracts';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { AdvancingRuns, ADVANCING_RUN_KEY_PREFIX, shareAdvancingRuns } from './advancing-run-registry.js';
import type { SuspendedRun } from './engine-resume.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} } as never;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const HOLD_DESCRIPTOR = defineActionDescriptor({
    type: 'hold', version: '1.0.0', name: 'Hold',
    supportsPause: true, resumeAuthority: 'any',
});
const holdExecutor = {
    type: 'hold',
    descriptor: HOLD_DESCRIPTOR,
    async execute() { return { success: true, suspend: true, correlation: 'held' }; },
} as never;

/** start → hold (pauses) → probe → end. */
const HELD_PROBE = {
    name: 'held_probe', label: 'held_probe', type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 's' },
        { id: 'hold', type: 'hold', label: 'h' },
        { id: 'tail', type: 'probe', label: 't' },
        { id: 'end', type: 'end', label: 'e' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'hold' },
        { id: 'e2', source: 'hold', target: 'tail' },
        { id: 'e3', source: 'tail', target: 'end' },
    ],
};

/** Two engines over one store; `share` attaches one KV to both. `probe` runs inside the passage on the first. */
function twoProcesses(opts: { share?: IKV; probe?: () => Promise<void> } = {}) {
    const store = new InMemorySuspendedRunStore();
    const engines = [new AutomationEngine(silent, store), new AutomationEngine(silent, store)];
    for (const engine of engines) {
        if (opts.share) shareAdvancingRuns(engine, opts.share);
        engine.registerNodeExecutor(holdExecutor);
        engine.registerNodeExecutor({ type: 'probe', async execute() { await opts.probe?.(); return { success: true }; } } as never);
        engine.registerFlow('held_probe', HELD_PROBE as never);
    }
    return { store, resumer: engines[0], other: engines[1] };
}

const read = async (engine: AutomationEngine, runId: string) => [
    (await engine.getRun(runId))?.status ?? null,
    await engine.getRun(runId, { strict: true }).then((r) => r?.status ?? null, (e: Error) => `threw: ${e.message}`),
];

afterEach(() => { vi.useRealTimers(); });

describe('[#40798] a run another process is resuming reads as running', () => {
    it('reads running in the other process during the resume, on the default and the strict read; paused before, ended after', async () => {
        const kv = new MemoryKV();
        let runId = '';
        const inside: unknown[] = [];
        const { resumer, other } = twoProcesses({
            share: kv,
            probe: async () => { inside.push({ other: await read(other, runId), entry: (await kv.get(ADVANCING_RUN_KEY_PREFIX + runId)) !== undefined }); },
        });
        runId = (await resumer.execute('held_probe', { event: 'test' } as AutomationContext)).runId!;
        expect(await read(other, runId), 'parked: the other process reads the pause row').toEqual(['paused', 'paused']);

        expect((await resumer.resume(runId)).success).toBe(true);
        expect(inside).toEqual([{ other: ['running', 'running'], entry: true }]);
        await flush();
        expect(await kv.get(ADVANCING_RUN_KEY_PREFIX + runId), 'withdrawn once the run ended').toBeUndefined();
        expect(await read(other, runId), 'ended: the terminal row answers').toEqual(['completed', 'completed']);
        await kv.close();
    });

    it('unshared, the other process reads the stored rows as before: no row during the resume', async () => {
        let runId = '';
        const inside: unknown[] = [];
        const { resumer, other } = twoProcesses({ probe: async () => { inside.push(await read(other, runId)); } });
        runId = (await resumer.execute('held_probe', { event: 'test' } as AutomationContext)).runId!;
        expect((await resumer.resume(runId)).success).toBe(true);
        expect(inside, 'the in-process mark is the resumer\'s alone').toEqual([[null, null]]);
    });

    it('a mark whose holder stopped renewing lapses: the other process reads the stored rows again', async () => {
        const kv = new MemoryKV();
        let runId = '';
        const inside: unknown[] = [];
        const { resumer, other } = twoProcesses({
            share: kv,
            probe: async () => {
                inside.push(await read(other, runId));
                // The store's own clock ends it, as for a process that died mid-resume.
                await kv.delete(ADVANCING_RUN_KEY_PREFIX + runId);
                inside.push(await read(other, runId));
            },
        });
        runId = (await resumer.execute('held_probe', { event: 'test' } as AutomationContext)).runId!;
        expect((await resumer.resume(runId)).success).toBe(true);
        expect(inside).toEqual([['running', 'running'], [null, null]]);
        await kv.close();
    });

    it('a KV that cannot be read: the strict read throws, the default read answers from the stored rows', async () => {
        const kv = new MemoryKV();
        let runId = '';
        const inside: unknown[] = [];
        const { resumer, other } = twoProcesses({
            share: kv,
            probe: async () => {
                const get = kv.get.bind(kv);
                kv.get = async () => { throw new Error('kv down'); };
                try { inside.push(await read(other, runId)); } finally { kv.get = get; }
            },
        });
        runId = (await resumer.execute('held_probe', { event: 'test' } as AutomationContext)).runId!;
        expect((await resumer.resume(runId)).success).toBe(true);
        expect(inside).toEqual([[null, 'threw: kv down']]);
        await kv.close();
    });

    it('a stored terminal row outranks a live entry', async () => {
        const kv = new MemoryKV();
        const { resumer, other } = twoProcesses({ share: kv });
        const runId = (await resumer.execute('held_probe', { event: 'test' } as AutomationContext)).runId!;
        expect((await resumer.resume(runId)).success).toBe(true);
        await flush();
        // An entry still standing beside the run's terminal row (written, not yet withdrawn).
        await kv.set(ADVANCING_RUN_KEY_PREFIX + runId, { holder: 'elsewhere', flowName: 'held_probe', startedAt: new Date().toISOString(), trigger: { type: 'test' } });
        expect(await read(other, runId)).toEqual(['completed', 'completed']);
        await kv.close();
    });
});

describe('[#40798] AdvancingRuns: the entry is written, renewed and withdrawn by its holder only', () => {
    const run = { runId: 'r1', flowName: 'f', startedAt: '2026-12-11T00:00:00.000Z', context: { event: 'test' } } as unknown as SuspendedRun;

    it('unshared: the mark is this process\'s and the KV is never touched', async () => {
        const runs = new AdvancingRuns(silent);
        await runs.hold('r1', run);
        expect(runs.get('r1')).toBe(run);
        expect(await runs.readShared('r1', true)).toBeUndefined();
        runs.release('r1');
        expect(runs.get('r1')).toBeUndefined();
    });

    it('writes with the time-to-live, renews at a third of it, and withdraws on release', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKV();
        const runs = new AdvancingRuns(silent);
        runs.share(kv, { ttlSeconds: 30 });
        const reader = new AdvancingRuns(silent);
        reader.share(kv);
        await runs.hold('r1', run);
        const first = await kv.get(ADVANCING_RUN_KEY_PREFIX + 'r1');
        expect(first?.version).toBe(1n);
        expect((first!.expiresAt ?? 0) - Date.now()).toBe(30_000);
        expect(await runs.readShared('r1'), 'its own engine skips its entry').toBeUndefined();
        expect((await reader.readShared('r1'))?.flowName).toBe('f');

        await vi.advanceTimersByTimeAsync(10_000);
        expect((await kv.get(ADVANCING_RUN_KEY_PREFIX + 'r1'))?.version, 'renewed at 10 s').toBe(2n);
        await vi.advanceTimersByTimeAsync(40_000);
        expect(await reader.readShared('r1'), 'still live past the first time-to-live: renewed').toBeDefined();

        runs.release('r1');
        await vi.advanceTimersByTimeAsync(0);
        expect(await kv.get(ADVANCING_RUN_KEY_PREFIX + 'r1'), 'withdrawn').toBeUndefined();
        await kv.close();
    });

    it('never withdraws or renews another holder\'s entry', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKV();
        const runs = new AdvancingRuns(silent);
        runs.share(kv, { ttlSeconds: 3 });
        await runs.hold('r1', run);
        const theirs = await kv.set(ADVANCING_RUN_KEY_PREFIX + 'r1', { holder: 'other', flowName: 'f', startedAt: 'x', trigger: { type: 't' } }, { ttl: 60 });
        await vi.advanceTimersByTimeAsync(1_000);
        expect((await kv.get(ADVANCING_RUN_KEY_PREFIX + 'r1'))?.version, 'not renewed over theirs').toBe(theirs.version);
        runs.release('r1');
        await vi.advanceTimersByTimeAsync(0);
        expect((await kv.get<{ holder: string }>(ADVANCING_RUN_KEY_PREFIX + 'r1'))?.value.holder, 'not withdrawn').toBe('other');
        await kv.close();
    });

    it('a write that fails leaves the resume to go on, and says so', async () => {
        const warn = vi.fn();
        const runs = new AdvancingRuns({ info() {}, warn, error() {}, debug() {} } as never);
        runs.share({ set: async () => { throw new Error('kv down'); } } as unknown as IKV);
        await runs.hold('r1', run);
        expect(runs.get('r1'), 'the in-process mark stands').toBe(run);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain("shared advancing mark of run 'r1' could not be written");
        runs.release('r1');
    });
});
