// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42086] A seed clash between two configured apps, through AppPlugin's real
 * doors on a real SQLite engine (ruling 7865226946, reading 7859461694 on
 * #41986): app A and app B both seed `probe_cross` row 'e' with `upsert`, A
 * with n = 10 and B with n = 20.
 *
 * - The boot seeds one app per load. B's load is handed the apps the shared
 *   `seed-datasets` list holds ahead of it (A), so B's record is refused on
 *   every boot, naming both packages, and A's value stays: writes 1/0/0.
 * - The per-organization replay loads the whole list in one load: the same
 *   refusal, the same value kept.
 * - The dev hot-reload seeder: a new object's dataset of B is judged against A.
 *
 * Each door has its control: the same two apps with nothing ahead (B booted
 * on another list) rewrite the row on every boot, 2/2/2, which is the defect.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { PluginContext } from '@objectstack/core';
import { AppPlugin } from './app-plugin';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

const PROBE = {
    name: 'probe_cross',
    label: 'Probe',
    fields: {
        name: { name: 'name', type: 'text', label: 'Name' },
        n: { name: 'n', type: 'number', label: 'N' },
    },
};
/** The same object with the tenant key the per-organization replay filters and writes by. */
const PROBE_ORG = {
    ...PROBE,
    name: 'probe_cross_org',
    fields: { ...PROBE.fields, organization_id: { name: 'organization_id', type: 'text', label: 'Organization' } },
};
const OBJECTS: Record<string, unknown> = { probe_cross: PROBE, probe_cross_org: PROBE_ORG };

const A_ID = 'com.example.cross.a';
const B_ID = 'com.example.cross.b';
/** As registration stamps a config app's dataset (`_packageId`, in place). */
const dataset = (pkg: string, n: number, object = 'probe_cross') => ({
    object, mode: 'upsert', externalId: 'name', records: [{ name: 'e', n }], _packageId: pkg,
});
const appA = (object?: string) => ({ id: A_ID, data: [dataset(A_ID, 10, object)] });
const appB = (object?: string) => ({ id: B_ID, data: [dataset(B_ID, 20, object)] });

const openDrivers: SqlDriver[] = [];
const envBefore = { budget: process.env.OS_INLINE_SEED_BUDGET_MS, nodeEnv: process.env.NODE_ENV };
afterEach(async () => {
    while (openDrivers.length) {
        try { await openDrivers.pop()?.disconnect(); } catch { /* already closed */ }
    }
    if (envBefore.budget === undefined) delete process.env.OS_INLINE_SEED_BUDGET_MS;
    else process.env.OS_INLINE_SEED_BUDGET_MS = envBefore.budget;
    if (envBefore.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = envBefore.nodeEnv;
});

async function openEngine() {
    process.env.OS_INLINE_SEED_BUDGET_MS = '60000';
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    openDrivers.push(driver);
    await driver.initObjects([PROBE as any, PROBE_ORG as any]);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(PROBE as any, 'test');
    engine.registry.registerObject(PROBE_ORG as any, 'test');
    const writes = { count: 0 };
    const insert = engine.insert.bind(engine);
    const update = engine.update.bind(engine);
    (engine as any).insert = async (...a: any[]) => { writes.count++; return (insert as any)(...a); };
    (engine as any).update = async (...a: any[]) => { writes.count++; return (update as any)(...a); };
    return { engine, writes };
}

function contextOver(engine: ObjectQL, posture: 'single' | 'isolated') {
    const metadata = {
        getObject: vi.fn(async (name: string) => OBJECTS[name]),
        listObjects: vi.fn(async () => Object.values(OBJECTS)),
        getObjects: vi.fn(async () => Object.values(OBJECTS)),
        get: vi.fn(async () => undefined),
        list: vi.fn(async () => []),
        exists: vi.fn(async () => false),
        listNames: vi.fn(async () => []),
        register: vi.fn(async () => {}),
        unregister: vi.fn(async () => {}),
    };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const services = new Map<string, unknown>([['tenancy', { posture }]]);
    const hooks = new Map<string, Array<(payload: unknown) => unknown>>();
    const ctx = {
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return metadata;
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn((name: string, fn: (payload: unknown) => unknown) => { hooks.set(name, [...(hooks.get(name) ?? []), fn]); }),
        trigger: vi.fn(),
    } as unknown as PluginContext;
    const refusals = () => logger.error.mock.calls
        .map((call) => String(call[0]))
        .filter((line) => line.includes('[SeedLoader]') && line.includes('was NOT loaded'));
    return { ctx, services, hooks, refusals };
}

const rowsOf = async (engine: ObjectQL, object = 'probe_cross') =>
    (await engine.find(object, {})) as Array<{ name: string; n: number }>;

describe('[#42086] two configured apps seed one row differently', () => {
    it('boot: the later app is refused on every boot, naming both packages; the earlier value stays (1/0/0)', async () => {
        const { engine, writes } = await openEngine();
        const perBoot: number[] = [];
        const refusalsPerBoot: string[][] = [];
        for (let boot = 0; boot < 3; boot++) {
            const before = writes.count;
            const { ctx, refusals } = contextOver(engine, 'single');
            await new AppPlugin(appA()).start(ctx);
            await new AppPlugin(appB()).start(ctx);
            perBoot.push(writes.count - before);
            refusalsPerBoot.push(refusals());
        }
        expect(perBoot).toEqual([1, 0, 0]);
        expect(refusalsPerBoot.map((r) => r.length)).toEqual([1, 1, 1]);
        expect(refusalsPerBoot[0][0]).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(refusalsPerBoot[0][0]).toContain(`in package '${A_ID}', which this environment loads ahead of this load`);
        const rows = await rowsOf(engine);
        expect(rows).toHaveLength(1);
        expect(rows[0].n).toBe(10);
    });

    it('CONTROL: B booted with A not ahead of it rewrites the row on every boot (2/2/2)', async () => {
        const { engine, writes } = await openEngine();
        const perBoot: number[] = [];
        for (let boot = 0; boot < 3; boot++) {
            const before = writes.count;
            await new AppPlugin(appA()).start(contextOver(engine, 'single').ctx);
            await new AppPlugin(appB()).start(contextOver(engine, 'single').ctx);
            perBoot.push(writes.count - before);
        }
        expect(perBoot).toEqual([2, 2, 2]);
        expect((await rowsOf(engine))[0].n).toBe(20);
    });

    it('per-organization replay: the whole list in one load, the earlier app stays (1/0/0)', async () => {
        const { engine, writes } = await openEngine();
        const { ctx, services, refusals } = contextOver(engine, 'isolated');
        await new AppPlugin(appA('probe_cross_org')).start(ctx);
        await new AppPlugin(appB('probe_cross_org')).start(ctx);
        const replayer = services.get('seed-replayer') as (org: string) => Promise<{ errors: unknown[] }>;
        expect(typeof replayer).toBe('function');
        const perReplay: number[] = [];
        for (let i = 0; i < 3; i++) {
            const before = writes.count;
            const result = await replayer('org_cross42086xyz');
            expect(result.errors).toHaveLength(1);
            perReplay.push(writes.count - before);
        }
        expect(perReplay).toEqual([1, 0, 0]);
        expect(refusals()[0]).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(refusals()[0]).toContain(`of package '${A_ID}', ahead of this one in this load`);
        expect((await rowsOf(engine, 'probe_cross_org'))[0].n).toBe(10);
    });

    it('hot reload: a new object of the later app is judged against the app ahead of it', async () => {
        process.env.NODE_ENV = 'development';
        const { engine, writes } = await openEngine();
        const { ctx, hooks, refusals } = contextOver(engine, 'single');
        await new AppPlugin(appA()).start(ctx);
        // B boots with no seed of its own; its reload brings `probe_cross` and B's dataset.
        await new AppPlugin({ id: B_ID, objects: [] }).start(ctx);
        const before = writes.count;
        const reloaded = hooks.get('metadata:reloaded') ?? [];
        expect(reloaded.length).toBeGreaterThan(0);
        // [#42086] L2 S5: every registered seeder fires on the one payload, in order, as the kernel fires them.
        // A's seeder runs first and the object is new to it too; B's dataset still loads once, at B's slot.
        expect(reloaded.length).toBe(2);
        const payload = { metadata: { objects: [PROBE], data: [dataset(B_ID, 20)] } };
        for (const handler of reloaded) await handler(payload);
        expect(writes.count - before).toBe(0);
        expect(refusals().filter((line) => line.includes(`of package '${B_ID}' was NOT loaded`))).toHaveLength(1);
        expect(refusals().some((line) => line.includes(`of package '${B_ID}' was NOT loaded`))).toBe(true);
        expect((await rowsOf(engine))[0].n).toBe(10);
    });
});
