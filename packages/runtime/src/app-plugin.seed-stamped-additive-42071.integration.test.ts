// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42071] The packages of an ADDITIVE multi-package artifact reach the seed
 * loader stamped with their own package ids.
 *
 * The additive shape carries every definition twice: flattened at the top level
 * and again under `packages[i].manifest`. Registration (the `manifest` service)
 * registers `packages[]` alone and stamps `_packageId` onto the body's copy in
 * place; `AppPlugin` seeds from the flattened top-level copy, which nobody
 * stamps. So every package of a built additive artifact was ONE source to the
 * loader: a clash between two of its packages was refused as a clash inside
 * one package (#41986), never named as two packages (#42086), and judged by
 * the one-source rules (a masked column left alone).
 *
 * Measured through real registration (a `LiteKernel` with `ObjectQLPlugin`
 * and `AppPlugin`), then loaded on a real SQLite engine: packages A and B of
 * one artifact both seed `probe_add` row 'e' with `upsert`, A with n = 10 and
 * B with n = 20. The load follows #42086's refusal (ruling 7865226946): B's
 * record is refused on every load, naming both packages, and A's value stays
 * (writes 1/0/0). The stamping is what this card adds.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { LiteKernel, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { AppPlugin } from './app-plugin.js';
import { flattenedCopyEnvelopes } from './artifact-collections.js';

const fields = {
    name: { name: 'name', type: 'text', label: 'Name' },
    n: { name: 'n', type: 'number', label: 'N' },
};
const PROBE = { name: 'probe_add', label: 'Probe', fields };
/** The same object with the tenant key the per-organization replay filters and writes by. */
const PROBE_ORG = {
    name: 'probe_add_org',
    label: 'Probe',
    fields: { ...fields, organization_id: { name: 'organization_id', type: 'text', label: 'Organization' } },
};
/** An object with a column the read path masks (`password`). */
const PROBE_MASKED = {
    name: 'probe_add_masked',
    label: 'Probe',
    fields: {
        name: fields.name,
        token: { name: 'token', type: 'password', label: 'Token' },
        organization_id: PROBE_ORG.fields.organization_id,
    },
};
const OBJECTS: Record<string, unknown> = { probe_add: PROBE, probe_add_org: PROBE_ORG, probe_add_masked: PROBE_MASKED };

const A_ID = 'com.example.additive.a';
const B_ID = 'com.example.additive.b';

const dataset = (n: number, object = 'probe_add', name = 'e') => ({
    object, mode: 'upsert', externalId: 'name', records: [{ name, n }],
});

/**
 * Two packages of one additive artifact, each seeding `object` row 'e'.
 * `residual` adds a top-level dataset no package body carries.
 */
const additive = (object = 'probe_add', residual = false) => {
    const bodyA = { id: A_ID, name: 'additive_a', version: '1.0.0', type: 'app', objects: [PROBE, PROBE_ORG], data: [dataset(10, object)] };
    const bodyB = {
        id: B_ID, name: 'additive_b', version: '1.0.0', type: 'module',
        dependencies: { [A_ID]: '^1.0.0' }, data: [dataset(20, object)],
    };
    return {
        manifest: { id: A_ID, name: 'additive_a', version: '1.0.0', type: 'app' },
        objects: [PROBE, PROBE_ORG],
        data: [...bodyA.data, ...bodyB.data, ...(residual ? [dataset(30, object, 'loose')] : [])],
        packages: [{ manifest: bodyA }, { manifest: bodyB }],
    };
};

/** The built artifact: both halves round-tripped through JSON, so the two copies are equal values, not one object. */
const built = (object?: string, residual?: boolean): any => JSON.parse(JSON.stringify(additive(object, residual)));

/** Registers `artifact` the way a boot does (stamping its bodies in place) and answers the shared seed list. */
async function register(artifact: unknown): Promise<any[]> {
    const kernel = new LiteKernel({ logger: { level: 'error' } });
    kernel.use(new ObjectQLPlugin({}));
    kernel.use(new AppPlugin(artifact));
    await kernel.bootstrap();
    const seeds = kernel.getService<any[]>('seed-datasets');
    await kernel.shutdown();
    return seeds;
}

const openDrivers: SqlDriver[] = [];
const budgetBefore = process.env.OS_INLINE_SEED_BUDGET_MS;
afterEach(async () => {
    while (openDrivers.length) {
        try { await openDrivers.pop()?.disconnect(); } catch { /* already closed */ }
    }
    if (budgetBefore === undefined) delete process.env.OS_INLINE_SEED_BUDGET_MS;
    else process.env.OS_INLINE_SEED_BUDGET_MS = budgetBefore;
});

async function openEngine() {
    process.env.OS_INLINE_SEED_BUDGET_MS = '60000';
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    openDrivers.push(driver);
    await driver.initObjects([PROBE as any, PROBE_ORG as any, PROBE_MASKED as any]);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(PROBE as any, 'test');
    engine.registry.registerObject(PROBE_ORG as any, 'test');
    engine.registry.registerObject(PROBE_MASKED as any, 'test');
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
    const ctx = {
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return metadata;
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn(),
        trigger: vi.fn(),
    } as unknown as PluginContext;
    const refusals = () => logger.error.mock.calls
        .map((call) => String(call[0]))
        .filter((line) => line.includes('[SeedLoader]') && line.includes('was NOT loaded'));
    return { ctx, services, refusals };
}

const rowsOf = async (engine: ObjectQL, object = 'probe_add') =>
    (await engine.find(object, {})) as Array<{ name: string; n: number }>;

describe('[#42071] an additive artifact\'s datasets reach the seed list stamped', () => {
    it('real registration: each top-level copy carries its package body\'s stamp; the artifact is not written', async () => {
        const artifact = built();
        const seeds = await register(artifact);

        expect(seeds.map((d) => d._packageId)).toEqual([A_ID, B_ID]);
        expect(seeds.map((d) => d._provenance)).toEqual(['package', 'package']);
        // Read, not written: the artifact's own top level stays as it was built.
        expect(artifact.data.map((d: any) => d._packageId)).toEqual([undefined, undefined]);
    });

    it('a top-level dataset no package body carries stays unstamped, as before', async () => {
        const seeds = await register(built('probe_add', true));

        expect(seeds.map((d) => d._packageId)).toEqual([A_ID, B_ID, undefined]);
    });

    it('booted from source (the top level shares the bodies\' objects): stamped as before', async () => {
        const seeds = await register(additive());

        expect(seeds.map((d) => d._packageId)).toEqual([A_ID, B_ID]);
    });
});

describe('[#42071] the load names both packages of an additive artifact', () => {
    it('boot, from the built artifact: B is refused on every load as a second package; A\'s value stays (1/0/0)', async () => {
        const artifact = built();
        await register(artifact);
        const { engine, writes } = await openEngine();
        const perBoot: number[] = [];
        const refusalsPerBoot: string[][] = [];
        for (let boot = 0; boot < 3; boot++) {
            const before = writes.count;
            const { ctx, refusals } = contextOver(engine, 'single');
            await new AppPlugin(artifact).start(ctx);
            perBoot.push(writes.count - before);
            refusalsPerBoot.push(refusals());
        }

        expect(perBoot).toEqual([1, 0, 0]);
        expect(refusalsPerBoot.map((r) => r.length)).toEqual([1, 1, 1]);
        expect(refusalsPerBoot[0][0]).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(refusalsPerBoot[0][0]).toContain(`of package '${A_ID}', ahead of this one in this load`);
        const rows = await rowsOf(engine);
        expect(rows).toHaveLength(1);
        expect(rows[0].n).toBe(10);
    });

    it('per-organization replay of the built artifact: the same refusal, the same value kept (1/0/0)', async () => {
        const artifact = built('probe_add_org');
        await register(artifact);
        const { engine, writes } = await openEngine();
        const { ctx, services, refusals } = contextOver(engine, 'isolated');
        await new AppPlugin(artifact).start(ctx);
        const replayer = services.get('seed-replayer') as (org: string) => Promise<{ errors: unknown[] }>;
        expect(typeof replayer).toBe('function');
        const perReplay: number[] = [];
        for (let i = 0; i < 3; i++) {
            const before = writes.count;
            const result = await replayer('org_additive42071');
            expect(result.errors).toHaveLength(1);
            perReplay.push(writes.count - before);
        }

        expect(perReplay).toEqual([1, 0, 0]);
        expect(refusals()[0]).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(refusals()[0]).toContain(`of package '${A_ID}', ahead of this one in this load`);
        expect((await rowsOf(engine, 'probe_add_org'))[0].n).toBe(10);
    });

    it('boot, from source: the same refusal, naming both packages', async () => {
        const artifact = additive();
        await register(artifact);
        const { engine } = await openEngine();
        const { ctx, refusals } = contextOver(engine, 'single');
        await new AppPlugin(artifact).start(ctx);

        expect(refusals()).toHaveLength(1);
        expect(refusals()[0]).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(refusals()[0]).toContain(`of package '${A_ID}', ahead of this one in this load`);
    });
});

describe('[#42071] the narrowing: a masked column two packages of one additive artifact set on one key', () => {
    /**
     * Before this card the two packages were one source to the loader, and a
     * masked column is never compared inside one source: both records loaded,
     * the row was rewritten on every load. With each package's stamp the
     * cross-package rule (ruling 7868097295) applies: the later package's
     * record is refused without comparing values, naming the column alone.
     */
    const masked = (token: string) => ({
        object: 'probe_add_masked', mode: 'upsert', externalId: 'name', records: [{ name: 'e', token }],
    });
    /**
     * `residual`: B's body carries no dataset and the second top-level dataset
     * is one no package body carries (an input with no manifest), so the pair
     * is a package against an unstamped dataset (L2 S1 (a)).
     */
    const maskedArtifact = (residual = false): any => {
        const bodyA = { id: A_ID, name: 'additive_a', version: '1.0.0', type: 'app', objects: [PROBE_MASKED], data: [masked('alpha-secret')] };
        const bodyB = {
            id: B_ID, name: 'additive_b', version: '1.0.0', type: 'module',
            dependencies: { [A_ID]: '^1.0.0' }, ...(residual ? {} : { data: [masked('beta-secret')] }),
        };
        return JSON.parse(JSON.stringify({
            manifest: { id: A_ID, name: 'additive_a', version: '1.0.0', type: 'app' },
            objects: [PROBE_MASKED],
            data: [...bodyA.data, masked('beta-secret')],
            packages: [{ manifest: bodyA }, { manifest: bodyB }],
        }));
    };

    const replayOnce = async (artifact: any) => {
        await register(artifact);
        const { engine } = await openEngine();
        const { ctx, services, refusals } = contextOver(engine, 'isolated');
        await new AppPlugin(artifact).start(ctx);
        const replayer = services.get('seed-replayer') as (org: string) => Promise<{ errors: any[] }>;
        return { result: await replayer('org_additive42071m'), refusals };
    };

    it('a package against a top-level dataset no body carries: the unstamped record is refused, naming both sources', async () => {
        const { result, refusals } = await replayOnce(maskedArtifact(true));

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toMatchObject({ sourceObject: 'probe_add_masked', field: 'token', recordIndex: 0 });
        expect(result.errors[0].attemptedValue).toBeUndefined();
        expect(result.errors[0].message).toContain("of a dataset no package is stamped on was NOT loaded");
        expect(result.errors[0].message).toContain(`of package '${A_ID}', ahead of this one in this load`);
        expect(result.errors[0].message).not.toMatch(/alpha-secret|beta-secret/);
        expect(refusals().join('\n')).not.toMatch(/alpha-secret|beta-secret/);
    });

    it('per-organization replay of the built artifact: B\'s record is refused, naming the column and both packages, no value shown', async () => {
        const { result, refusals } = await replayOnce(maskedArtifact());

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toMatchObject({ sourceObject: 'probe_add_masked', field: 'token', recordIndex: 0 });
        expect(result.errors[0].attemptedValue).toBeUndefined();
        expect(result.errors[0].message).toContain(`of package '${B_ID}' was NOT loaded`);
        expect(result.errors[0].message).toContain(`of package '${A_ID}', ahead of this one in this load`);
        expect(result.errors[0].message).toContain("'token' (a masked column both packages set: not compared, no value shown)");
        expect(result.errors[0].message).not.toMatch(/alpha-secret|beta-secret/);
        expect(refusals().join('\n')).not.toMatch(/alpha-secret|beta-secret/);
    });
});

describe('[#42071] flattenedCopyEnvelopes', () => {
    const stamped = (n: number, pkg: string) => ({ ...dataset(n), _packageId: pkg, _provenance: 'package' });

    it('answers nothing for an artifact with no packages[]', () => {
        const top = [dataset(10)];
        expect(flattenedCopyEnvelopes({ manifest: { id: A_ID }, data: top }, 'data', top)).toEqual([undefined]);
    });

    it('gives two packages that declare the same dataset each its own stamp', () => {
        const artifact = {
            manifest: { id: A_ID, name: 'a', version: '1.0.0', type: 'app' },
            data: [dataset(10), dataset(10)],
            packages: [
                { manifest: { id: A_ID, name: 'a', version: '1.0.0', type: 'app', data: [stamped(10, A_ID)] } },
                { manifest: { id: B_ID, name: 'b', version: '1.0.0', type: 'module', dependencies: { [A_ID]: '^1.0.0' }, data: [stamped(10, B_ID)] } },
            ],
        };

        const envelopes = flattenedCopyEnvelopes(artifact, 'data', artifact.data);

        expect(envelopes.map((e) => e?._packageId)).toEqual([A_ID, B_ID]);
    });

    it('leaves an item whose body copy is not stamped (registration has not run) unanswered', () => {
        const artifact = built();
        expect(flattenedCopyEnvelopes(artifact, 'data', artifact.data)).toEqual([undefined, undefined]);
    });
});
